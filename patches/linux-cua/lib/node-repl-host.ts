/**
 * Runtime patches for the official node-repl-host server bundle.
 *
 * The Linux Computer Use source in node-repl-host 0.7.2 ignores
 * app_ref.window_id and app_ref.bundle_id, and its xclip write path inherits
 * the daemon's stdio so execFileSync blocks forever. linux-cua redirects the
 * CLI to a cached patched copy of server.js so the official plugin cache stays
 * untouched.
 */

export interface NodeReplHostPatch {
  readonly id: string;
  readonly find: string;
  readonly replace: string;
}

export const NODE_REPL_HOST_PATCHES: readonly NodeReplHostPatch[] = [
  {
    id: 'linux-resolve-bundle-id',
    find: `function resolvePid(native, appRef2) {
  if (typeof appRef2.pid === "number" && appRef2.pid > 0)
    return appRef2.pid;
  if (appRef2.name) {`,
    replace: `function resolvePid(native, appRef2) {
  if (typeof appRef2.pid === "number" && appRef2.pid > 0)
    return appRef2.pid;
  if (appRef2.bundle_id) {
    const want = String(appRef2.bundle_id).trim().toLowerCase();
    const matches = native.listApplications().filter((app) => {
      if (!app)
        return false;
      const bid = typeof app.bundle_id === "string" ? app.bundle_id.trim().toLowerCase() : "";
      const nm = typeof app.name === "string" ? app.name.trim().toLowerCase() : "";
      return bid === want || nm === want;
    });
    return matches.length === 1 ? matches[0].pid : null;
  }
  if (appRef2.name) {`,
  },
  {
    id: 'linux-window-id',
    find: `    captureApp: async (appRef2, captureOptions) => {
      const pid = resolvePid(native, appRef2);
      if (pid === null)
        return null;
      const snap = native.captureApp(pid);`,
    replace: `    captureApp: async (appRef2, captureOptions) => {
      const pid = resolvePid(native, appRef2);
      if (pid === null)
        return null;
      const requestedWindowId = typeof appRef2?.window_id === "number" && Number.isSafeInteger(appRef2.window_id) && appRef2.window_id > 0 ? appRef2.window_id : void 0;
      const snap = requestedWindowId !== void 0 ? native.captureApp(pid, requestedWindowId) : native.captureApp(pid);`,
  },
  {
    id: 'linux-window-fallback',
    find: `function adaptSnapshot(snap) {
  return {
    app: adaptApp(snap.app),
    window: {
      title: snap.window.title,
      bounds: snap.window.bounds,
      window_id: snap.window.window_id,
      main: snap.window.main,
      focused: snap.window.focused
    },
    elements: snap.elements.map(adaptElement)
  };
}`,
    replace: `function adaptSnapshot(snap) {
  return {
    app: adaptApp(snap.app),
    window: {
      title: snap.window.title,
      bounds: snap.window.bounds,
      window_id: snap.window.window_id,
      ...snap.window.window_id_fallback === true ? { window_id_fallback: true } : {},
      ...typeof snap.window.presentation_window_id === "number" ? { presentation_window_id: snap.window.presentation_window_id } : {},
      main: snap.window.main,
      focused: snap.window.focused
    },
    elements: snap.elements.map(adaptElement)
  };
}`,
  },
  {
    id: 'linux-clipboard-write-stdio',
    find: `        execFileSync3(cmd.command, cmd.args, { input: text });`,
    replace: `        execFileSync3(cmd.command, cmd.args, { input: text, stdio: ["pipe", "ignore", "ignore"] });`,
  },
  {
    id: 'linux-clipboard-read-timeout',
    find: `        return execFileSync3(cmd.command, cmd.args, {
          encoding: "utf8",
          maxBuffer: CLIPBOARD_MAX_BUFFER2
        });`,
    replace: `        return execFileSync3(cmd.command, cmd.args, {
          encoding: "utf8",
          maxBuffer: CLIPBOARD_MAX_BUFFER2,
          timeout: 3000
        });`,
  },
];

export function patchNodeReplHostSource(source: string): string | null {
  if (typeof source !== 'string' || source.length === 0) return null;
  let patched = source;
  for (const patch of NODE_REPL_HOST_PATCHES) {
    const first = patched.indexOf(patch.find);
    if (first < 0) return null;
    if (patched.indexOf(patch.find, first + patch.find.length) >= 0) return null;
    patched = patched.slice(0, first) + patch.replace + patched.slice(first + patch.find.length);
  }
  return patched;
}
