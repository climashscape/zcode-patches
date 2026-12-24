#include "common.h"

#include <X11/Xatom.h>
#include <X11/Xlib.h>
#include <X11/extensions/XInput2.h>
#include <X11/extensions/XTest.h>
#include <X11/extensions/Xrandr.h>
#include <X11/keysym.h>
#include <dbus/dbus.h>
#include <glib.h>

#include <algorithm>
#include <atomic>
#include <cctype>
#include <cerrno>
#include <chrono>
#include <csignal>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace cua {
namespace {

struct XErrorState {
  bool seen = false;
  int code = 0;
};

thread_local XErrorState tls_xerr;

int HandleXError(Display*, XErrorEvent* event) {
  tls_xerr.seen = true;
  tls_xerr.code = event ? static_cast<int>(event->error_code) : 0;
  return 0;
}

void ResetXError() { tls_xerr.seen = false; tls_xerr.code = 0; }
bool HasXError() { return tls_xerr.seen; }

Display* g_dpy = nullptr;
// Separate connection that never calls XISetClientPointer: XGetInputFocus and
// XQueryPointer on the input connection would otherwise report the agent
// seat's own focus/pointer while it is routed.
Display* g_query_dpy = nullptr;
bool g_x_ready = false;
std::recursive_mutex g_xmu;

Atom A_ACTIVE_WINDOW = None;
Atom A_WM_PID = None;
Atom A_CLIENT_LIST = None;
Atom A_CLIENT_LIST_STACKING = None;
Atom A_NET_WM_NAME = None;
Atom A_UTF8_STRING = None;
Atom A_WM_STATE = None;
Atom A_WM_STATE_HIDDEN = None;
Atom A_WM_CLASS = None;
Atom A_FRAME_EXTENTS = None;

void EnsureXLocked() {
  if (g_x_ready && g_dpy) return;
  XInitThreads();
  g_dpy = XOpenDisplay(nullptr);
  if (!g_dpy) return;
  g_query_dpy = XOpenDisplay(nullptr);
  XSetErrorHandler(HandleXError);
  A_ACTIVE_WINDOW = XInternAtom(g_dpy, "_NET_ACTIVE_WINDOW", True);
  A_WM_PID = XInternAtom(g_dpy, "_NET_WM_PID", True);
  A_CLIENT_LIST = XInternAtom(g_dpy, "_NET_CLIENT_LIST", True);
  A_CLIENT_LIST_STACKING = XInternAtom(g_dpy, "_NET_CLIENT_LIST_STACKING", True);
  A_NET_WM_NAME = XInternAtom(g_dpy, "_NET_WM_NAME", True);
  A_UTF8_STRING = XInternAtom(g_dpy, "UTF8_STRING", True);
  A_WM_STATE = XInternAtom(g_dpy, "_NET_WM_STATE", True);
  A_WM_STATE_HIDDEN = XInternAtom(g_dpy, "_NET_WM_STATE_HIDDEN", True);
  A_WM_CLASS = XInternAtom(g_dpy, "WM_CLASS", True);
  A_FRAME_EXTENTS = XInternAtom(g_dpy, "_NET_FRAME_EXTENTS", True);
  g_x_ready = true;
}

bool GetProp32List(Window window, Atom prop, std::vector<unsigned long>& out) {
  out.clear();
  if (!g_dpy || prop == None) return false;
  Atom actual_type = None;
  int actual_format = 0;
  unsigned long nitems = 0;
  unsigned long bytes_after = 0;
  unsigned char* data = nullptr;
  int rc = XGetWindowProperty(g_dpy, window, prop, 0, 16384, False, AnyPropertyType,
                              &actual_type, &actual_format, &nitems, &bytes_after, &data);
  if (rc != Success || !data) {
    if (data) XFree(data);
    return false;
  }
  bool ok = actual_format == 32;
  if (ok) {
    const auto* items = reinterpret_cast<unsigned long*>(data);
    out.reserve(nitems);
    for (unsigned long i = 0; i < nitems; ++i) out.push_back(items[i]);
  }
  XFree(data);
  return ok;
}

bool GetProp32(Window window, Atom prop, unsigned long& out) {
  std::vector<unsigned long> values;
  if (!GetProp32List(window, prop, values) || values.empty()) return false;
  out = values[0];
  return true;
}

std::string GetPropString(Window window, Atom prop) {
  std::string out;
  if (!g_dpy || prop == None) return out;
  Atom actual_type = None;
  int actual_format = 0;
  unsigned long nitems = 0;
  unsigned long bytes_after = 0;
  unsigned char* data = nullptr;
  int rc = XGetWindowProperty(g_dpy, window, prop, 0, 1024, False, AnyPropertyType,
                              &actual_type, &actual_format, &nitems, &bytes_after, &data);
  if (rc == Success && data && actual_format == 8) {
    out.assign(reinterpret_cast<char*>(data), nitems);
  }
  if (data) XFree(data);
  // Trim trailing NULs.
  while (!out.empty() && out.back() == '\0') out.pop_back();
  if (out.size() > 2048) out.resize(2048);
  return out;
}

std::string SanitizeUtf8(const std::string& input) {
  if (g_utf8_validate(input.c_str(), static_cast<gssize>(input.size()), nullptr)) return input;
  gchar* fixed = g_utf8_make_valid(input.c_str(), static_cast<gssize>(input.size()));
  if (!fixed) return input;
  std::string out(fixed);
  g_free(fixed);
  return out;
}

std::string WindowTitle(Window window) {
  std::string title = GetPropString(window, A_NET_WM_NAME);
  if (!title.empty()) return SanitizeUtf8(title);
  char* legacy = nullptr;
  if (XFetchName(g_dpy, window, &legacy) && legacy) {
    title = legacy;
    XFree(legacy);
  }
  if (!title.empty()) return SanitizeUtf8(title);
  return title;
}

bool WindowHidden(Window window) {
  std::vector<unsigned long> states;
  if (!GetProp32List(window, A_WM_STATE, states)) return false;
  for (unsigned long value : states) {
    if (static_cast<Atom>(value) == A_WM_STATE_HIDDEN) return true;
  }
  return false;
}

bool WindowExistsLocked(Window window) {
  if (!g_dpy || window == None || window == PointerRoot) return false;
  ResetXError();
  XWindowAttributes attr;
  bool ok = XGetWindowAttributes(g_dpy, window, &attr) != 0;
  ResetXError();
  return ok;
}

unsigned long ActiveWindowIdLocked() {
  if (!g_dpy) return 0;
  unsigned long active = 0;
  Window root = DefaultRootWindow(g_dpy);
  if (A_ACTIVE_WINDOW != None && GetProp32(root, A_ACTIVE_WINDOW, active) && active != 0 &&
      WindowExistsLocked(static_cast<Window>(active))) {
    return active;
  }
  Window focus = 0;
  int revert = 0;
  Display* query = g_query_dpy ? g_query_dpy : g_dpy;
  XGetInputFocus(query, &focus, &revert);
  if (focus == None || focus == PointerRoot || focus == root) return 0;
  if (!WindowExistsLocked(focus)) return 0;
  Window current = focus;
  for (int i = 0; i < 32; ++i) {
    Window root_return = 0;
    Window parent = 0;
    Window* children = nullptr;
    unsigned int count = 0;
    if (!XQueryTree(g_dpy, current, &root_return, &parent, &children, &count)) break;
    if (children) XFree(children);
    if (parent == root || parent == 0 || parent == None) break;
    current = parent;
  }
  return current;
}

int ActiveWindowPidLocked() {
  unsigned long window = ActiveWindowIdLocked();
  if (!window) return 0;
  unsigned long pid = 0;
  if (!GetProp32(static_cast<Window>(window), A_WM_PID, pid)) return 0;
  return static_cast<int>(pid);
}

std::vector<unsigned long> ClientWindowOrderLocked() {
  std::vector<unsigned long> ids;
  Window root = DefaultRootWindow(g_dpy);
  if (A_CLIENT_LIST_STACKING != None && GetProp32List(root, A_CLIENT_LIST_STACKING, ids) && !ids.empty()) {
    // Keep the EWMH stacking order but append root children the window manager
    // did not register (some WMs leave stale or incomplete client lists after
    // an application crashes or when a window is still being managed).
    Window root_return = 0;
    Window parent_return = 0;
    Window* children = nullptr;
    unsigned int count = 0;
    if (XQueryTree(g_dpy, root, &root_return, &parent_return, &children, &count) && children) {
      for (unsigned int i = 0; i < count; ++i) {
        if (std::find(ids.begin(), ids.end(), static_cast<unsigned long>(children[i])) == ids.end()) {
          ids.push_back(children[i]);
        }
      }
      XFree(children);
    }
    return ids;
  }
  ids.clear();
  if (A_CLIENT_LIST != None && GetProp32List(root, A_CLIENT_LIST, ids) && !ids.empty()) {
    Window root_return = 0;
    Window parent_return = 0;
    Window* children = nullptr;
    unsigned int count = 0;
    if (XQueryTree(g_dpy, root, &root_return, &parent_return, &children, &count) && children) {
      for (unsigned int i = 0; i < count; ++i) {
        if (std::find(ids.begin(), ids.end(), static_cast<unsigned long>(children[i])) == ids.end()) {
          ids.push_back(children[i]);
        }
      }
      XFree(children);
    }
    return ids;
  }
  ids.clear();
  Window root_return = 0;
  Window parent_return = 0;
  Window* children = nullptr;
  unsigned int count = 0;
  if (XQueryTree(g_dpy, root, &root_return, &parent_return, &children, &count) && children) {
    for (unsigned int i = 0; i < count; ++i) ids.push_back(children[i]);
    XFree(children);
  }
  return ids;
}

std::vector<WindowInfo> ListXWindowsLocked(int pid) {
  std::vector<WindowInfo> result;
  if (!g_dpy || pid <= 0) return result;
  std::vector<unsigned long> candidates = ClientWindowOrderLocked();
  std::unordered_set<unsigned long> seen;
  unsigned long active = ActiveWindowIdLocked();
  for (unsigned long raw : candidates) {
    if (!seen.insert(raw).second) continue;
    Window window = static_cast<Window>(raw);
    unsigned long window_pid = 0;
    if (!GetProp32(window, A_WM_PID, window_pid) || static_cast<int>(window_pid) != pid) continue;
    ResetXError();
    XWindowAttributes attr;
    if (!XGetWindowAttributes(g_dpy, window, &attr)) continue;
    if (attr.width <= 1 || attr.height <= 1) continue;
    int root_x = 0;
    int root_y = 0;
    Window child = 0;
    if (!XTranslateCoordinates(g_dpy, window, DefaultRootWindow(g_dpy), 0, 0, &root_x, &root_y, &child)) {
      continue;
    }
    if (HasXError()) continue;
    WindowInfo info;
    info.id = raw;
    info.title = WindowTitle(window);
    info.x = root_x;
    info.y = root_y;
    info.width = attr.width;
    info.height = attr.height;
    int frame_left = 0;
    int frame_right = 0;
    int frame_top = 0;
    int frame_bottom = 0;
    if (A_FRAME_EXTENTS != None) {
      std::vector<unsigned long> extents;
      if (GetProp32List(window, A_FRAME_EXTENTS, extents) && extents.size() >= 4) {
        frame_left = static_cast<int>(extents[0]);
        frame_right = static_cast<int>(extents[1]);
        frame_top = static_cast<int>(extents[2]);
        frame_bottom = static_cast<int>(extents[3]);
      }
    }
    info.outer_x = root_x - frame_left;
    info.outer_y = root_y - frame_top;
    info.outer_width = attr.width + frame_left + frame_right;
    info.outer_height = attr.height + frame_top + frame_bottom;
    info.onscreen = attr.map_state == IsViewable && !WindowHidden(window);
    info.active = raw == active;
    result.push_back(std::move(info));
  }
  if (!result.empty()) {
    int main_index = -1;
    long long best_area = -1;
    for (size_t i = 0; i < result.size(); ++i) {
      if (!result[i].onscreen) continue;
      long long area = static_cast<long long>(result[i].width) * result[i].height;
      if (area > best_area) {
        best_area = area;
        main_index = static_cast<int>(i);
      }
    }
    if (main_index < 0) {
      for (size_t i = 0; i < result.size(); ++i) {
        long long area = static_cast<long long>(result[i].width) * result[i].height;
        if (area > best_area) {
          best_area = area;
          main_index = static_cast<int>(i);
        }
      }
    }
    if (main_index >= 0) result[main_index].main = true;
  }
  return result;
}

bool PidAlive(pid_t pid) {
  if (pid <= 0) return false;
  if (kill(pid, 0) == 0) return true;
  return errno == EPERM;
}

bool ParseSeatDeviceName(const std::string& name, std::string& base, pid_t& pid) {
  size_t space = name.rfind(' ');
  if (space == std::string::npos) return false;
  std::string suffix = name.substr(space + 1);
  if (suffix != "pointer" && suffix != "keyboard") return false;
  std::string prefix = name.substr(0, space);
  const char* zcode_prefix = "zcode-cua-";
  const char* legacy_prefix = "desktop-seat-";
  size_t offset = 0;
  if (prefix.rfind(zcode_prefix, 0) == 0) {
    offset = std::strlen(zcode_prefix);
  } else if (prefix.rfind(legacy_prefix, 0) == 0) {
    offset = std::strlen(legacy_prefix);
  } else {
    return false;
  }
  std::string digits = prefix.substr(offset);
  if (digits.empty() || digits.size() > 10) return false;
  for (char c : digits) {
    if (c < '0' || c > '9') return false;
  }
  long value = std::strtol(digits.c_str(), nullptr, 10);
  if (value <= 0) return false;
  pid = static_cast<pid_t>(value);
  base = prefix;
  return true;
}

bool FindMasterPairLocked(const std::string& base, int* pointer_out, int* keyboard_out) {
  if (!g_dpy) return false;
  int count = 0;
  XIDeviceInfo* devices = XIQueryDevice(g_dpy, XIAllDevices, &count);
  if (!devices) return false;
  std::string pointer_name = base + " pointer";
  std::string keyboard_name = base + " keyboard";
  int pointer = 0;
  int keyboard = 0;
  for (int i = 0; i < count; ++i) {
    if (!devices[i].name) continue;
    std::string name(devices[i].name);
    if (devices[i].use == XIMasterPointer && name == pointer_name) pointer = devices[i].deviceid;
    if (devices[i].use == XIMasterKeyboard && name == keyboard_name) keyboard = devices[i].deviceid;
  }
  XIFreeDeviceInfo(devices);
  if (pointer_out) *pointer_out = pointer;
  if (keyboard_out) *keyboard_out = keyboard;
  return pointer != 0 && keyboard != 0;
}

void RemoveMasterLocked(int device_id) {
  if (!g_dpy || device_id <= 0) return;
  ResetXError();
  XIRemoveMasterInfo remove{};
  remove.type = XIRemoveMaster;
  remove.deviceid = device_id;
  remove.return_mode = XIFloating;
  remove.return_pointer = None;
  remove.return_keyboard = None;
  XIChangeHierarchy(g_dpy, reinterpret_cast<XIAnyHierarchyChangeInfo*>(&remove), 1);
  XSync(g_dpy, False);
}

void RemoveSeatBaseLocked(const std::string& base) {
  if (!g_dpy) return;
  for (int attempt = 0; attempt < 2; ++attempt) {
    int pointer = 0;
    int keyboard = 0;
    if (!FindMasterPairLocked(base, &pointer, &keyboard)) return;
    if (pointer) RemoveMasterLocked(pointer);
    int remaining_pointer = 0;
    int remaining_keyboard = 0;
    if (FindMasterPairLocked(base, &remaining_pointer, &remaining_keyboard)) {
      if (remaining_keyboard) RemoveMasterLocked(remaining_keyboard);
      if (remaining_pointer) RemoveMasterLocked(remaining_pointer);
    }
  }
}

void ReapStaleSeatsLocked() {
  if (!g_dpy) return;
  int count = 0;
  XIDeviceInfo* devices = XIQueryDevice(g_dpy, XIAllDevices, &count);
  if (!devices) return;
  std::vector<std::string> stale;
  pid_t self = getpid();
  for (int i = 0; i < count; ++i) {
    if (!devices[i].name) continue;
    if (devices[i].use != XIMasterPointer && devices[i].use != XIMasterKeyboard) continue;
    std::string base;
    pid_t pid = 0;
    if (!ParseSeatDeviceName(devices[i].name, base, pid)) continue;
    if (pid == self) continue;
    if (PidAlive(pid)) continue;
    if (std::find(stale.begin(), stale.end(), base) == stale.end()) stale.push_back(base);
  }
  XIFreeDeviceInfo(devices);
  for (const std::string& base : stale) RemoveSeatBaseLocked(base);
}

struct Seat {
  std::string base;
  int pointer_id = 0;
  int keyboard_id = 0;
  int hold_depth = 0;
  std::vector<int> held_keys;
  std::vector<int> held_buttons;
};

std::unique_ptr<Seat> g_seat;
bool g_reaped = false;

void ReleaseHeldStateLocked() {
  if (!g_seat) return;
  for (auto it = g_seat->held_buttons.rbegin(); it != g_seat->held_buttons.rend(); ++it) {
    ResetXError();
    XTestFakeButtonEvent(g_dpy, static_cast<unsigned int>(*it), False, CurrentTime);
  }
  for (auto it = g_seat->held_keys.rbegin(); it != g_seat->held_keys.rend(); ++it) {
    ResetXError();
    XTestFakeKeyEvent(g_dpy, static_cast<unsigned int>(*it), False, CurrentTime);
  }
  if (!g_seat->held_buttons.empty() || !g_seat->held_keys.empty()) XSync(g_dpy, False);
  g_seat->held_buttons.clear();
  g_seat->held_keys.clear();
}

void RemoveCurrentSeatLocked() {
  if (!g_seat) return;
  ReleaseHeldStateLocked();
  if (g_dpy) RemoveSeatBaseLocked(g_seat->base);
  g_seat.reset();
}

void MaybeTeardownSeatLocked() {
  if (!g_seat || g_seat->hold_depth > 0) return;
  // X clients may still have queued input events referencing the temporary
  // master device; GDK handles them with XIChangeCursor and aborts with
  // XI_BadDevice if the device was already removed. Let clients drain first.
  std::this_thread::sleep_for(std::chrono::milliseconds(180));
  if (g_seat && g_seat->hold_depth <= 0) RemoveCurrentSeatLocked();
}

bool EnsureSeatLocked() {
  EnsureXLocked();
  if (!g_dpy) return false;
  if (!g_reaped) {
    ReapStaleSeatsLocked();
    g_reaped = true;
  }
  if (!g_seat) {
    std::unique_ptr<Seat> seat(new Seat());
    seat->base = "zcode-cua-" + std::to_string(getpid());
    ResetXError();
    XIAddMasterInfo add{};
    add.type = XIAddMaster;
    add.name = const_cast<char*>(seat->base.c_str());
    add.send_core = True;
    add.enable = True;
    XIChangeHierarchy(g_dpy, reinterpret_cast<XIAnyHierarchyChangeInfo*>(&add), 1);
    XSync(g_dpy, False);
    int pointer = 0;
    int keyboard = 0;
    for (int attempt = 0; attempt < 60; ++attempt) {
      if (FindMasterPairLocked(seat->base, &pointer, &keyboard)) break;
      std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    if (!pointer || !keyboard) return false;
    seat->pointer_id = pointer;
    seat->keyboard_id = keyboard;
    g_seat = std::move(seat);
    // Give X11 clients (notably GDK's XI2 device manager) time to receive the
    // hierarchy-changed event while the master devices still exist. Removing a
    // master immediately after creation races GDK: it later calls XISelectEvents
    // on the already-removed device id and aborts with XI_BadDevice.
    std::this_thread::sleep_for(std::chrono::milliseconds(120));
  }
  ResetXError();
  Status status = XISetClientPointer(g_dpy, None, g_seat->pointer_id);
  XSync(g_dpy, False);
  if (status != 0 || HasXError()) return false;
  return true;
}

struct KeyTable {
  bool loaded = false;
  int min_keycode = 0;
  int max_keycode = 0;
  int per_keycode = 0;
  std::vector<unsigned long> syms;
};

KeyTable g_keytable;

void EnsureKeyTableLocked() {
  if (g_keytable.loaded) return;
  int min_keycode = 0;
  int max_keycode = 0;
  XDisplayKeycodes(g_dpy, &min_keycode, &max_keycode);
  if (max_keycode < min_keycode) return;
  int per_keycode = 0;
  KeySym* mapping = XGetKeyboardMapping(g_dpy, static_cast<KeyCode>(min_keycode),
                                        max_keycode - min_keycode + 1, &per_keycode);
  if (!mapping || per_keycode <= 0) {
    if (mapping) XFree(mapping);
    return;
  }
  g_keytable.min_keycode = min_keycode;
  g_keytable.max_keycode = max_keycode;
  g_keytable.per_keycode = per_keycode;
  size_t total = static_cast<size_t>(max_keycode - min_keycode + 1) * static_cast<size_t>(per_keycode);
  g_keytable.syms.assign(mapping, mapping + total);
  XFree(mapping);
  g_keytable.loaded = true;
}

bool LookupKeysymLocked(unsigned long keysym, int& keycode, bool& shift) {
  EnsureKeyTableLocked();
  if (!g_keytable.loaded) return false;
  for (int kc = g_keytable.min_keycode; kc <= g_keytable.max_keycode; ++kc) {
    for (int level = 0; level < g_keytable.per_keycode; ++level) {
      size_t index = static_cast<size_t>(kc - g_keytable.min_keycode) *
                         static_cast<size_t>(g_keytable.per_keycode) +
                     static_cast<size_t>(level);
      if (g_keytable.syms[index] == keysym) {
        keycode = kc;
        shift = level == 1;
        return true;
      }
    }
  }
  return false;
}

std::string LowerTrim(const std::string& input) {
  size_t begin = 0;
  size_t end = input.size();
  while (begin < end && std::isspace(static_cast<unsigned char>(input[begin]))) ++begin;
  while (end > begin && std::isspace(static_cast<unsigned char>(input[end - 1]))) --end;
  std::string out = input.substr(begin, end - begin);
  for (char& c : out) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return out;
}

std::vector<std::string> SplitChord(const std::string& chord) {
  std::vector<std::string> tokens;
  size_t start = 0;
  while (start <= chord.size()) {
    size_t plus = chord.find('+', start);
    std::string part = plus == std::string::npos ? chord.substr(start) : chord.substr(start, plus - start);
    part = LowerTrim(part);
    if (!part.empty() && part != "none") tokens.push_back(part);
    if (plus == std::string::npos) break;
    start = plus + 1;
  }
  return tokens;
}

unsigned long KeysymForToken(const std::string& raw) {
  std::string token = LowerTrim(raw);
  if (token.empty()) return NoSymbol;
  if (token == "ctrl" || token == "control") return XK_Control_L;
  if (token == "shift") return XK_Shift_L;
  if (token == "alt" || token == "opt" || token == "option") return XK_Alt_L;
  if (token == "cmd" || token == "command" || token == "super" || token == "meta" || token == "win" ||
      token == "windows") {
    return XK_Super_L;
  }
  if (token == "enter" || token == "return") return XK_Return;
  if (token == "esc" || token == "escape") return XK_Escape;
  if (token == "tab") return XK_Tab;
  if (token == "space") return XK_space;
  if (token == "backspace") return XK_BackSpace;
  if (token == "delete" || token == "forwarddelete") return XK_Delete;
  if (token == "capslock") return XK_Caps_Lock;
  if (token == "help") return XK_Help;
  if (token == "home") return XK_Home;
  if (token == "end") return XK_End;
  if (token == "pageup" || token == "prior") return XK_Prior;
  if (token == "pagedown" || token == "next") return XK_Next;
  if (token == "left") return XK_Left;
  if (token == "right") return XK_Right;
  if (token == "up") return XK_Up;
  if (token == "down") return XK_Down;
  if (token == "insert" || token == "ins") return XK_Insert;
  if (token.size() >= 2 && token[0] == 'f') {
    bool digits = true;
    for (size_t i = 1; i < token.size(); ++i) {
      if (token[i] < '0' || token[i] > '9') digits = false;
    }
    if (digits) {
      long number = std::strtol(token.c_str() + 1, nullptr, 10);
      if (number >= 1 && number <= 35) {
        char name[8];
        std::snprintf(name, sizeof(name), "F%ld", number);
        KeySym symbol = XStringToKeysym(name);
        if (symbol != NoSymbol) return static_cast<unsigned long>(symbol);
      }
    }
  }
  if (token.size() == 1) {
    unsigned char c = static_cast<unsigned char>(token[0]);
    if (c >= 0x20 && c <= 0x7e) return static_cast<unsigned long>(c);
  }
  // Common named punctuation accepted by the broker and XStringToKeysym.
  if (token == "plus") return XK_plus;
  if (token == "minus") return XK_minus;
  if (token == "asterisk") return XK_asterisk;
  if (token == "backslash") return XK_backslash;
  if (token == "apostrophe" || token == "quote") return XK_apostrophe;
  if (token == "grave" || token == "backtick") return XK_grave;
  if (token == "semicolon") return XK_semicolon;
  if (token == "slash") return XK_slash;
  if (token == "period") return XK_period;
  if (token == "comma") return XK_comma;
  if (token == "bracketleft") return XK_bracketleft;
  if (token == "bracketright") return XK_bracketright;
  KeySym symbol = XStringToKeysym(token.c_str());
  return static_cast<unsigned long>(symbol);
}

int ModifierKeycodeLocked(const std::string& token) {
  unsigned long keysym = KeysymForToken(token);
  if (keysym == NoSymbol) return 0;
  int keycode = 0;
  bool shift = false;
  if (!LookupKeysymLocked(keysym, keycode, shift)) {
    keycode = XKeysymToKeycode(g_dpy, static_cast<KeySym>(keysym));
  }
  return keycode;
}

bool ResolveChordLocked(const std::vector<std::string>& tokens, std::vector<int>& modifier_codes,
                        int& final_code) {
  modifier_codes.clear();
  final_code = 0;
  if (tokens.empty()) return false;
  for (size_t i = 0; i + 1 < tokens.size(); ++i) {
    int code = ModifierKeycodeLocked(tokens[i]);
    if (!code) return false;
    modifier_codes.push_back(code);
  }
  unsigned long keysym = KeysymForToken(tokens.back());
  if (keysym == NoSymbol) return false;
  int code = 0;
  bool shift = false;
  if (!LookupKeysymLocked(keysym, code, shift)) {
    code = XKeysymToKeycode(g_dpy, static_cast<KeySym>(keysym));
    if (!code) return false;
    if (shift) modifier_codes.push_back(XKeysymToKeycode(g_dpy, XK_Shift_L));
  } else {
    if (shift) modifier_codes.push_back(XKeysymToKeycode(g_dpy, XK_Shift_L));
  }
  final_code = code;
  return final_code != 0;
}

bool FocusWindowLocked(unsigned long window) {
  if (!g_seat || !window) return false;
  ResetXError();
  XISetFocus(g_dpy, g_seat->keyboard_id, static_cast<Window>(window), CurrentTime);
  XSync(g_dpy, False);
  return !HasXError();
}

unsigned long CurrentFocusWindowLocked() {
  Display* query = g_query_dpy ? g_query_dpy : g_dpy;
  Window focus = 0;
  int revert = 0;
  XGetInputFocus(query, &focus, &revert);
  Window root = DefaultRootWindow(query);
  if (focus != None && focus != PointerRoot && focus != root && WindowExistsLocked(focus)) {
    return focus;
  }
  unsigned long active = ActiveWindowIdLocked();
  if (active && WindowExistsLocked(static_cast<Window>(active))) return active;
  return 0;
}

bool FocusCurrentWindowLocked() {
  unsigned long window = CurrentFocusWindowLocked();
  if (!window) return false;
  return FocusWindowLocked(window);
}

unsigned long TargetWindowForPidLocked(int pid, int requested_window) {
  if (!g_dpy || pid <= 0) return 0;
  std::vector<WindowInfo> windows = ListXWindowsLocked(pid);
  if (windows.empty()) return 0;
  if (requested_window > 0) {
    for (const WindowInfo& info : windows) {
      if (info.id == static_cast<unsigned long>(requested_window)) return info.id;
    }
    return 0;
  }
  for (const WindowInfo& info : windows) {
    if (info.active) return info.id;
  }
  for (const WindowInfo& info : windows) {
    if (info.main) return info.id;
  }
  return windows.front().id;
}

bool FocusPidWindowLocked(int pid, int window_id, unsigned long& resolved_window) {
  resolved_window = TargetWindowForPidLocked(pid, window_id);
  if (!resolved_window) return false;
  return FocusWindowLocked(resolved_window);
}

bool FakeMotionLocked(int x, int y) {
  ResetXError();
  XTestFakeMotionEvent(g_dpy, DefaultScreen(g_dpy), x, y, CurrentTime);
  XSync(g_dpy, False);
  return !HasXError();
}

bool FakeButtonLocked(int button, bool down) {
  ResetXError();
  XTestFakeButtonEvent(g_dpy, static_cast<unsigned int>(button), down ? True : False, CurrentTime);
  XSync(g_dpy, False);
  return !HasXError();
}

bool FakeKeyLocked(int keycode, bool down) {
  ResetXError();
  XTestFakeKeyEvent(g_dpy, static_cast<unsigned int>(keycode), down ? True : False, CurrentTime);
  XSync(g_dpy, False);
  return !HasXError();
}

void RememberKeyLocked(int keycode) {
  if (g_seat) g_seat->held_keys.push_back(keycode);
}

void ForgetKeyLocked(int keycode) {
  if (!g_seat) return;
  auto& keys = g_seat->held_keys;
  auto it = std::find(keys.begin(), keys.end(), keycode);
  if (it != keys.end()) keys.erase(it);
}

void RememberButtonLocked(int button) {
  if (g_seat) g_seat->held_buttons.push_back(button);
}

void ForgetButtonLocked(int button) {
  if (!g_seat) return;
  auto& buttons = g_seat->held_buttons;
  auto it = std::find(buttons.begin(), buttons.end(), button);
  if (it != buttons.end()) buttons.erase(it);
}

bool PressModifiersLocked(const std::vector<std::string>& tokens, std::vector<int>& pressed) {
  pressed.clear();
  for (const std::string& token : tokens) {
    int code = ModifierKeycodeLocked(token);
    if (!code) return false;
    if (!FakeKeyLocked(code, true)) return false;
    pressed.push_back(code);
    RememberKeyLocked(code);
  }
  return true;
}

void ReleaseModifiersLocked(const std::vector<int>& pressed) {
  for (auto it = pressed.rbegin(); it != pressed.rend(); ++it) {
    FakeKeyLocked(*it, false);
    ForgetKeyLocked(*it);
  }
}

bool SendChordLocked(const std::string& chord, int hold_ms) {
  std::vector<std::string> tokens = SplitChord(chord);
  std::vector<int> modifiers;
  int final_code = 0;
  if (!ResolveChordLocked(tokens, modifiers, final_code)) return false;
  for (int code : modifiers) {
    if (!FakeKeyLocked(code, true)) {
      for (auto it = modifiers.rbegin(); it != modifiers.rend(); ++it) FakeKeyLocked(*it, false);
      return false;
    }
  }
  if (!FakeKeyLocked(final_code, true)) {
    for (auto it = modifiers.rbegin(); it != modifiers.rend(); ++it) FakeKeyLocked(*it, false);
    return false;
  }
  if (hold_ms > 0) std::this_thread::sleep_for(std::chrono::milliseconds(hold_ms));
  FakeKeyLocked(final_code, false);
  for (auto it = modifiers.rbegin(); it != modifiers.rend(); ++it) FakeKeyLocked(*it, false);
  return true;
}

int DecodeUtf8(const std::string& text, size_t& index) {
  unsigned char c = static_cast<unsigned char>(text[index]);
  if (c < 0x80) {
    index += 1;
    return c;
  }
  int extra = 0;
  int value = 0;
  if ((c & 0xe0) == 0xc0) {
    extra = 1;
    value = c & 0x1f;
  } else if ((c & 0xf0) == 0xe0) {
    extra = 2;
    value = c & 0x0f;
  } else if ((c & 0xf8) == 0xf0) {
    extra = 3;
    value = c & 0x07;
  } else {
    index += 1;
    return -1;
  }
  if (index + static_cast<size_t>(extra) >= text.size()) {
    index = text.size();
    return -1;
  }
  for (int i = 1; i <= extra; ++i) {
    unsigned char next = static_cast<unsigned char>(text[index + static_cast<size_t>(i)]);
    if ((next & 0xc0) != 0x80) {
      index += 1;
      return -1;
    }
    value = (value << 6) | (next & 0x3f);
  }
  index += static_cast<size_t>(extra) + 1;
  return value;
}

void TypeTextLocked(const std::string& text, int& sent, int& skipped) {
  sent = 0;
  skipped = 0;
  int shift_code = XKeysymToKeycode(g_dpy, XK_Shift_L);
  size_t index = 0;
  while (index < text.size()) {
    int codepoint = DecodeUtf8(text, index);
    if (codepoint < 0) {
      skipped += 1;
      continue;
    }
    unsigned long keysym = NoSymbol;
    if (codepoint == '\n' || codepoint == '\r') {
      keysym = XK_Return;
    } else if (codepoint == '\t') {
      keysym = XK_Tab;
    } else if (codepoint >= 0x20 && codepoint <= 0x7e) {
      keysym = static_cast<unsigned long>(codepoint);
    } else if (codepoint >= 0xa0 && codepoint <= 0xff) {
      keysym = static_cast<unsigned long>(codepoint);
    }
    if (keysym == NoSymbol) {
      skipped += 1;
      continue;
    }
    int keycode = 0;
    bool shift = false;
    if (!LookupKeysymLocked(keysym, keycode, shift)) {
      keycode = XKeysymToKeycode(g_dpy, static_cast<KeySym>(keysym));
      shift = false;
      if (!keycode) {
        skipped += 1;
        continue;
      }
    }
    if (shift && shift_code) FakeKeyLocked(shift_code, true);
    FakeKeyLocked(keycode, true);
    std::this_thread::sleep_for(std::chrono::milliseconds(4));
    FakeKeyLocked(keycode, false);
    if (shift && shift_code) FakeKeyLocked(shift_code, false);
    std::this_thread::sleep_for(std::chrono::milliseconds(3));
    sent += 1;
  }
}

// --------------------------- IME protection ---------------------------

bool ImeComposingActive() {
  const char* address = std::getenv("DBUS_SESSION_BUS_ADDRESS");
  if (!address || !*address) return false;
  DBusError error;
  dbus_error_init(&error);
  DBusConnection* connection = dbus_bus_get_private(DBUS_BUS_SESSION, &error);
  if (!connection) {
    dbus_error_free(&error);
    return false;
  }
  dbus_connection_set_exit_on_disconnect(connection, FALSE);
  bool active = false;
  DBusMessage* message = dbus_message_new_method_call(
      "org.fcitx.Fcitx5", "/controller", "org.fcitx.Fcitx.Controller1", "CurrentInputMethod");
  if (message) {
    DBusMessage* reply = dbus_connection_send_with_reply_and_block(connection, message, 400, &error);
    if (reply) {
      const char* name = nullptr;
      if (dbus_message_get_args(reply, &error, DBUS_TYPE_STRING, &name, DBUS_TYPE_INVALID)) {
        if (name && *name && std::strcmp(name, "keyboard-us") != 0 &&
            std::strncmp(name, "keyboard-us-", 12) != 0) {
          active = true;
        }
      }
      dbus_message_unref(reply);
    }
    dbus_message_unref(message);
  }
  dbus_error_free(&error);
  dbus_connection_close(connection);
  dbus_connection_unref(connection);
  return active;
}

// --------------------------- Hold jobs ---------------------------

struct HoldJob {
  napi_async_work work = nullptr;
  napi_deferred deferred = nullptr;
  std::string text;
  int duration_ms = 0;
  std::string session_key;
  int window_id = 0;
  std::shared_ptr<std::atomic<bool>> cancel;
  bool ok = false;
  std::string error;
};

std::mutex g_hold_mu;
std::unordered_multimap<std::string, std::shared_ptr<std::atomic<bool>>> g_holds;

void RegisterHoldToken(const std::string& session_key, const std::shared_ptr<std::atomic<bool>>& token) {
  std::lock_guard<std::mutex> lock(g_hold_mu);
  g_holds.emplace(session_key, token);
}

void UnregisterHoldToken(const std::shared_ptr<std::atomic<bool>>& token) {
  std::lock_guard<std::mutex> lock(g_hold_mu);
  for (auto it = g_holds.begin(); it != g_holds.end();) {
    if (it->second == token) {
      it = g_holds.erase(it);
    } else {
      ++it;
    }
  }
}

bool PathAppliesToSession(const std::string& key, const std::string& session_key) {
  return session_key.empty() || key == session_key;
}

void ExecuteHold(napi_env, void* data) {
  HoldJob* job = static_cast<HoldJob*>(data);
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  if (job->cancel && job->cancel->load()) {
    job->error = "cancelled";
    return;
  }
  EnsureXLocked();
  if (!EnsureSeatLocked()) {
    job->error = "seat_unavailable";
    return;
  }
  if (job->window_id > 0) {
    if (!FocusWindowLocked(static_cast<unsigned long>(job->window_id))) {
      job->error = "focus_failed";
      MaybeTeardownSeatLocked();
      return;
    }
  } else {
    if (!FocusCurrentWindowLocked()) {
      job->error = "focus_failed";
      MaybeTeardownSeatLocked();
      return;
    }
  }
  std::vector<std::string> tokens = SplitChord(job->text);
  std::vector<int> keycodes;
  for (const std::string& token : tokens) {
    int code = ModifierKeycodeLocked(token);
    if (!code) {
      job->error = "invalid_key";
      MaybeTeardownSeatLocked();
      return;
    }
    keycodes.push_back(code);
  }
  if (keycodes.empty()) {
    job->error = "invalid_key";
    MaybeTeardownSeatLocked();
    return;
  }
  for (int code : keycodes) {
    FakeKeyLocked(code, true);
    RememberKeyLocked(code);
  }
  int remaining = std::max(0, job->duration_ms);
  while (remaining > 0) {
    if (job->cancel && job->cancel->load()) {
      job->error = "cancelled";
      break;
    }
    int step = std::min(remaining, 20);
    std::this_thread::sleep_for(std::chrono::milliseconds(step));
    remaining -= step;
  }
  for (auto it = keycodes.rbegin(); it != keycodes.rend(); ++it) {
    FakeKeyLocked(*it, false);
    ForgetKeyLocked(*it);
  }
  job->ok = job->error.empty();
  MaybeTeardownSeatLocked();
}

void CompleteHold(napi_env env, napi_status, void* data) {
  HoldJob* job = static_cast<HoldJob*>(data);
  if (job->cancel) UnregisterHoldToken(job->cancel);
  napi_value result = MakeObject(env);
  SetBool(env, result, "ok", job->ok);
  if (!job->ok) SetString(env, result, "error", job->error.empty() ? "internal" : job->error);
  napi_resolve_deferred(env, job->deferred, result);
  if (job->work) napi_delete_async_work(env, job->work);
  delete job;
}

napi_value StartHold(napi_env env, const std::string& text, int duration_ms, const std::string& session_key,
                      int window_id) {
  napi_value promise = MakeUndefined(env);
  napi_deferred deferred = nullptr;
  if (napi_create_promise(env, &deferred, &promise) != napi_ok) return MakeUndefined(env);
  HoldJob* job = new HoldJob();
  job->deferred = deferred;
  job->text = text;
  job->duration_ms = duration_ms;
  job->session_key = session_key;
  job->window_id = window_id;
  job->cancel = std::make_shared<std::atomic<bool>>(false);
  RegisterHoldToken(session_key, job->cancel);
  napi_value resource_name;
  napi_create_string_utf8(env, "zcode-cua-hold", NAPI_AUTO_LENGTH, &resource_name);
  if (napi_create_async_work(env, nullptr, resource_name, ExecuteHold, CompleteHold, job, &job->work) != napi_ok) {
    UnregisterHoldToken(job->cancel);
    delete job;
    return MakeUndefined(env);
  }
  napi_queue_async_work(env, job->work);
  return promise;
}

// --------------------------- N-API helpers ---------------------------

std::vector<std::string> ReadModifierTokens(napi_env env, napi_value value) {
  std::vector<std::string> tokens;
  napi_valuetype type;
  napi_typeof(env, value, &type);
  if (type == napi_string) {
    std::string text;
    size_t length = 0;
    napi_get_value_string_utf8(env, value, nullptr, 0, &length);
    text.resize(length);
    size_t written = 0;
    napi_get_value_string_utf8(env, value, text.data(), text.size() + 1, &written);
    text.resize(written);
    return SplitChord(text);
  }
  if (type == napi_object) {
    bool is_array = false;
    napi_is_array(env, value, &is_array);
    if (is_array) {
      uint32_t length = 0;
      napi_get_array_length(env, value, &length);
      for (uint32_t i = 0; i < length; ++i) {
        napi_value item;
        napi_get_element(env, value, i, &item);
        napi_valuetype item_type;
        napi_typeof(env, item, &item_type);
        if (item_type != napi_string) continue;
        std::string text;
        size_t len = 0;
        napi_get_value_string_utf8(env, item, nullptr, 0, &len);
        text.resize(len);
        size_t written = 0;
        napi_get_value_string_utf8(env, item, text.data(), text.size() + 1, &written);
        text.resize(written);
        for (const std::string& part : SplitChord(text)) tokens.push_back(part);
      }
    }
  }
  return tokens;
}

int ReadButton(napi_env env, napi_value value, int fallback) {
  if (!value) return fallback;
  napi_valuetype type;
  napi_typeof(env, value, &type);
  if (type == napi_string) {
    std::string text;
    size_t length = 0;
    napi_get_value_string_utf8(env, value, nullptr, 0, &length);
    text.resize(length);
    size_t written = 0;
    napi_get_value_string_utf8(env, value, text.data(), text.size() + 1, &written);
    text.resize(written);
    std::string lower = LowerTrim(text);
    if (lower == "left" || lower == "l") return 1;
    if (lower == "middle" || lower == "m") return 2;
    if (lower == "right" || lower == "r") return 3;
    return fallback;
  }
  if (type == napi_number) {
    double raw = 0;
    napi_get_value_double(env, value, &raw);
    if (std::isfinite(raw) && raw >= 1 && raw <= 5) return static_cast<int>(raw);
  }
  return fallback;
}

}  // namespace

// --------------------------- Shared C++ API ---------------------------

std::string SessionType() {
  const char* session = std::getenv("XDG_SESSION_TYPE");
  if (session) {
    std::string lower = LowerTrim(session);
    if (lower == "wayland") return "wayland";
    if (lower == "x11" || lower == "x") return "x11";
  }
  const char* display = std::getenv("DISPLAY");
  if (display && *display) return "x11";
  return "";
}

unsigned long ActiveWindowId() {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  return ActiveWindowIdLocked();
}

int ActiveWindowPid() {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  return ActiveWindowPidLocked();
}

std::vector<WindowInfo> ListXWindows(int pid) {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  return ListXWindowsLocked(pid);
}

// --------------------------- N-API exports ---------------------------

namespace {

napi_value JsSessionType(napi_env env, napi_callback_info info) {
  return MakeString(env, SessionType());
}

napi_value JsListWindows(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value argv[8] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid)) return MakeArray(env);
  std::vector<WindowInfo> windows = ListXWindows(pid);
  napi_value array = MakeArray(env);
  for (const WindowInfo& window : windows) {
    napi_value item = MakeObject(env);
    SetString(env, item, "title", window.title);
    napi_value bounds = MakeArray(env);
    ArrayPush(env, bounds, MakeNumber(env, window.x));
    ArrayPush(env, bounds, MakeNumber(env, window.y));
    ArrayPush(env, bounds, MakeNumber(env, window.width));
    ArrayPush(env, bounds, MakeNumber(env, window.height));
    SetProp(env, item, "bounds", bounds);
    SetNumber(env, item, "window_id", static_cast<double>(window.id));
    SetBool(env, item, "main", window.main);
    SetBool(env, item, "focused", window.active);
    SetBool(env, item, "onscreen", window.onscreen);
    ArrayPush(env, array, item);
  }
  return array;
}

