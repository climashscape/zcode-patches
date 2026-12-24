#include "common.h"

#include <atspi/atspi.h>
#include <glib.h>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <mutex>
#include <string>
#include <unordered_map>
#include <unordered_set>
#include <vector>

namespace cua {
namespace {

std::once_flag g_atspi_once;
bool g_atspi_ready = false;

struct RefEntry {
  AtspiAccessible* acc = nullptr;
  guint owner_pid = 0;
  int window_id = 0;
  bool has_transform = false;
  double scale_x = 1.0;
  double scale_y = 1.0;
  int ax = 0;
  int ay = 0;
  int wx = 0;
  int wy = 0;
};

struct BoundsTransform {
  bool valid = false;
  double scale_x = 1.0;
  double scale_y = 1.0;
  int ax = 0;
  int ay = 0;
  int wx = 0;
  int wy = 0;
};

struct FrameInfo {
  AtspiAccessible* acc = nullptr;
  std::string title;
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  bool active = false;
  bool focused = false;
};

bool TryScale(int frame_w, int frame_h, int win_w, int win_h, double& sx, double& sy) {
  if (frame_w <= 0 || frame_h <= 0 || win_w <= 0 || win_h <= 0) return false;
  sx = static_cast<double>(win_w) / static_cast<double>(frame_w);
  sy = static_cast<double>(win_h) / static_cast<double>(frame_h);
  // AT-SPI reports logical toolkit coordinates; X11 input/screenshots use
  // physical root pixels. On HiDPI desktops the ratio is the toolkit scale
  // factor (for example 2.0 on GTK and 2.6 on Electron with Xft.dpi=250).
  return sx >= 0.25 && sx <= 8.0 && sy >= 0.25 && sy <= 8.0;
}

bool ComputeBoundsTransform(const FrameInfo& frame, const WindowInfo& window,
                            BoundsTransform& out) {
  double csx = 1.0, csy = 1.0, osx = 1.0, osy = 1.0;
  bool client_ok = TryScale(frame.width, frame.height, window.width, window.height, csx, csy);
  bool outer_ok = TryScale(frame.width, frame.height, window.outer_width, window.outer_height,
                           osx, osy);
  if (!client_ok && !outer_ok) return false;
  bool use_outer = false;
  if (client_ok && outer_ok) {
    double client_diff = std::fabs(csx - csy) / std::max(csx, csy);
    double outer_diff = std::fabs(osx - osy) / std::max(osx, osy);
    use_outer = outer_diff + 1e-6 < client_diff;
  } else {
    use_outer = outer_ok;
  }
  out.valid = true;
  out.ax = frame.x;
  out.ay = frame.y;
  if (use_outer) {
    out.scale_x = osx;
    out.scale_y = osy;
    out.wx = window.outer_x;
    out.wy = window.outer_y;
  } else {
    out.scale_x = csx;
    out.scale_y = csy;
    out.wx = window.x;
    out.wy = window.y;
  }
  return true;
}

BoundsTransform MakeTransformForWindow(int frame_x, int frame_y, int frame_w, int frame_h,
                                       const WindowInfo& window) {
  FrameInfo frame;
  frame.x = frame_x;
  frame.y = frame_y;
  frame.width = frame_w;
  frame.height = frame_h;
  BoundsTransform transform;
  ComputeBoundsTransform(frame, window, transform);
  return transform;
}

BoundsTransform TransformFromEntry(const RefEntry& entry) {
  BoundsTransform transform;
  transform.valid = entry.has_transform;
  transform.scale_x = entry.scale_x;
  transform.scale_y = entry.scale_y;
  transform.ax = entry.ax;
  transform.ay = entry.ay;
  transform.wx = entry.wx;
  transform.wy = entry.wy;
  return transform;
}

void ApplyBoundsTransform(const BoundsTransform& transform, int raw_x, int raw_y, int raw_w,
                          int raw_h, int& out_x, int& out_y, int& out_w, int& out_h) {
  if (!transform.valid) {
    out_x = raw_x;
    out_y = raw_y;
    out_w = raw_w;
    out_h = raw_h;
    return;
  }
  out_x = static_cast<int>(std::llround(transform.wx + (raw_x - transform.ax) * transform.scale_x));
  out_y = static_cast<int>(std::llround(transform.wy + (raw_y - transform.ay) * transform.scale_y));
  out_w = static_cast<int>(std::llround(raw_w * transform.scale_x));
  out_h = static_cast<int>(std::llround(raw_h * transform.scale_y));
}

std::unordered_map<std::string, RefEntry> g_refs;
std::vector<std::string> g_ref_order;
unsigned long long g_generation = 0;
unsigned long long g_point_counter = 0;

std::string LowerStd(std::string value) {
  for (char& c : value) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return value;
}

std::string TrimStd(const std::string& input) {
  size_t begin = 0;
  size_t end = input.size();
  while (begin < end && std::isspace(static_cast<unsigned char>(input[begin]))) ++begin;
  while (end > begin && std::isspace(static_cast<unsigned char>(input[end - 1]))) --end;
  return input.substr(begin, end - begin);
}

std::string ReadProcessComm(int pid) {
  if (pid <= 0) return "";
  std::ifstream file("/proc/" + std::to_string(pid) + "/comm");
  if (!file.good()) return "";
  std::string line;
  std::getline(file, line);
  line = TrimStd(line);
  return line;
}

void EnsureAtspi() {
  std::call_once(g_atspi_once, []() {
    int rc = atspi_init();
    g_atspi_ready = rc == 0;
  });
}

std::string TakeString(gchar* value) {
  if (!value) return "";
  std::string out(value);
  g_free(value);
  return out;
}

void ClearError(GError*& error) {
  if (error) {
    g_error_free(error);
    error = nullptr;
  }
}

std::string AccessibleName(AtspiAccessible* acc) {
  if (!acc) return "";
  GError* error = nullptr;
  gchar* name = atspi_accessible_get_name(acc, &error);
  ClearError(error);
  return TakeString(name);
}

std::string AccessibleDescription(AtspiAccessible* acc) {
  if (!acc) return "";
  GError* error = nullptr;
  gchar* value = atspi_accessible_get_description(acc, &error);
  ClearError(error);
  return TakeString(value);
}

std::string AccessibleRoleName(AtspiAccessible* acc) {
  if (!acc) return "";
  GError* error = nullptr;
  gchar* role = atspi_accessible_get_role_name(acc, &error);
  ClearError(error);
  std::string out = TakeString(role);
  if (!out.empty()) return out;
  error = nullptr;
  AtspiRole raw = atspi_accessible_get_role(acc, &error);
  ClearError(error);
  gchar* fallback = atspi_role_get_name(raw);
  return TakeString(fallback);
}

guint AccessiblePid(AtspiAccessible* acc) {
  if (!acc) return 0;
  GError* error = nullptr;
  guint pid = atspi_accessible_get_process_id(acc, &error);
  ClearError(error);
  return pid;
}

int ChildCount(AtspiAccessible* acc) {
  if (!acc) return 0;
  GError* error = nullptr;
  gint count = atspi_accessible_get_child_count(acc, &error);
  ClearError(error);
  if (count < 0) return 0;
  return count;
}

AtspiAccessible* ChildAt(AtspiAccessible* acc, int index) {
  if (!acc) return nullptr;
  GError* error = nullptr;
  AtspiAccessible* child = atspi_accessible_get_child_at_index(acc, index, &error);
  ClearError(error);
  return child;
}

struct StateFacts {
  bool enabled = true;
  bool focused = false;
  bool editable = false;
  bool defunct = false;
  bool selected = false;
  bool active = false;
  bool showing = false;
};

StateFacts ReadStates(AtspiAccessible* acc) {
  StateFacts facts;
  if (!acc) return facts;
  AtspiStateSet* set = atspi_accessible_get_state_set(acc);
  if (!set) return facts;
  facts.enabled = atspi_state_set_contains(set, ATSPI_STATE_ENABLED) ||
                  atspi_state_set_contains(set, ATSPI_STATE_SENSITIVE);
  facts.focused = atspi_state_set_contains(set, ATSPI_STATE_FOCUSED);
  facts.editable = atspi_state_set_contains(set, ATSPI_STATE_EDITABLE);
  facts.defunct = atspi_state_set_contains(set, ATSPI_STATE_DEFUNCT);
  facts.selected = atspi_state_set_contains(set, ATSPI_STATE_SELECTED);
  facts.active = atspi_state_set_contains(set, ATSPI_STATE_ACTIVE);
  facts.showing = atspi_state_set_contains(set, ATSPI_STATE_SHOWING);
  g_object_unref(set);
  return facts;
}

bool IsDefunct(AtspiAccessible* acc) {
  if (!acc) return true;
  AtspiStateSet* set = atspi_accessible_get_state_set(acc);
  if (!set) return false;
  bool defunct = atspi_state_set_contains(set, ATSPI_STATE_DEFUNCT);
  g_object_unref(set);
  return defunct;
}

struct IfaceSet {
  bool action = false;
  bool component = false;
  bool text = false;
  bool editable = false;
  bool value = false;
};

IfaceSet ReadInterfaces(AtspiAccessible* acc) {
  IfaceSet set;
  if (!acc) return set;
  GArray* array = atspi_accessible_get_interfaces(acc);
  if (!array) return set;
  for (guint i = 0; i < array->len; ++i) {
    const gchar* name = g_array_index(array, const gchar*, i);
    if (!name) continue;
    std::string lower = LowerStd(name);
    if (lower == "action") set.action = true;
    else if (lower == "component") set.component = true;
    else if (lower == "text") set.text = true;
    else if (lower == "editabletext") set.editable = true;
    else if (lower == "value") set.value = true;
  }
  g_array_free(array, TRUE);
  return set;
}

bool GetBounds(AtspiAccessible* acc, int& x, int& y, int& width, int& height) {
  x = y = width = height = 0;
  if (!acc) return false;
  AtspiComponent* component = atspi_accessible_get_component_iface(acc);
  if (!component) return false;
  GError* error = nullptr;
  AtspiRect* rect = atspi_component_get_extents(component, ATSPI_COORD_TYPE_SCREEN, &error);
  ClearError(error);
  bool ok = false;
  if (rect) {
    x = rect->x;
    y = rect->y;
    width = rect->width;
    height = rect->height;
    g_boxed_free(ATSPI_TYPE_RECT, rect);
    ok = true;
  }
  g_object_unref(component);
  return ok;
}

std::string ReadTextValue(AtspiAccessible* acc, const IfaceSet& ifaces, bool& has_value) {
  has_value = false;
  if (!acc) return "";
  if (ifaces.text) {
    AtspiText* text = atspi_accessible_get_text_iface(acc);
    if (text) {
      GError* error = nullptr;
      gint count = atspi_text_get_character_count(text, &error);
      ClearError(error);
      error = nullptr;
      gint end = -1;
      if (count >= 0) end = std::min(count, 4096);
      gchar* content = atspi_text_get_text(text, 0, end, &error);
      ClearError(error);
      if (content) {
        std::string out(content);
        g_free(content);
        if (out.size() > 16384) out.resize(16384);
        g_object_unref(text);
        has_value = true;
        return out;
      }
      g_object_unref(text);
    }
  }
  if (ifaces.value) {
    AtspiValue* value = atspi_accessible_get_value_iface(acc);
    if (value) {
      GError* error = nullptr;
      gchar* text = atspi_value_get_text(value, &error);
      ClearError(error);
      if (text) {
        std::string out(text);
        g_free(text);
        g_object_unref(value);
        has_value = true;
        return out;
      }
      error = nullptr;
      double current = atspi_value_get_current_value(value, &error);
      ClearError(error);
      g_object_unref(value);
      char buffer[64];
      std::snprintf(buffer, sizeof(buffer), "%.12g", current);
      has_value = true;
      return buffer;
    }
  }
  return "";
}

bool IsPressLike(const std::string& lower) {
  static const char* kNames[] = {"click", "press", "activate", "toggle", "invoke", "select", "expand",
                                 "check", "uncheck", "open", "jump", "button"};
  for (const char* name : kNames) {
    if (lower.find(name) != std::string::npos) return true;
  }
  return false;
}

bool IsMenuLike(const std::string& lower) {
  return lower.find("menu") != std::string::npos || lower.find("popup") != std::string::npos;
}

std::string CanonicalAction(const std::string& raw) {
  std::string lower = LowerStd(TrimStd(raw));
  if (IsMenuLike(lower)) return "AXShowMenu";
  if (IsPressLike(lower)) return "AXPress";
  return TrimStd(raw);
}

std::vector<std::string> ReadRawActionNames(AtspiAction* action) {
  std::vector<std::string> names;
  if (!action) return names;
  GError* error = nullptr;
  gint count = atspi_action_get_n_actions(action, &error);
  ClearError(error);
  if (count <= 0 || count > 256) return names;
  for (gint i = 0; i < count; ++i) {
    error = nullptr;
    gchar* name = atspi_action_get_action_name(action, i, &error);
    ClearError(error);
    if (name) {
      names.push_back(name);
      g_free(name);
    } else {
      names.push_back("");
    }
  }
  return names;
}

std::vector<std::string> ReadActionNames(AtspiAccessible* acc) {
  std::vector<std::string> canonical;
  if (!acc) return canonical;
  AtspiAction* action = atspi_accessible_get_action_iface(acc);
  if (!action) return canonical;
  std::vector<std::string> raw = ReadRawActionNames(action);
  g_object_unref(action);
  for (const std::string& name : raw) {
    std::string value = CanonicalAction(name);
    if (value.empty()) continue;
    if (std::find(canonical.begin(), canonical.end(), value) == canonical.end()) {
      canonical.push_back(value);
    }
  }
  return canonical;
}

std::string TitleOf(AtspiAccessible* acc) {
  std::string name = AccessibleName(acc);
  if (!name.empty()) return name;
  return AccessibleDescription(acc);
}

bool BuildElement(napi_env env, AtspiAccessible* acc, guint owner_pid, int window_id,
                  const std::string& ref, const BoundsTransform& transform, napi_value& out) {
  if (!acc) return false;
  StateFacts states = ReadStates(acc);
  if (states.defunct) return false;
  IfaceSet ifaces = ReadInterfaces(acc);
  std::string role = AccessibleRoleName(acc);
  std::string title = TitleOf(acc);
  bool has_value = false;
  std::string value = ReadTextValue(acc, ifaces, has_value);
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  if (ifaces.component) {
    GetBounds(acc, x, y, width, height);
  }
  int physical_x = 0;
  int physical_y = 0;
  int physical_width = 0;
  int physical_height = 0;
  ApplyBoundsTransform(transform, x, y, width, height, physical_x, physical_y, physical_width,
                       physical_height);
  x = physical_x;
  y = physical_y;
  width = physical_width;
  height = physical_height;
  bool editable = false;
  if (ifaces.editable) {
    AtspiEditableText* editable_iface = atspi_accessible_get_editable_text_iface(acc);
    if (editable_iface) {
      editable = true;
      g_object_unref(editable_iface);
    }
  }
  if (!editable && states.editable) editable = true;
  std::vector<std::string> actions = ifaces.action ? ReadActionNames(acc) : std::vector<std::string>();

  napi_value object = MakeObject(env);
  SetString(env, object, "ref", ref);
  SetString(env, object, "role", role);
  SetString(env, object, "title", title);
  if (has_value) {
    SetString(env, object, "value", value);
  } else {
    SetNull(env, object, "value");
  }
  napi_value bounds = MakeArray(env);
  ArrayPush(env, bounds, MakeNumber(env, x));
  ArrayPush(env, bounds, MakeNumber(env, y));
  ArrayPush(env, bounds, MakeNumber(env, width));
  ArrayPush(env, bounds, MakeNumber(env, height));
  SetProp(env, object, "bounds", bounds);
  SetBool(env, object, "enabled", states.enabled);
  SetBool(env, object, "focused", states.focused);
  SetBool(env, object, "editable", editable);
  napi_value action_array = MakeArray(env);
  for (const std::string& action : actions) ArrayPush(env, action_array, MakeString(env, action));
  SetProp(env, object, "actions", action_array);
  SetNumber(env, object, "ownerPid", static_cast<double>(owner_pid));
  SetNumber(env, object, "windowId", static_cast<double>(window_id));
  out = object;
  return true;
}

void UnrefRef(const std::string& key) {
  auto it = g_refs.find(key);
  if (it == g_refs.end()) return;
  if (it->second.acc) g_object_unref(it->second.acc);
  g_refs.erase(it);
}

void RetireRefsForPid(guint pid) {
  std::vector<std::string> keys;
  for (const auto& kv : g_refs) {
    if (kv.second.owner_pid == pid) keys.push_back(kv.first);
  }
  for (const std::string& key : keys) UnrefRef(key);
  if (!keys.empty()) {
    g_ref_order.erase(
        std::remove_if(g_ref_order.begin(), g_ref_order.end(),
                       [&](const std::string& key) { return g_refs.find(key) == g_refs.end(); }),
        g_ref_order.end());
  }
}

void TrimRefRegistry() {
  const size_t kMaxRefs = 12000;
  size_t guard = 0;
  while (g_refs.size() > kMaxRefs && !g_ref_order.empty() && guard < 64) {
    std::string key = g_ref_order.front();
    g_ref_order.erase(g_ref_order.begin());
    if (g_refs.find(key) != g_refs.end()) UnrefRef(key);
    ++guard;
  }
}

std::string RegisterRef(const std::string& key, AtspiAccessible* owned_acc, guint pid, int window_id,
                        const BoundsTransform& transform = BoundsTransform()) {
  RefEntry entry;
  entry.acc = owned_acc;
  entry.owner_pid = pid;
  entry.window_id = window_id;
  entry.has_transform = transform.valid;
  entry.scale_x = transform.scale_x;
  entry.scale_y = transform.scale_y;
  entry.ax = transform.ax;
  entry.ay = transform.ay;
  entry.wx = transform.wx;
  entry.wy = transform.wy;
  g_refs[key] = entry;
  g_ref_order.push_back(key);
  TrimRefRegistry();
  return key;
}

AtspiAccessible* DesktopAppAt(int index) {
  EnsureAtspi();
  if (!g_atspi_ready) return nullptr;
  AtspiAccessible* desktop = atspi_get_desktop(0);
  if (!desktop) return nullptr;
  AtspiAccessible* app = ChildAt(desktop, index);
  g_object_unref(desktop);
  return app;
}

int DesktopAppCount() {
  EnsureAtspi();
  if (!g_atspi_ready) return 0;
  AtspiAccessible* desktop = atspi_get_desktop(0);
  if (!desktop) return 0;
  int count = ChildCount(desktop);
  g_object_unref(desktop);
  return count;
}

AtspiAccessible* FindAppByPid(guint pid) {
  if (pid == 0) return nullptr;
  int count = DesktopAppCount();
  for (int i = 0; i < count; ++i) {
    AtspiAccessible* app = DesktopAppAt(i);
    if (!app) continue;
    guint app_pid = AccessiblePid(app);
    if (app_pid == pid) return app;
    g_object_unref(app);
  }
  return nullptr;
}

std::string AppDisplayName(AtspiAccessible* app, guint pid) {
  std::string name = AccessibleName(app);
  if (name.empty()) name = ReadProcessComm(static_cast<int>(pid));
  return name;
}

long long RectArea(const FrameInfo& frame) {
  if (frame.width <= 0 || frame.height <= 0) return 0;
  return static_cast<long long>(frame.width) * static_cast<long long>(frame.height);
}

bool RectContains(int x, int y, int width, int height, int px, int py) {
  return width > 0 && height > 0 && px >= x && px < x + width && py >= y && py < y + height;
}

bool NearBounds(int ax, int ay, int aw, int ah, int bx, int by, int bw, int bh, int tolerance) {
  return std::abs(ax - bx) <= tolerance && std::abs(ay - by) <= tolerance &&
         std::abs(aw - bw) <= tolerance * 2 && std::abs(ah - bh) <= tolerance * 2;
}

int WindowMatchScore(const FrameInfo& frame, const WindowInfo& window) {
  int evidence = 0;
  if (!frame.title.empty() && window.title == frame.title) {
    evidence += 6;
  } else if (!frame.title.empty() && !window.title.empty() &&
             (frame.title.find(window.title) != std::string::npos ||
              window.title.find(frame.title) != std::string::npos)) {
    evidence += 2;
  }
  bool scaled_match = false;
  if (frame.width > 8 && frame.height > 8) {
    BoundsTransform transform;
    if (ComputeBoundsTransform(frame, window, transform)) {
      double tolerance_x = std::max(24.0, transform.scale_x * 16.0);
      double tolerance_y = std::max(24.0, transform.scale_y * 16.0);
      double expected_x = frame.x * transform.scale_x;
      double expected_y = frame.y * transform.scale_y;
      if (std::fabs(transform.wx - expected_x) <= tolerance_x &&
          std::fabs(transform.wy - expected_y) <= tolerance_y) {
        evidence += 8;
        scaled_match = true;
      }
    }
  }
  if (!scaled_match &&
      NearBounds(frame.x, frame.y, frame.width, frame.height, window.x, window.y,
                 window.width, window.height, 48)) {
    evidence += 8;
  }
  int cx = frame.x + frame.width / 2;
  int cy = frame.y + frame.height / 2;
  if (window.outer_width > 0 && window.outer_height > 0 && frame.width > 0 && frame.height > 0) {
    double sx = static_cast<double>(window.outer_width) / frame.width;
    double sy = static_cast<double>(window.outer_height) / frame.height;
    if (RectContains(window.outer_x, window.outer_y, window.outer_width, window.outer_height,
                     static_cast<int>(cx * sx), static_cast<int>(cy * sy))) {
      evidence += 2;
    }
  }
  if (evidence <= 0) return 0;
  return evidence + (window.active ? 3 : 0) + (window.main ? 1 : 0);
}

bool ComputeWindowForFrame(const std::vector<WindowInfo>& windows, const FrameInfo& frame,
                           WindowInfo* matched) {
  if (!matched) return false;
  const WindowInfo* best = nullptr;
  int best_score = 0;
  for (const WindowInfo& window : windows) {
    int score = WindowMatchScore(frame, window);
    if (score > best_score) {
      best = &window;
      best_score = score;
    }
  }
  if (!best) return false;
  *matched = *best;
  return true;
}

bool FindAtPoint(AtspiAccessible* node, int px, int py, int depth, guint pid, int window_id,
                 const BoundsTransform& transform, AtspiAccessible** best, int* best_depth,
                 long long* best_area, int* best_window, bool active_app) {
  if (!node || depth > 32) return false;
  if (IsDefunct(node)) return false;
  int raw_x = 0;
  int raw_y = 0;
  int raw_width = 0;
  int raw_height = 0;
  bool has_bounds = GetBounds(node, raw_x, raw_y, raw_width, raw_height);
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  ApplyBoundsTransform(transform, raw_x, raw_y, raw_width, raw_height, x, y, width, height);
  if (has_bounds && width > 0 && height > 0 && !RectContains(x, y, width, height, px, py)) {
    return false;
  }
  bool improved = false;
  if (has_bounds && width > 0 && height > 0 && RectContains(x, y, width, height, px, py)) {
    long long area = static_cast<long long>(width) * height;
    bool better = false;
    if (*best == nullptr) {
      better = true;
    } else if (depth > *best_depth) {
      better = true;
    } else if (depth == *best_depth && area < *best_area) {
      better = true;
    }
    if (better) {
      if (*best) g_object_unref(*best);
      *best = static_cast<AtspiAccessible*>(g_object_ref(node));
      *best_depth = depth;
      *best_area = area;
      *best_window = window_id;
      improved = true;
    }
  }
  int count = ChildCount(node);
  if (count > 512) count = 512;
  for (int i = 0; i < count; ++i) {
    AtspiAccessible* child = ChildAt(node, i);
    if (!child) continue;
    bool child_found = FindAtPoint(child, px, py, depth + 1, pid, window_id, transform, best,
                                   best_depth, best_area, best_window, active_app);
    g_object_unref(child);
    if (child_found) improved = true;
  }
  return improved;
}

bool InterfaceNamesContain(const std::string& lower, const char* needle) {
  return lower.find(needle) != std::string::npos;
}

}  // namespace

// --------------------------- Shared C++ API ---------------------------

bool AppNameForPid(int pid, std::string& name) {
  if (pid <= 0) return false;
  AtspiAccessible* app = FindAppByPid(static_cast<guint>(pid));
  if (!app) return false;
  name = AppDisplayName(app, static_cast<guint>(pid));
  g_object_unref(app);
  return true;
}

namespace {

napi_value JsProbeAccessibility(napi_env env, napi_callback_info info) {
  EnsureAtspi();
  if (!g_atspi_ready) return MakeBool(env, false);
  AtspiAccessible* desktop = atspi_get_desktop(0);
  if (!desktop) return MakeBool(env, false);
  bool ok = ChildCount(desktop) >= 0;
  g_object_unref(desktop);
  return MakeBool(env, ok);
}

napi_value JsProbeAccessibilityStatus(napi_env env, napi_callback_info info) {
  EnsureAtspi();
  napi_value object = MakeObject(env);
  bool ok = false;
  if (g_atspi_ready) {
    AtspiAccessible* desktop = atspi_get_desktop(0);
    if (desktop) {
      ok = ChildCount(desktop) >= 0;
      g_object_unref(desktop);
    }
  }
  SetBool(env, object, "ok", ok);
  if (ok) {
    SetNull(env, object, "axError");
  } else {
    SetString(env, object, "axError", "api_disabled");
  }
  return object;
}

napi_value JsListApplications(napi_env env, napi_callback_info info) {
  napi_value array = MakeArray(env);
  int count = DesktopAppCount();
  if (count <= 0) return array;
  int active_pid = ActiveWindowPid();
  std::unordered_set<guint> seen;
  for (int i = 0; i < count; ++i) {
    AtspiAccessible* app = DesktopAppAt(i);
    if (!app) continue;
    guint pid = AccessiblePid(app);
    if (pid == 0 || !seen.insert(pid).second) {
      g_object_unref(app);
      continue;
    }
    std::string name = AppDisplayName(app, pid);
    napi_value item = MakeObject(env);
    SetNumber(env, item, "pid", static_cast<double>(pid));
    SetString(env, item, "bundle_id", name);
    SetString(env, item, "name", name);
    SetBool(env, item, "active", static_cast<int>(pid) == active_pid);
    ArrayPush(env, array, item);
    g_object_unref(app);
  }
  return array;
}

napi_value JsApplicationInfo(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeNull(env);
  AtspiAccessible* app = FindAppByPid(static_cast<guint>(pid));
  if (!app) return MakeNull(env);
  std::string name = AppDisplayName(app, static_cast<guint>(pid));
  napi_value item = MakeObject(env);
  SetNumber(env, item, "pid", static_cast<double>(pid));
  SetString(env, item, "bundle_id", name);
  SetString(env, item, "name", name);
  SetBool(env, item, "active", ActiveWindowPid() == pid);
  g_object_unref(app);
  return item;
}

void WalkTree(napi_env env, AtspiAccessible* owned_acc, guint pid, int window_id, int depth,
              unsigned long long generation, int& node_count, int& index, const int max_nodes,
              const int max_depth, napi_value elements, const BoundsTransform& transform) {
  if (!owned_acc) return;
  if (node_count >= max_nodes || depth > max_depth) {
    g_object_unref(owned_acc);
    return;
  }
  if (IsDefunct(owned_acc)) {
    g_object_unref(owned_acc);
    return;
  }
  std::string key = "axl:" + std::to_string(generation) + ":" + std::to_string(index++);
  RegisterRef(key, owned_acc, pid, window_id, transform);
  node_count += 1;
  napi_value element;
  if (BuildElement(env, owned_acc, pid, window_id, key, transform, element)) {
    ArrayPush(env, elements, element);
  }
  int count = ChildCount(owned_acc);
  if (count > 2048) count = 2048;
  for (int i = 0; i < count; ++i) {
    if (node_count >= max_nodes || depth + 1 > max_depth) break;
    AtspiAccessible* child = ChildAt(owned_acc, i);
    if (!child) continue;
    WalkTree(env, child, pid, window_id, depth + 1, generation, node_count, index, max_nodes,
             max_depth, elements, transform);
  }
}

napi_value JsCaptureApp(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int pid = 0;
  if (!ArgInt(env, argv, argc, 0, pid) || pid <= 0) return MakeNull(env);
  int requested_window = 0;
  ArgInt(env, argv, argc, 1, requested_window);
  AtspiAccessible* app = FindAppByPid(static_cast<guint>(pid));
  if (!app) return MakeNull(env);
  std::string app_name = AppDisplayName(app, static_cast<guint>(pid));
  std::vector<WindowInfo> windows = ListXWindows(pid);
  std::vector<FrameInfo> frames;
  int app_children = ChildCount(app);
  if (app_children > 512) app_children = 512;
  for (int i = 0; i < app_children; ++i) {
    AtspiAccessible* child = ChildAt(app, i);
    if (!child) continue;
    FrameInfo frame;
    frame.acc = child;
    frame.title = TitleOf(child);
    GetBounds(child, frame.x, frame.y, frame.width, frame.height);
    StateFacts states = ReadStates(child);
    frame.focused = states.focused || states.active;
    frames.push_back(std::move(frame));
  }
  FrameInfo* chosen = nullptr;
  WindowInfo chosen_window;
  bool has_chosen_window = false;
  bool requested_window_resolved = false;
  bool requested_missing = false;
  if (!frames.empty()) {
    if (requested_window > 0) {
      const WindowInfo* requested_info = nullptr;
      for (const WindowInfo& window : windows) {
        if (window.id == static_cast<unsigned long>(requested_window)) {
          requested_info = &window;
          break;
        }
      }
      if (requested_info) {
        chosen_window = *requested_info;
        has_chosen_window = true;
        requested_window_resolved = true;
        int best_score = 0;
        for (FrameInfo& frame : frames) {
          int score = WindowMatchScore(frame, *requested_info);
          if (score > best_score) {
            best_score = score;
            chosen = &frame;
          }
        }
      } else {
        requested_missing = true;
      }
    }
    if (!chosen && !requested_window_resolved) {
      // Prefer a frame matching the active X11 window; otherwise the largest frame.
      unsigned long active_id = ActiveWindowId();
      if (active_id != 0) {
        for (const WindowInfo& window : windows) {
          if (window.id != active_id) continue;
          WindowInfo matched;
          for (FrameInfo& frame : frames) {
            if (ComputeWindowForFrame({window}, frame, &matched)) {
              chosen = &frame;
              chosen_window = window;
              has_chosen_window = true;
              break;
            }
          }
          if (chosen) break;
        }
      }
      if (!chosen) {
        for (FrameInfo& frame : frames) {
          if (frame.focused) {
            chosen = &frame;
            break;
          }
        }
      }
      if (!chosen) {
        long long best_area = -1;
        for (FrameInfo& frame : frames) {
          long long area = RectArea(frame);
          if (area > best_area) {
            best_area = area;
            chosen = &frame;
          }
        }
      }
      if (chosen && !has_chosen_window) {
        WindowInfo matched;
        if (ComputeWindowForFrame(windows, *chosen, &matched)) {
          chosen_window = matched;
          has_chosen_window = true;
        }
      }
    }
  }
  if (!has_chosen_window && !windows.empty()) {
    for (const WindowInfo& window : windows) {
      if (window.active) {
        chosen_window = window;
        has_chosen_window = true;
        break;
      }
    }
    if (!has_chosen_window) {
      for (const WindowInfo& window : windows) {
        if (window.main) {
          chosen_window = window;
          has_chosen_window = true;
          break;
        }
      }
    }
    if (!has_chosen_window) {
      chosen_window = windows.front();
      has_chosen_window = true;
    }
  }
  int window_id = has_chosen_window ? static_cast<int>(chosen_window.id) : 0;
  std::string window_title = chosen ? chosen->title : "";
  int wx = 0;
  int wy = 0;
  int ww = 0;
  int wh = 0;
  bool window_focused = chosen ? chosen->focused : false;
  BoundsTransform chosen_transform;
  if (chosen) {
    wx = chosen->x;
    wy = chosen->y;
    ww = chosen->width;
    wh = chosen->height;
    if (window_title.empty()) window_title = chosen_window.title;
    if (has_chosen_window) {
      BoundsTransform t = MakeTransformForWindow(chosen->x, chosen->y, chosen->width,
                                                 chosen->height, chosen_window);
      if (t.valid) chosen_transform = t;
      // The X11 client window is the authoritative physical rectangle for
      // cropping screenshots and for pointer coordinate checks.
      wx = chosen_window.x;
      wy = chosen_window.y;
      ww = chosen_window.width;
      wh = chosen_window.height;
      if (window_title.empty()) window_title = chosen_window.title;
    }
  } else if (has_chosen_window) {
    window_title = chosen_window.title;
    wx = chosen_window.x;
    wy = chosen_window.y;
    ww = chosen_window.width;
    wh = chosen_window.height;
    window_focused = chosen_window.active;
  } else {
    ww = 0;
    wh = 0;
  }
  // Retire older refs for this app before publishing a new generation.
  RetireRefsForPid(static_cast<guint>(pid));
  unsigned long long generation = ++g_generation;

  napi_value elements = MakeArray(env);
  int node_count = 0;
  int index = 0;
  const int max_nodes = 3000;
  const int max_depth = 24;
  if (chosen) {
    // Transfer ownership of the chosen frame into the tree walker.
    AtspiAccessible* root_acc = chosen->acc;
    chosen->acc = nullptr;
    WalkTree(env, root_acc, static_cast<guint>(pid), window_id, 0, generation, node_count, index,
             max_nodes, max_depth, elements, chosen_transform);
  } else if (!chosen && !requested_window_resolved && !frames.empty()) {
    for (FrameInfo& frame : frames) {
      if (!frame.acc) continue;
      AtspiAccessible* root_acc = frame.acc;
      frame.acc = nullptr;
      BoundsTransform frame_transform;
      WindowInfo matched;
      if (has_chosen_window && ComputeWindowForFrame({chosen_window}, frame, &matched)) {
        frame_transform =
            MakeTransformForWindow(frame.x, frame.y, frame.width, frame.height, matched);
      }
      WalkTree(env, root_acc, static_cast<guint>(pid), window_id, 0, generation, node_count, index,
               max_nodes, max_depth, elements, frame_transform);
      if (node_count >= max_nodes) break;
    }
  }
  for (FrameInfo& frame : frames) {
    if (frame.acc) {
      g_object_unref(frame.acc);
      frame.acc = nullptr;
    }
  }
  g_object_unref(app);

  napi_value snapshot = MakeObject(env);
  napi_value appObj = MakeObject(env);
  SetNumber(env, appObj, "pid", static_cast<double>(pid));
  SetString(env, appObj, "bundle_id", app_name);
  SetString(env, appObj, "name", app_name);
  SetBool(env, appObj, "active", ActiveWindowPid() == pid);
  SetProp(env, snapshot, "app", appObj);
  napi_value windowObj = MakeObject(env);
  SetString(env, windowObj, "title", window_title);
  napi_value bounds = MakeArray(env);
  ArrayPush(env, bounds, MakeNumber(env, wx));
  ArrayPush(env, bounds, MakeNumber(env, wy));
  ArrayPush(env, bounds, MakeNumber(env, ww));
  ArrayPush(env, bounds, MakeNumber(env, wh));
  SetProp(env, windowObj, "bounds", bounds);
  SetNumber(env, windowObj, "window_id", static_cast<double>(window_id));
  SetBool(env, windowObj, "main", has_chosen_window ? chosen_window.main : true);
  SetBool(env, windowObj, "focused", window_focused || (has_chosen_window && chosen_window.active));
  if (requested_missing) {
    SetBool(env, windowObj, "window_id_fallback", true);
  }
  SetProp(env, snapshot, "window", windowObj);
  SetProp(env, snapshot, "elements", elements);
  return snapshot;
}

napi_value JsReadElement(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  if (!ArgString(env, argv, argc, 0, ref)) return MakeNull(env);
  auto it = g_refs.find(ref);
  if (it == g_refs.end() || !it->second.acc) return MakeNull(env);
  napi_value element;
  if (!BuildElement(env, it->second.acc, it->second.owner_pid, it->second.window_id, ref,
                    TransformFromEntry(it->second), element)) {
    return MakeNull(env);
  }
  return element;
}

napi_value JsElementAtPoint(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  int px = 0;
  int py = 0;
  if (!ArgInt(env, argv, argc, 0, px) || !ArgInt(env, argv, argc, 1, py)) return MakeNull(env);
  int count = DesktopAppCount();
  if (count <= 0) return MakeNull(env);
  int active_pid = ActiveWindowPid();
  AtspiAccessible* best = nullptr;
  int best_depth = -1;
  long long best_area = 0;
  int best_window = 0;
  int best_pid = 0;
  bool best_active = false;
  BoundsTransform best_transform;
  for (int a = 0; a < count; ++a) {
    AtspiAccessible* app = DesktopAppAt(a);
    if (!app) continue;
    guint pid = AccessiblePid(app);
    if (pid == 0) {
      g_object_unref(app);
      continue;
    }
    std::vector<WindowInfo> windows = ListXWindows(static_cast<int>(pid));
    int children = ChildCount(app);
    if (children > 128) children = 128;
    for (int c = 0; c < children; ++c) {
      AtspiAccessible* child = ChildAt(app, c);
      if (!child) continue;
      int x = 0;
      int y = 0;
      int width = 0;
      int height = 0;
      bool has_bounds = GetBounds(child, x, y, width, height);
      (void)has_bounds;
      int window_id = 0;
      BoundsTransform frame_transform;
      {
        FrameInfo frame;
        frame.title = TitleOf(child);
        frame.x = x;
        frame.y = y;
        frame.width = width;
        frame.height = height;
        WindowInfo matched;
        if (!windows.empty() && ComputeWindowForFrame(windows, frame, &matched)) {
          window_id = static_cast<int>(matched.id);
          frame_transform =
              MakeTransformForWindow(frame.x, frame.y, frame.width, frame.height, matched);
        } else if (!windows.empty()) {
          window_id = static_cast<int>(windows.front().id);
        }
      }
      AtspiAccessible* local_best = nullptr;
      int local_depth = -1;
      long long local_area = 0;
      int local_window = window_id;
      bool active_app = static_cast<int>(pid) == active_pid;
      FindAtPoint(child, px, py, 1, pid, window_id, frame_transform, &local_best, &local_depth,
                  &local_area, &local_window, active_app);
      g_object_unref(child);
      if (local_best) {
        bool better = false;
        if (!best) {
          better = true;
        } else if (active_app && !best_active) {
          better = true;
        } else if (active_app == best_active) {
          if (local_depth > best_depth) better = true;
          else if (local_depth == best_depth && local_area < best_area) better = true;
        }
        if (better) {
          if (best) g_object_unref(best);
          best = local_best;
          best_depth = local_depth;
          best_area = local_area;
          best_window = local_window;
          best_pid = static_cast<int>(pid);
          best_active = active_app;
          best_transform = frame_transform;
        } else {
          g_object_unref(local_best);
        }
      }
    }
    g_object_unref(app);
  }
  if (!best) return MakeNull(env);
  std::string key = "axp:" + std::to_string(++g_point_counter);
  RegisterRef(key, best, static_cast<guint>(best_pid), best_window, best_transform);
  napi_value element;
  if (!BuildElement(env, best, static_cast<guint>(best_pid), best_window, key, best_transform,
                    element)) {
    return MakeNull(env);
  }
  return element;
}

napi_value MakeAxOutcome(napi_env env, bool ok, const char* ax_error) {
  napi_value object = MakeObject(env);
  SetBool(env, object, "ok", ok);
  if (ok || !ax_error) {
    SetNull(env, object, "axError");
  } else {
    SetString(env, object, "axError", ax_error);
  }
  return object;
}

napi_value JsPerformAction(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  std::string action;
  if (!ArgString(env, argv, argc, 0, ref)) return MakeAxOutcome(env, false, "invalid_element");
  ArgString(env, argv, argc, 1, action);
  auto it = g_refs.find(ref);
  if (it == g_refs.end() || !it->second.acc) return MakeAxOutcome(env, false, "invalid_element");
  AtspiAction* action_iface = atspi_accessible_get_action_iface(it->second.acc);
  if (!action_iface) return MakeAxOutcome(env, false, "action_unsupported");
  std::vector<std::string> raw = ReadRawActionNames(action_iface);
  int chosen = -1;
  std::string lower_requested = LowerStd(TrimStd(action));
  if (lower_requested == "axpress") {
    for (size_t i = 0; i < raw.size(); ++i) {
      if (IsPressLike(LowerStd(TrimStd(raw[i])))) {
        chosen = static_cast<int>(i);
        break;
      }
    }
  } else if (lower_requested == "axshowmenu") {
    for (size_t i = 0; i < raw.size(); ++i) {
      if (IsMenuLike(LowerStd(TrimStd(raw[i])))) {
        chosen = static_cast<int>(i);
        break;
      }
    }
  } else {
    for (size_t i = 0; i < raw.size(); ++i) {
      if (LowerStd(TrimStd(raw[i])) == lower_requested || CanonicalAction(raw[i]) == action) {
        chosen = static_cast<int>(i);
        break;
      }
    }
  }
  if (chosen < 0) {
    g_object_unref(action_iface);
    return MakeAxOutcome(env, false, "action_unsupported");
  }
  GError* error = nullptr;
  gboolean done = atspi_action_do_action(action_iface, chosen, &error);
  ClearError(error);
  g_object_unref(action_iface);
  if (!done) return MakeAxOutcome(env, false, "cannot_complete");
  return MakeAxOutcome(env, true, nullptr);
}

napi_value JsSetFocused(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  if (!ArgString(env, argv, argc, 0, ref)) return MakeAxOutcome(env, false, "invalid_element");
  auto it = g_refs.find(ref);
  if (it == g_refs.end() || !it->second.acc) return MakeAxOutcome(env, false, "invalid_element");
  AtspiComponent* component = atspi_accessible_get_component_iface(it->second.acc);
  if (!component) return MakeAxOutcome(env, false, "action_unsupported");
  GError* error = nullptr;
  gboolean done = atspi_component_grab_focus(component, &error);
  ClearError(error);
  g_object_unref(component);
  if (!done) return MakeAxOutcome(env, false, "cannot_complete");
  return MakeAxOutcome(env, true, nullptr);
}

napi_value JsSetValue(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  std::string value;
  if (!ArgString(env, argv, argc, 0, ref) || !ArgString(env, argv, argc, 1, value)) {
    return MakeAxOutcome(env, false, "invalid_element");
  }
  auto it = g_refs.find(ref);
  if (it == g_refs.end() || !it->second.acc) return MakeAxOutcome(env, false, "invalid_element");
  AtspiEditableText* editable = atspi_accessible_get_editable_text_iface(it->second.acc);
  if (!editable) return MakeAxOutcome(env, false, "action_unsupported");
  GError* error = nullptr;
  gboolean done = atspi_editable_text_set_text_contents(editable, value.c_str(), &error);
  ClearError(error);
  g_object_unref(editable);
  if (!done) return MakeAxOutcome(env, false, "cannot_complete");
  // Read back through the text interface and require the value to match.
  AtspiText* text = atspi_accessible_get_text_iface(it->second.acc);
  if (!text) return MakeAxOutcome(env, false, "cannot_complete");
  error = nullptr;
  gchar* readback = atspi_text_get_text(text, 0, -1, &error);
  ClearError(error);
  std::string actual = TakeString(readback);
  g_object_unref(text);
  if (actual != value) return MakeAxOutcome(env, false, "cannot_complete");
  return MakeAxOutcome(env, true, nullptr);
}

napi_value JsSelectText(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  int start = 0;
  int length = 0;
  if (!ArgString(env, argv, argc, 0, ref) || !ArgInt(env, argv, argc, 1, start) ||
      !ArgInt(env, argv, argc, 2, length)) {
    return MakeAxOutcome(env, false, "invalid_element");
  }
  if (start < 0 || length < 0) return MakeAxOutcome(env, false, "invalid_element");
  auto it = g_refs.find(ref);
  if (it == g_refs.end() || !it->second.acc) return MakeAxOutcome(env, false, "invalid_element");
  AtspiText* text = atspi_accessible_get_text_iface(it->second.acc);
  if (!text) return MakeAxOutcome(env, false, "action_unsupported");
  auto try_select = [&]() -> bool {
    GError* error = nullptr;
    gboolean done = atspi_text_set_selection(text, 0, start, start + length, &error);
    ClearError(error);
    if (!done) return false;
    error = nullptr;
    AtspiRange* range = atspi_text_get_selection(text, 0, &error);
    ClearError(error);
    bool matched = false;
    if (range) {
      matched = range->start_offset == start && range->end_offset == start + length;
      g_boxed_free(ATSPI_TYPE_RANGE, range);
    }
    return matched;
  };
  bool selected = try_select();
  if (!selected) {
    AtspiComponent* component = atspi_accessible_get_component_iface(it->second.acc);
    if (component) {
      GError* focus_error = nullptr;
      atspi_component_grab_focus(component, &focus_error);
      ClearError(focus_error);
      g_object_unref(component);
      selected = try_select();
    }
  }
  g_object_unref(text);
  if (!selected) return MakeAxOutcome(env, false, "cannot_complete");
  return MakeAxOutcome(env, true, nullptr);
}

napi_value JsGetWindowId(napi_env env, napi_callback_info info) {
  size_t argc = 4;
  napi_value argv[4] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  std::string ref;
  if (!ArgString(env, argv, argc, 0, ref)) return MakeNumber(env, 0);
  auto it = g_refs.find(ref);
  if (it == g_refs.end()) return MakeNumber(env, 0);
  return MakeNumber(env, static_cast<double>(it->second.window_id));
}

napi_value JsScrollElement(napi_env env, napi_callback_info info) {
  size_t argc = 6;
  napi_value argv[6] = {};
  napi_get_cb_info(env, info, &argc, argv, nullptr, nullptr);
  return MakeAxOutcome(env, false, "action_unsupported");
}

napi_value JsIsTrusted(napi_env env, napi_callback_info info) { return MakeBool(env, true); }

napi_value JsPromptTrust(napi_env env, napi_callback_info info) { return MakeBool(env, true); }

}  // namespace

void RegisterAtspi(napi_env env, napi_value exports) {
  auto add = [&](const char* name, napi_callback callback) {
    napi_value fn;
    if (napi_create_function(env, name, NAPI_AUTO_LENGTH, callback, nullptr, &fn) == napi_ok) {
      SetProp(env, exports, name, fn);
    }
  };
  add("probeAccessibility", JsProbeAccessibility);
  add("probeAccessibilityStatus", JsProbeAccessibilityStatus);
  add("isTrusted", JsIsTrusted);
  add("promptTrust", JsPromptTrust);
  add("listApplications", JsListApplications);
  add("applicationInfo", JsApplicationInfo);
  add("captureApp", JsCaptureApp);
  add("readElement", JsReadElement);
  add("elementAtPoint", JsElementAtPoint);
  add("performAction", JsPerformAction);
  add("setFocused", JsSetFocused);
  add("setValue", JsSetValue);
  add("selectText", JsSelectText);
  add("getWindowId", JsGetWindowId);
  add("scrollElement", JsScrollElement);
}

}  // namespace cua
