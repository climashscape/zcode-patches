#include "common.h"

NAPI_MODULE_INIT() {
  cua::RegisterX11(env, exports);
  cua::RegisterAtspi(env, exports);
  return exports;
}
