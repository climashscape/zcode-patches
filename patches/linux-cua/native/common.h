#ifndef ZCODE_CUA_LINUX_COMMON_H
#define ZCODE_CUA_LINUX_COMMON_H

#include <node_api.h>

#include <cmath>
#include <cstdint>
#include <cstring>
#include <string>
#include <vector>

namespace cua {

inline napi_value MakeUndefined(napi_env env) {
  napi_value value;
  napi_get_undefined(env, &value);
  return value;
}

inline napi_value MakeNull(napi_env env) {
  napi_value value;
  napi_get_null(env, &value);
  return value;
}

inline napi_value MakeBool(napi_env env, bool input) {
  napi_value value;
  napi_get_boolean(env, input, &value);
  return value;
}

inline napi_value MakeNumber(napi_env env, double input) {
  napi_value value;
  napi_create_double(env, input, &value);
  return value;
}

inline napi_value MakeString(napi_env env, const std::string& input) {
  napi_value value;
  napi_create_string_utf8(env, input.c_str(), input.size(), &value);
  return value;
}

inline napi_value MakeObject(napi_env env) {
  napi_value value;
  napi_create_object(env, &value);
  return value;
}

inline napi_value MakeArray(napi_env env) {
  napi_value value;
  napi_create_array(env, &value);
  return value;
}

inline void SetProp(napi_env env, napi_value object, const char* key, napi_value value) {
  napi_set_named_property(env, object, key, value);
}

inline void SetString(napi_env env, napi_value object, const char* key, const std::string& value) {
  SetProp(env, object, key, MakeString(env, value));
}

inline void SetBool(napi_env env, napi_value object, const char* key, bool value) {
  SetProp(env, object, key, MakeBool(env, value));
}

inline void SetNumber(napi_env env, napi_value object, const char* key, double value) {
  SetProp(env, object, key, MakeNumber(env, value));
}

inline void SetNull(napi_env env, napi_value object, const char* key) {
  SetProp(env, object, key, MakeNull(env));
}

inline void ArrayPush(napi_env env, napi_value array, napi_value value) {
  uint32_t length = 0;
  napi_get_array_length(env, array, &length);
  napi_set_element(env, array, length, value);
}

inline bool ArgString(napi_env env, napi_value* args, size_t argc, size_t index, std::string& out) {
  if (index >= argc) return false;
  napi_valuetype type;
  napi_typeof(env, args[index], &type);
  if (type != napi_string) return false;
  size_t length = 0;
  napi_get_value_string_utf8(env, args[index], nullptr, 0, &length);
  std::string value(length, '\0');
  size_t written = 0;
  napi_get_value_string_utf8(env, args[index], value.data(), value.size() + 1, &written);
  value.resize(written);
  out.swap(value);
  return true;
}

inline bool ArgDouble(napi_env env, napi_value* args, size_t argc, size_t index, double& out) {
  if (index >= argc) return false;
  napi_valuetype type;
  napi_typeof(env, args[index], &type);
  if (type != napi_number) return false;
  napi_get_value_double(env, args[index], &out);
  return std::isfinite(out);
}

inline bool ArgInt(napi_env env, napi_value* args, size_t argc, size_t index, int& out) {
  double value = 0;
  if (!ArgDouble(env, args, argc, index, value)) return false;
  out = static_cast<int>(value);
  return true;
}

inline bool ArgBool(napi_env env, napi_value* args, size_t argc, size_t index, bool& out) {
  if (index >= argc) return false;
  napi_valuetype type;
  napi_typeof(env, args[index], &type);
  if (type != napi_boolean) return false;
  napi_get_value_bool(env, args[index], &out);
  return true;
}

// Shared X11 helpers implemented in x11_input.cc; atspi_ax.cc uses them for
// active-app flags and window identity.

struct WindowInfo {
  unsigned long id = 0;
  std::string title;
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  int outer_x = 0;
  int outer_y = 0;
  int outer_width = 0;
  int outer_height = 0;
  bool active = false;
  bool main = false;
  bool onscreen = false;
};

int ActiveWindowPid();
unsigned long ActiveWindowId();
bool AppNameForPid(int pid, std::string& name);
std::string SessionType();
std::vector<WindowInfo> ListXWindows(int pid);

void RegisterX11(napi_env env, napi_value exports);
void RegisterAtspi(napi_env env, napi_value exports);

}  // namespace cua

#endif