napi_value JsDisplays(napi_env env, napi_callback_info info) {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  napi_value array = MakeArray(env);
  if (!g_dpy) return array;
  int monitors = 0;
  XRRMonitorInfo* infos = XRRGetMonitors(g_dpy, DefaultRootWindow(g_dpy), True, &monitors);
  bool any_primary = false;
  if (infos && monitors > 0) {
    for (int i = 0; i < monitors; ++i) {
      if (infos[i].primary) any_primary = true;
    }
    for (int i = 0; i < monitors; ++i) {
      napi_value item = MakeObject(env);
      double id = infos[i].name ? static_cast<double>(infos[i].name) : static_cast<double>(i + 1);
      SetNumber(env, item, "id", id);
      napi_value bounds = MakeArray(env);
      ArrayPush(env, bounds, MakeNumber(env, infos[i].x));
      ArrayPush(env, bounds, MakeNumber(env, infos[i].y));
      ArrayPush(env, bounds, MakeNumber(env, infos[i].width));
      ArrayPush(env, bounds, MakeNumber(env, infos[i].height));
      SetProp(env, item, "bounds", bounds);
      bool main = infos[i].primary != 0 || (!any_primary && i == 0);
      SetBool(env, item, "main", main);
      SetNumber(env, item, "scale_factor", 1);
      ArrayPush(env, array, item);
    }
    XRRFreeMonitors(infos);
    if (monitors > 0) return array;
  } else if (infos) {
    XRRFreeMonitors(infos);
  }
  int width = DisplayWidth(g_dpy, DefaultScreen(g_dpy));
  int height = DisplayHeight(g_dpy, DefaultScreen(g_dpy));
  napi_value item = MakeObject(env);
  SetNumber(env, item, "id", 1);
  napi_value bounds = MakeArray(env);
  ArrayPush(env, bounds, MakeNumber(env, 0));
  ArrayPush(env, bounds, MakeNumber(env, 0));
  ArrayPush(env, bounds, MakeNumber(env, width));
  ArrayPush(env, bounds, MakeNumber(env, height));
  SetProp(env, item, "bounds", bounds);
  SetBool(env, item, "main", true);
  SetNumber(env, item, "scale_factor", 1);
  ArrayPush(env, array, item);
  return array;
}

napi_value JsCursorPoint(napi_env env, napi_callback_info info) {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  napi_value object = MakeObject(env);
  if (!g_dpy) {
    SetNumber(env, object, "x", 0);
    SetNumber(env, object, "y", 0);
    return object;
  }
  Window root_return = 0;
  Window child_return = 0;
  int root_x = 0;
  int root_y = 0;
  int win_x = 0;
  int win_y = 0;
  unsigned int mask = 0;
  Display* query = g_query_dpy ? g_query_dpy : g_dpy;
  ResetXError();
  if (XQueryPointer(query, DefaultRootWindow(query), &root_return, &child_return, &root_x, &root_y,
                    &win_x, &win_y, &mask)) {
    SetNumber(env, object, "x", root_x);
    SetNumber(env, object, "y", root_y);
  } else {
    SetNumber(env, object, "x", 0);
    SetNumber(env, object, "y", 0);
  }
  return object;
}

napi_value JsClickAtPoint(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value argv[10] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x = 0;
  int y = 0;
  if (!ArgInt(env, argv, argc, 0, x) || !ArgInt(env, argv, argc, 1, y)) return MakeBool(env, false);
  int button = ReadButton(env, argc > 2 ? argv[2] : nullptr, 1);
  int clicks = 1;
  ArgInt(env, argv, argc, 3, clicks);
  if (clicks < 1) clicks = 1;
  if (clicks > 5) clicks = 5;
  int expected_pid = 0;
  int expected_window = 0;
  ArgInt(env, argv, argc, 5, expected_pid);
  ArgInt(env, argv, argc, 6, expected_window);
  std::vector<std::string> modifiers;
  if (argc > 4) modifiers = ReadModifierTokens(env, argv[4]);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    if (expected_pid > 0 && ActiveWindowPidLocked() != expected_pid) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    if (expected_window > 0 && ActiveWindowIdLocked() != static_cast<unsigned long>(expected_window)) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    std::vector<int> pressed;
    if (!modifiers.empty() && !PressModifiersLocked(modifiers, pressed)) {
      ReleaseModifiersLocked(pressed);
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    bool ok = FakeMotionLocked(x, y);
    std::this_thread::sleep_for(std::chrono::milliseconds(20));
    for (int i = 0; ok && i < clicks; ++i) {
      ok = FakeButtonLocked(button, true);
      std::this_thread::sleep_for(std::chrono::milliseconds(12));
      if (ok) ok = FakeButtonLocked(button, false);
      std::this_thread::sleep_for(std::chrono::milliseconds(15));
    }
    ReleaseModifiersLocked(pressed);
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsMoveTo(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value argv[8] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x = 0;
  int y = 0;
  if (!ArgInt(env, argv, argc, 0, x) || !ArgInt(env, argv, argc, 1, y)) return MakeBool(env, false);
  int expected_pid = 0;
  int expected_window = 0;
  ArgInt(env, argv, argc, 2, expected_pid);
  ArgInt(env, argv, argc, 3, expected_window);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    if (expected_pid > 0 && ActiveWindowPidLocked() != expected_pid) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    if (expected_window > 0 && ActiveWindowIdLocked() != static_cast<unsigned long>(expected_window)) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    bool ok = FakeMotionLocked(x, y);
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsScrollAt(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value argv[10] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x = 0;
  int y = 0;
  if (!ArgInt(env, argv, argc, 0, x) || !ArgInt(env, argv, argc, 1, y)) return MakeBool(env, false);
  int amount = 0;
  ArgInt(env, argv, argc, 2, amount);
  if (amount <= 0) {
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  }
  if (amount > 100) amount = 100;
  std::string direction;
  ArgString(env, argv, argc, 3, direction);
  direction = LowerTrim(direction);
  int button = 5;
  if (direction == "up" || direction == "u") button = 4;
  else if (direction == "down" || direction == "d") button = 5;
  else if (direction == "left" || direction == "l") button = 6;
  else if (direction == "right" || direction == "r") button = 7;
  else return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    bool ok = FakeMotionLocked(x, y);
    std::this_thread::sleep_for(std::chrono::milliseconds(12));
    for (int i = 0; ok && i < amount; ++i) {
      ok = FakeButtonLocked(button, true);
      std::this_thread::sleep_for(std::chrono::milliseconds(4));
      if (ok) ok = FakeButtonLocked(button, false);
      std::this_thread::sleep_for(std::chrono::milliseconds(4));
    }
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsDrag(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value argv[10] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x1 = 0;
  int y1 = 0;
  int x2 = 0;
  int y2 = 0;
  if (!ArgInt(env, argv, argc, 0, x1) || !ArgInt(env, argv, argc, 1, y1) ||
      !ArgInt(env, argv, argc, 2, x2) || !ArgInt(env, argv, argc, 3, y2)) {
    return MakeBool(env, false);
  }
  int button = ReadButton(env, argc > 4 ? argv[4] : nullptr, 1);
  std::vector<std::string> modifiers;
  if (argc > 5) modifiers = ReadModifierTokens(env, argv[5]);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    std::vector<int> pressed;
    if (!modifiers.empty() && !PressModifiersLocked(modifiers, pressed)) {
      ReleaseModifiersLocked(pressed);
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    bool ok = FakeMotionLocked(x1, y1);
    std::this_thread::sleep_for(std::chrono::milliseconds(15));
    ok = ok && FakeButtonLocked(button, true);
    for (int step = 1; ok && step <= 12; ++step) {
      int px = x1 + (x2 - x1) * step / 12;
      int py = y1 + (y2 - y1) * step / 12;
      ok = FakeMotionLocked(px, py);
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    if (ok) ok = FakeButtonLocked(button, false);
    ReleaseModifiersLocked(pressed);
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsMouseDown(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x = 0;
  int y = 0;
  if (!ArgInt(env, argv, argc, 0, x) || !ArgInt(env, argv, argc, 1, y)) return MakeBool(env, false);
  int button = ReadButton(env, argc > 2 ? argv[2] : nullptr, 1);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    bool ok = FakeMotionLocked(x, y);
    if (ok) ok = FakeButtonLocked(button, true);
    if (!ok) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    g_seat->hold_depth += 1;
    RememberButtonLocked(button);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsMouseUp(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int x = 0;
  int y = 0;
  ArgInt(env, argv, argc, 0, x);
  ArgInt(env, argv, argc, 1, y);
  int button = ReadButton(env, argc > 2 ? argv[2] : nullptr, 1);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !g_seat) return MakeBool(env, false);
    if (!g_seat->held_buttons.empty()) button = g_seat->held_buttons.back();
    FakeMotionLocked(x, y);
    bool ok = FakeButtonLocked(button, false);
    ForgetButtonLocked(button);
    if (g_seat->hold_depth > 0) g_seat->hold_depth -= 1;
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsKeyDownGlobal(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::vector<std::string> tokens;
  if (argc > 0) tokens = ReadModifierTokens(env, argv[0]);
  if (tokens.empty()) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    FocusCurrentWindowLocked();
    std::vector<int> pressed;
    if (!PressModifiersLocked(tokens, pressed)) {
      ReleaseModifiersLocked(pressed);
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    g_seat->hold_depth += 1;
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsKeyUpGlobal(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::vector<std::string> tokens;
  if (argc > 0) tokens = ReadModifierTokens(env, argv[0]);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !g_seat) return MakeBool(env, false);
    for (auto it = tokens.rbegin(); it != tokens.rend(); ++it) {
      int code = ModifierKeycodeLocked(*it);
      if (code) {
        FakeKeyLocked(code, false);
        ForgetKeyLocked(code);
      }
    }
    if (g_seat->hold_depth > 0) g_seat->hold_depth -= 1;
    MaybeTeardownSeatLocked();
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsTypeTextGlobal(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string text;
  if (!ArgString(env, argv, argc, 0, text)) return MakeBool(env, false);
  if (text.empty()) {
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  }
  if (ImeComposingActive()) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    if (!FocusCurrentWindowLocked()) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    int sent = 0;
    int skipped = 0;
    TypeTextLocked(text, sent, skipped);
    MaybeTeardownSeatLocked();
    if (sent == 0 && skipped > 0) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsPressKeyGlobal(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string chord;
  if (!ArgString(env, argv, argc, 0, chord) || chord.empty()) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    if (!FocusCurrentWindowLocked()) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    bool ok = SendChordLocked(chord, 24);
    MaybeTeardownSeatLocked();
    if (!ok) return MakeBool(env, false);
    napi_value object = MakeObject(env);
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsHoldKeyGlobalAsync(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string chord;
  if (!ArgString(env, argv, argc, 0, chord) || chord.empty()) return MakeUndefined(env);
  double duration = 0;
  ArgDouble(env, argv, argc, 1, duration);
  std::string session_key;
  ArgString(env, argv, argc, 2, session_key);
  int duration_ms = static_cast<int>(std::max(0.0, std::min(duration, 30000.0)));
  return StartHold(env, chord, duration_ms, session_key, 0);
}

napi_value JsCancelInputHolds(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string session_key;
  ArgString(env, argv, argc, 0, session_key);
  std::lock_guard<std::mutex> lock(g_hold_mu);
  for (auto it = g_holds.begin(); it != g_holds.end();) {
    if (PathAppliesToSession(it->first, session_key)) {
      if (it->second) it->second->store(true);
      it = g_holds.erase(it);
    } else {
      ++it;
    }
  }
  return MakeUndefined(env);
}

bool VerifyAppIdentity(int pid, const std::string& expected) {
  if (expected.empty()) return true;
  std::string name;
  if (!AppNameForPid(pid, name)) return false;
  if (name.empty()) return false;
  return name == expected;
}

napi_value JsTypeTextToPidVerified(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value argv[8] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  std::string expected;
  ArgString(env, argv, argc, 1, expected);
  std::string text;
  ArgString(env, argv, argc, 2, text);
  int window_id = 0;
  ArgInt(env, argv, argc, 3, window_id);
  napi_value object = MakeObject(env);
  if (!VerifyAppIdentity(pid, expected)) {
    SetBool(env, object, "ok", false);
    SetString(env, object, "error", "identity_mismatch");
    return object;
  }
  if (ImeComposingActive()) {
    SetBool(env, object, "ok", false);
    SetString(env, object, "error", "ime_active");
    return object;
  }
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) {
      SetBool(env, object, "ok", false);
      SetString(env, object, "error", "seat_unavailable");
      return object;
    }
    unsigned long target = 0;
    if (!FocusPidWindowLocked(pid, window_id, target)) {
      MaybeTeardownSeatLocked();
      SetBool(env, object, "ok", false);
      SetString(env, object, "error", "window_unavailable");
      return object;
    }
    int sent = 0;
    int skipped = 0;
    TypeTextLocked(text, sent, skipped);
    MaybeTeardownSeatLocked();
    SetBool(env, object, "ok", true);
    return object;
  } catch (...) {
    SetBool(env, object, "ok", false);
    SetString(env, object, "error", "internal");
    return object;
  }
}

napi_value JsTypeTextToPid(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  std::string text;
  ArgString(env, argv, argc, 1, text);
  if (ImeComposingActive()) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    unsigned long target = 0;
    if (!FocusPidWindowLocked(pid, 0, target)) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    int sent = 0;
    int skipped = 0;
    TypeTextLocked(text, sent, skipped);
    MaybeTeardownSeatLocked();
    return MakeBool(env, true);
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsPressKeyToPidVerified(napi_env env, napi_callback_info info) {
  size_t argc = 8;
  napi_value argv[8] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  std::string expected;
  ArgString(env, argv, argc, 1, expected);
  std::string chord;
  ArgString(env, argv, argc, 2, chord);
  int window_id = 0;
  ArgInt(env, argv, argc, 3, window_id);
  napi_value object = MakeObject(env);
  if (!VerifyAppIdentity(pid, expected)) {
    SetBool(env, object, "ok", false);
    SetString(env, object, "error", "identity_mismatch");
    return object;
  }
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) {
      SetBool(env, object, "ok", false);
      SetString(env, object, "error", "seat_unavailable");
      return object;
    }
    unsigned long target = 0;
    if (!FocusPidWindowLocked(pid, window_id, target)) {
      MaybeTeardownSeatLocked();
      SetBool(env, object, "ok", false);
      SetString(env, object, "error", "window_unavailable");
      return object;
    }
    bool ok = SendChordLocked(chord, 24);
    MaybeTeardownSeatLocked();
    SetBool(env, object, "ok", ok);
    if (!ok) SetString(env, object, "error", "invalid_key");
    return object;
  } catch (...) {
    SetBool(env, object, "ok", false);
    SetString(env, object, "error", "internal");
    return object;
  }
}

napi_value JsPressKeyToPid(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  std::string chord;
  ArgString(env, argv, argc, 1, chord);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy || !EnsureSeatLocked()) return MakeBool(env, false);
    unsigned long target = 0;
    if (!FocusPidWindowLocked(pid, 0, target)) {
      MaybeTeardownSeatLocked();
      return MakeBool(env, false);
    }
    bool ok = SendChordLocked(chord, 24);
    MaybeTeardownSeatLocked();
    return MakeBool(env, ok);
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsHoldKeyToPidVerified(napi_env env, napi_callback_info info) {
  size_t argc = 10;
  napi_value argv[10] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeUndefined(env);
  std::string expected;
  ArgString(env, argv, argc, 1, expected);
  std::string chord;
  ArgString(env, argv, argc, 2, chord);
  double duration = 0;
  ArgDouble(env, argv, argc, 3, duration);
  std::string session_key;
  ArgString(env, argv, argc, 4, session_key);
  int window_id = 0;
  ArgInt(env, argv, argc, 5, window_id);
  if (!VerifyAppIdentity(pid, expected)) {
    napi_value promise = MakeUndefined(env);
    napi_deferred deferred = nullptr;
    if (napi_create_promise(env, &deferred, &promise) != napi_ok) return MakeUndefined(env);
    napi_value result = MakeObject(env);
    SetBool(env, result, "ok", false);
    SetString(env, result, "error", "identity_mismatch");
    napi_resolve_deferred(env, deferred, result);
    return promise;
  }
  int resolved_window = 0;
  {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy) return MakeUndefined(env);
    resolved_window = static_cast<int>(TargetWindowForPidLocked(pid, window_id));
  }
  if (!resolved_window) {
    napi_value promise = MakeUndefined(env);
    napi_deferred deferred = nullptr;
    if (napi_create_promise(env, &deferred, &promise) != napi_ok) return MakeUndefined(env);
    napi_value result = MakeObject(env);
    SetBool(env, result, "ok", false);
    SetString(env, result, "error", "window_unavailable");
    napi_resolve_deferred(env, deferred, result);
    return promise;
  }
  int duration_ms = static_cast<int>(std::max(0.0, std::min(duration, 30000.0)));
  return StartHold(env, chord, duration_ms, session_key, resolved_window);
}

bool SendActivateLocked(unsigned long window, int pid) {
  if (!g_dpy || !window) return false;
  Window root = DefaultRootWindow(g_dpy);
  ResetXError();
  XEvent event{};
  event.xclient.type = ClientMessage;
  event.xclient.send_event = True;
  event.xclient.display = g_dpy;
  event.xclient.window = static_cast<Window>(window);
  event.xclient.message_type = A_ACTIVE_WINDOW;
  event.xclient.format = 32;
  event.xclient.data.l[0] = 2;
  event.xclient.data.l[1] = CurrentTime;
  event.xclient.data.l[2] = 0;
  event.xclient.data.l[3] = 0;
  event.xclient.data.l[4] = 0;
  XSendEvent(g_dpy, root, False, SubstructureRedirectMask | SubstructureNotifyMask, &event);
  XRaiseWindow(g_dpy, static_cast<Window>(window));
  XSync(g_dpy, False);
  for (int attempt = 0; attempt < 35; ++attempt) {
    if (ActiveWindowIdLocked() == window) return true;
    Window focus = 0;
    int revert = 0;
    XGetInputFocus(g_dpy, &focus, &revert);
    if (focus == static_cast<Window>(window)) return true;
    std::this_thread::sleep_for(std::chrono::milliseconds(10));
  }
  ResetXError();
  XSetInputFocus(g_dpy, static_cast<Window>(window), RevertToParent, CurrentTime);
  XSync(g_dpy, False);
  Window focus = 0;
  int revert = 0;
  XGetInputFocus(g_dpy, &focus, &revert);
  if (focus == static_cast<Window>(window)) return true;
  if (pid > 0 && ActiveWindowPidLocked() == pid) return true;
  return false;
}

napi_value JsActivateApplication(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy) return MakeBool(env, false);
    std::vector<WindowInfo> windows = ListXWindowsLocked(pid);
    if (windows.empty()) return MakeBool(env, false);
    unsigned long target = windows.front().id;
    for (const WindowInfo& info : windows) {
      if (info.active) {
        target = info.id;
        break;
      }
    }
    bool ok = SendActivateLocked(target, pid);
    return MakeBool(env, ok);
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsActivateWindow(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeBool(env, false);
  std::string expected;
  ArgString(env, argv, argc, 1, expected);
  int window_id = 0;
  if (!ArgInt(env, argv, argc, 2, window_id) || window_id <= 0) return MakeBool(env, false);
  if (!VerifyAppIdentity(pid, expected)) return MakeBool(env, false);
  try {
    std::lock_guard<std::recursive_mutex> lock(g_xmu);
    EnsureXLocked();
    if (!g_dpy) return MakeBool(env, false);
    std::vector<WindowInfo> windows = ListXWindowsLocked(pid);
    bool found = false;
    for (const WindowInfo& info : windows) {
      if (info.id == static_cast<unsigned long>(window_id)) {
        found = true;
        break;
      }
    }
    if (!found) return MakeBool(env, false);
    bool ok = SendActivateLocked(static_cast<unsigned long>(window_id), pid);
    return MakeBool(env, ok);
  } catch (...) {
    return MakeBool(env, false);
  }
}

napi_value JsGetForegroundRootWindowId(napi_env env, napi_callback_info info) {
  std::lock_guard<std::recursive_mutex> lock(g_xmu);
  EnsureXLocked();
  if (!g_dpy) return MakeNumber(env, 0);
  return MakeNumber(env, static_cast<double>(ActiveWindowIdLocked()));
}

napi_value JsTerminateApplicationVerified(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 1 || pid == static_cast<int>(getpid())) {
    return MakeBool(env, false);
  }
  std::string expected;
  ArgString(env, argv, argc, 1, expected);
  if (!VerifyAppIdentity(pid, expected)) return MakeBool(env, false);
  if (kill(static_cast<pid_t>(pid), SIGTERM) != 0) return MakeBool(env, false);
  return MakeBool(env, true);
}

napi_value JsGhostState(napi_env env, napi_callback_info info) {
  napi_value object = MakeObject(env);
  SetBool(env, object, "enabled", true);
  SetBool(env, object, "shown", false);
  SetNumber(env, object, "x", 0);
  SetNumber(env, object, "y", 0);
  return object;
}

napi_value JsGhostHide(napi_env env, napi_callback_info info) {
  napi_value object = MakeObject(env);
  SetBool(env, object, "ok", true);
  return object;
}

}  // namespace

void RegisterX11(napi_env env, napi_value exports) {
  auto add = [&](const char* name, napi_callback callback) {
    napi_value fn;
    if (napi_create_function(env, name, NAPI_AUTO_LENGTH, callback, nullptr, &fn) == napi_ok) {
      SetProp(env, exports, name, fn);
    }
  };
  add("sessionType", JsSessionType);
  add("listWindows", JsListWindows);
  add("displays", JsDisplays);
  add("cursorPoint", JsCursorPoint);
  add("clickAtPoint", JsClickAtPoint);
  add("moveTo", JsMoveTo);
  add("scrollAt", JsScrollAt);
  add("drag", JsDrag);
  add("mouseDown", JsMouseDown);
  add("mouseUp", JsMouseUp);
  add("keyDownGlobal", JsKeyDownGlobal);
  add("keyUpGlobal", JsKeyUpGlobal);
  add("typeTextGlobal", JsTypeTextGlobal);
  add("pressKeyGlobal", JsPressKeyGlobal);
  add("holdKeyGlobalAsync", JsHoldKeyGlobalAsync);
  add("cancelInputHoldsForSession", JsCancelInputHolds);
  add("typeTextToPid", JsTypeTextToPid);
  add("typeTextToPidVerified", JsTypeTextToPidVerified);
  add("pressKeyToPid", JsPressKeyToPid);
  add("pressKeyToPidVerified", JsPressKeyToPidVerified);
  add("holdKeyToPidVerified", JsHoldKeyToPidVerified);
  add("activateApplication", JsActivateApplication);
  add("activateWindow", JsActivateWindow);
  add("getForegroundRootWindowId", JsGetForegroundRootWindowId);
  add("terminateApplicationVerified", JsTerminateApplicationVerified);
  add("ghostState", JsGhostState);
  add("ghostHide", JsGhostHide);
}

}  // namespace cua
