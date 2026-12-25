/**
 * Firefox local profile discovery and read-only data extraction.
 *
 * This module is a pure library: no Node APIs are imported. Filesystem access
 * for profiles.ini is injected, and the SQLite/NSS readers run as Python
 * scripts through an injected runner so payloads and the main process can
 * share the exact same implementation.
 */

import type {
  FirefoxHistoryRecord,
  FirefoxPasswordRecord,
  ImportedFirefoxBookmark,
} from './firefox-import.js';

export interface FirefoxProfileFs {
  existsSync(p: string): boolean;
  readFileSync(p: string, encoding: 'utf8'): string;
  readdirSync?(p: string): string[];
}

export interface FirefoxProfilePath {
  join(...parts: string[]): string;
}

export interface FindFirefoxProfilesOptions {
  home: string;
  env?: Record<string, string | undefined>;
  fs: FirefoxProfileFs;
  path: FirefoxProfilePath;
}

export interface FirefoxProfile {
  id: string;
  name: string;
  path: string;
  isDefault: boolean;
  root: string;
}

export interface FirefoxRunnerResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

export type FirefoxRunner = (script: string, args: string[]) => FirefoxRunnerResult;

export interface FirefoxReadOptions {
  limit?: number;
}

export type FirefoxReadFailure = { ok: false; error: string };
export type FirefoxHistoryReadResult = { ok: true; records: FirefoxHistoryRecord[] } | FirefoxReadFailure;
export type FirefoxBookmarkRecord = ImportedFirefoxBookmark;
export type FirefoxBookmarksReadResult = { ok: true; records: FirefoxBookmarkRecord[] } | FirefoxReadFailure;

export interface FirefoxLoginRecord extends FirefoxPasswordRecord {
  formSubmitURL?: string | null;
  httpRealm?: string | null;
}

export type FirefoxLoginsReadResult = { ok: true; records: FirefoxLoginRecord[] } | FirefoxReadFailure;

export const FIREFOX_HISTORY_SCRIPT = String.raw`
import json
import os
import shutil
import sqlite3
import sys
import tempfile


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def snapshot_places(profile_dir, work_dir):
    source = os.path.join(profile_dir, "places.sqlite")
    if not os.path.isfile(source):
        return None, "missing-places-db"
    target = os.path.join(work_dir, "places.sqlite")
    try:
        shutil.copyfile(source, target)
        for suffix in ("-wal", "-shm"):
            extra = source + suffix
            if os.path.isfile(extra):
                shutil.copyfile(extra, target + suffix)
    except OSError:
        return None, "places-copy-failed"
    return target, None


def main():
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        emit({"ok": False, "error": "missing-profile-dir"})
        return
    profile_dir = sys.argv[1]
    records = []
    error = None
    try:
        with tempfile.TemporaryDirectory(prefix="zcode-firefox-history-") as work_dir:
            db_path, snapshot_error = snapshot_places(profile_dir, work_dir)
            if snapshot_error is not None:
                error = snapshot_error
            else:
                connection = None
                try:
                    connection = sqlite3.connect(db_path)
                    cursor = connection.execute(
                        "SELECT p.url, p.title, p.visit_count, p.last_visit_date "
                        "FROM moz_places p "
                        "WHERE p.url LIKE 'http%' OR p.url LIKE 'file%' "
                        "ORDER BY p.last_visit_date DESC"
                    )
                    for url, title, visit_count, last_visit_date in cursor:
                        if not isinstance(url, str):
                            continue
                        if not (
                            url.startswith("http://")
                            or url.startswith("https://")
                            or url.startswith("file:")
                        ):
                            continue
                        count = visit_count if isinstance(visit_count, int) and visit_count >= 1 else 1
                        if isinstance(last_visit_date, int) and last_visit_date >= 0:
                            last_ms = last_visit_date // 1000
                        else:
                            last_ms = 0
                        records.append(
                            {
                                "url": url,
                                "title": title if isinstance(title, str) else "",
                                "visitCount": count,
                                "lastVisitAt": last_ms,
                            }
                        )
                finally:
                    if connection is not None:
                        connection.close()
    except sqlite3.Error as exc:
        error = "sqlite-error: " + str(exc)
    except Exception as exc:
        error = "history-read-failed: " + type(exc).__name__
    if error is not None:
        emit({"ok": False, "error": error})
    else:
        emit({"ok": True, "records": records})


main()
`;

export const FIREFOX_BOOKMARKS_SCRIPT = String.raw`
import json
import os
import shutil
import sqlite3
import sys
import tempfile


ROOT_FOLDER_NAMES = {
    2: "Bookmarks Menu",
    3: "Bookmarks Toolbar",
    4: "Tags",
    5: "Other Bookmarks",
    6: "Mobile Bookmarks",
}


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def snapshot_places(profile_dir, work_dir):
    source = os.path.join(profile_dir, "places.sqlite")
    if not os.path.isfile(source):
        return None, "missing-places-db"
    target = os.path.join(work_dir, "places.sqlite")
    try:
        shutil.copyfile(source, target)
        for suffix in ("-wal", "-shm"):
            extra = source + suffix
            if os.path.isfile(extra):
                shutil.copyfile(extra, target + suffix)
    except OSError:
        return None, "places-copy-failed"
    return target, None


def to_millis(value):
    if isinstance(value, int) and value >= 0:
        return value // 1000
    return 0


def build_folder_path(parent_id, nodes):
    path = []
    seen = set()
    current = parent_id
    while isinstance(current, int) and current > 0 and current not in seen:
        seen.add(current)
        node = nodes.get(current)
        if node is None:
            break
        node_parent = node["parent"]
        if isinstance(node_parent, int) and node_parent > 0:
            title = node["title"]
            if not title:
                title = ROOT_FOLDER_NAMES.get(current, "")
            if title:
                path.append(title)
        current = node_parent
    path.reverse()
    return path


def main():
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        emit({"ok": False, "error": "missing-profile-dir"})
        return
    profile_dir = sys.argv[1]
    records = []
    error = None
    try:
        with tempfile.TemporaryDirectory(prefix="zcode-firefox-bookmarks-") as work_dir:
            db_path, snapshot_error = snapshot_places(profile_dir, work_dir)
            if snapshot_error is not None:
                error = snapshot_error
            else:
                connection = None
                try:
                    connection = sqlite3.connect(db_path)
                    cursor = connection.execute(
                        "SELECT b.id, b.type, b.title, p.title, p.url, b.parent, "
                        "b.dateAdded, b.lastModified "
                        "FROM moz_bookmarks b "
                        "LEFT JOIN moz_places p ON p.id = b.fk "
                        "ORDER BY b.id"
                    )
                    rows = cursor.fetchall()
                    nodes = {}
                    for row_id, row_type, row_title, place_title, row_url, parent, added, modified in rows:
                        nodes[row_id] = {
                            "id": row_id,
                            "type": row_type,
                            "title": row_title if isinstance(row_title, str) else "",
                            "placeTitle": place_title if isinstance(place_title, str) else "",
                            "url": row_url,
                            "parent": parent,
                            "addedAt": added,
                            "updatedAt": modified,
                        }
                    for node in nodes.values():
                        if node["type"] != 1:
                            continue
                        url = node["url"]
                        if not isinstance(url, str) or not url.strip():
                            continue
                        title = node["title"] or node["placeTitle"]
                        records.append(
                            {
                                "title": title,
                                "url": url.strip(),
                                "folderPath": build_folder_path(node["parent"], nodes),
                                "addedAt": to_millis(node["addedAt"]),
                                "updatedAt": to_millis(node["updatedAt"]),
                            }
                        )
                finally:
                    if connection is not None:
                        connection.close()
    except sqlite3.Error as exc:
        error = "sqlite-error: " + str(exc)
    except Exception as exc:
        error = "bookmarks-read-failed: " + type(exc).__name__
    if error is not None:
        emit({"ok": False, "error": error})
    else:
        emit({"ok": True, "records": records})


main()
`;

export const FIREFOX_LOGINS_SCRIPT = String.raw`
import base64
import ctypes
import ctypes.util
import json
import os
import shutil
import sys
import tempfile


class SECItem(ctypes.Structure):
    _fields_ = [
        ("type", ctypes.c_int),
        ("data", ctypes.POINTER(ctypes.c_ubyte)),
        ("len", ctypes.c_uint),
    ]


def emit(payload):
    sys.stdout.write(json.dumps(payload, ensure_ascii=False))
    sys.stdout.flush()


def fail(code):
    emit({"ok": False, "error": code})


def load_nss():
    candidates = []
    try:
        found = ctypes.util.find_library("nss3")
        if found:
            candidates.append(found)
    except Exception:
        pass
    for name in ("libnss3.so", "libnss3.dylib", "nss3.dll"):
        if name not in candidates:
            candidates.append(name)
    for name in candidates:
        try:
            return ctypes.CDLL(name)
        except OSError:
            continue
    return None


def configure_nss(lib):
    lib.NSS_Init.argtypes = [ctypes.c_char_p]
    lib.NSS_Init.restype = ctypes.c_int
    lib.NSS_Shutdown.argtypes = []
    lib.NSS_Shutdown.restype = ctypes.c_int
    lib.PK11_GetInternalKeySlot.argtypes = []
    lib.PK11_GetInternalKeySlot.restype = ctypes.c_void_p
    lib.PK11_CheckUserPassword.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
    lib.PK11_CheckUserPassword.restype = ctypes.c_int
    lib.PK11_FreeSlot.argtypes = [ctypes.c_void_p]
    lib.PK11_FreeSlot.restype = None
    lib.PK11SDR_Decrypt.argtypes = [
        ctypes.POINTER(SECItem),
        ctypes.POINTER(SECItem),
        ctypes.c_void_p,
    ]
    lib.PK11SDR_Decrypt.restype = ctypes.c_int
    free_item = getattr(lib, "SECITEM_FreeItem", None)
    if free_item is not None:
        free_item.argtypes = [ctypes.POINTER(SECItem), ctypes.c_int]
        free_item.restype = ctypes.c_int


def decrypt_value(lib, raw):
    if not raw:
        return ""
    if not isinstance(raw, str):
        return None
    try:
        encrypted = base64.b64decode(raw)
    except Exception:
        return None
    if not encrypted:
        return ""
    buffer = (ctypes.c_ubyte * len(encrypted)).from_buffer_copy(encrypted)
    source = SECItem()
    source.type = 0
    source.data = ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte))
    source.len = len(encrypted)
    target = SECItem()
    target.type = 0
    target.data = ctypes.POINTER(ctypes.c_ubyte)()
    target.len = 0
    status = lib.PK11SDR_Decrypt(ctypes.byref(source), ctypes.byref(target), None)
    plain = None
    if status == 0:
        try:
            if target.len == 0:
                plain = ""
            else:
                plain = ctypes.string_at(target.data, target.len).decode("utf-8", "replace")
        except Exception:
            plain = None
    free_item = getattr(lib, "SECITEM_FreeItem", None)
    if free_item is not None and target.data:
        try:
            free_item(ctypes.byref(target), 1)
        except Exception:
            pass
    return plain


def main():
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        fail("missing-profile-dir")
        return
    profile_dir = sys.argv[1]
    key_db = os.path.join(profile_dir, "key4.db")
    logins_path = os.path.join(profile_dir, "logins.json")
    if not os.path.isfile(key_db):
        fail("missing-key4-db")
        return
    if not os.path.isfile(logins_path):
        fail("missing-logins-json")
        return
    lib = None
    initialized = False
    slot = None
    work_dir = None
    payload = None
    records = []
    error = None
    try:
        work_dir = tempfile.mkdtemp(prefix="zcode-firefox-logins-")
        shutil.copyfile(key_db, os.path.join(work_dir, "key4.db"))
        shutil.copyfile(logins_path, os.path.join(work_dir, "logins.json"))
        cert_db = os.path.join(profile_dir, "cert9.db")
        if os.path.isfile(cert_db):
            shutil.copyfile(cert_db, os.path.join(work_dir, "cert9.db"))
        try:
            with open(os.path.join(work_dir, "logins.json"), "r", encoding="utf-8") as handle:
                payload = json.load(handle)
        except Exception:
            error = "invalid-logins-json"
        if error is None:
            if not isinstance(payload, dict) or not isinstance(payload.get("logins"), list):
                error = "invalid-logins-json"
        if error is None:
            lib = load_nss()
            if lib is None:
                error = "nss-library-unavailable"
        if error is None:
            try:
                configure_nss(lib)
            except AttributeError:
                error = "nss-symbol-missing"
        if error is None:
            if lib.NSS_Init(work_dir.encode("utf-8")) != 0:
                error = "nss-init-failed"
            else:
                initialized = True
        if error is None:
            slot = lib.PK11_GetInternalKeySlot()
            if not slot:
                error = "nss-slot-unavailable"
        if error is None:
            if lib.PK11_CheckUserPassword(slot, b"") != 0:
                error = "master-password-required"
        if error is None:
            for entry in payload.get("logins", []):
                if not isinstance(entry, dict):
                    continue
                hostname = entry.get("hostname")
                if not isinstance(hostname, str) or not hostname.strip():
                    continue
                encrypted = entry.get("encrypted")
                if not isinstance(encrypted, dict):
                    continue
                username = decrypt_value(lib, encrypted.get("username"))
                if username is None:
                    continue
                password = decrypt_value(lib, encrypted.get("password"))
                if password is None:
                    continue
                form_submit_url = entry.get("formSubmitURL")
                http_realm = entry.get("httpRealm")
                records.append(
                    {
                        "origin": hostname,
                        "username": username,
                        "password": password,
                        "formSubmitURL": form_submit_url if isinstance(form_submit_url, str) else None,
                        "httpRealm": http_realm if isinstance(http_realm, str) else None,
                    }
                )
    except Exception as exc:
        error = "logins-read-failed: " + type(exc).__name__
    finally:
        if slot and lib is not None:
            try:
                lib.PK11_FreeSlot(slot)
            except Exception:
                pass
        if initialized and lib is not None:
            try:
                lib.NSS_Shutdown()
            except Exception:
                pass
        if work_dir is not None:
            shutil.rmtree(work_dir, ignore_errors=True)
    if error is not None:
        emit({"ok": False, "error": error})
    else:
        emit({"ok": True, "records": records})


main()
`;

interface FirefoxIniSection {
  name: string;
  values: Record<string, string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizePath(value: string): string {
  let end = value.length;
  while (end > 1 && value.charCodeAt(end - 1) === 0x2f) end -= 1;
  return value.slice(0, end);
}

function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value);
}

function hasParentSegment(value: string): boolean {
  return value.split(/[\\/]+/).some((segment) => segment === '..');
}

function isSafeAbsolutePath(value: string): boolean {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value === value.trim() &&
    !value.includes('\0') &&
    isAbsolutePath(value) &&
    !hasParentSegment(value)
  );
}

function basename(value: string): string {
  const normalized = normalizePath(value);
  const index = normalized.lastIndexOf('/');
  const base = index >= 0 ? normalized.slice(index + 1) : normalized;
  return base || normalized;
}

function dirname(value: string): string {
  const normalized = normalizePath(value);
  const index = normalized.lastIndexOf('/');
  if (index < 0) return '.';
  if (index === 0) return '/';
  return normalized.slice(0, index);
}

function parseIni(text: string): FirefoxIniSection[] {
  const sections: FirefoxIniSection[] = [];
  let current: FirefoxIniSection | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    if (line.startsWith('[')) {
      const close = line.indexOf(']');
      if (close <= 1) {
        current = null;
        continue;
      }
      const name = line.slice(1, close).trim();
      if (!name) {
        current = null;
        continue;
      }
      current = { name, values: {} };
      sections.push(current);
      continue;
    }
    if (!current) continue;
    const equals = line.indexOf('=');
    if (equals <= 0) continue;
    const key = line.slice(0, equals).trim().toLowerCase();
    if (!key) continue;
    current.values[key] = line.slice(equals + 1).trim();
  }
  return sections;
}

function isProfileSection(name: string): boolean {
  return /^profile\d*$/i.test(name);
}

function isInstallSection(name: string): boolean {
  return /^install/i.test(name);
}

function resolveInstallDefault(root: string, value: string, path: FirefoxProfilePath): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.includes('\0') || hasParentSegment(trimmed)) return null;
  if (isAbsolutePath(trimmed)) return normalizePath(trimmed);
  return normalizePath(path.join(root, trimmed));
}

function collectRootProfiles(root: string, fs: FirefoxProfileFs, path: FirefoxProfilePath): FirefoxProfile[] {
  const iniPath = path.join(root, 'profiles.ini');
  if (!fs.existsSync(iniPath)) return [];
  let text: string;
  try {
    text = fs.readFileSync(iniPath, 'utf8');
  } catch {
    return [];
  }
  const sections = parseIni(text);
  const entries: Array<{ profile: FirefoxProfile; legacyDefault: boolean }> = [];
  const seenPaths = new Set<string>();
  for (const section of sections) {
    if (!isProfileSection(section.name)) continue;
    const rawPath = section.values.path ?? '';
    if (!rawPath) continue;
    const relative = (section.values.isrelative ?? '').trim() === '1';
    let resolved: string;
    if (relative) {
      if (
        rawPath.includes('\0') ||
        isAbsolutePath(rawPath) ||
        hasParentSegment(rawPath) ||
        rawPath.trim() !== rawPath
      ) {
        continue;
      }
      const joined = normalizePath(path.join(root, rawPath));
      if (!joined) continue;
      resolved = joined;
    } else {
      if (!isSafeAbsolutePath(rawPath)) continue;
      resolved = normalizePath(rawPath);
    }
    if (seenPaths.has(resolved)) continue;
    seenPaths.add(resolved);
    const fallbackName = basename(resolved);
    const name = (section.values.name ?? '').trim() || fallbackName;
    entries.push({
      profile: {
        id: section.name,
        name,
        path: resolved,
        isDefault: false,
        root,
      },
      legacyDefault: (section.values.default ?? '').trim() === '1',
    });
  }
  if (entries.length === 0) return [];

  let selectedIndex = -1;
  for (const section of sections) {
    if (!isInstallSection(section.name)) continue;
    const defaultValue = section.values.default ?? '';
    if (!defaultValue.trim()) continue;
    const resolvedDefault = resolveInstallDefault(root, defaultValue, path);
    if (!resolvedDefault) continue;
    const matchIndex = entries.findIndex((entry) => entry.profile.path === resolvedDefault);
    if (matchIndex >= 0) {
      selectedIndex = matchIndex;
      break;
    }
  }
  if (selectedIndex < 0) {
    const legacyIndexes: number[] = [];
    entries.forEach((entry, index) => {
      if (entry.legacyDefault) legacyIndexes.push(index);
    });
    if (legacyIndexes.length === 1) selectedIndex = legacyIndexes[0]!;
    else selectedIndex = 0;
  }
  entries[selectedIndex]!.profile.isDefault = true;
  return entries
    .map((entry) => entry.profile)
    .sort((left, right) => Number(right.isDefault) - Number(left.isDefault));
}

export function findFirefoxProfiles(options: FindFirefoxProfilesOptions): FirefoxProfile[] {
  if (!options || typeof options !== 'object') {
    throw new Error('findFirefoxProfiles options must be an object');
  }
  const { home, fs, path } = options;
  if (typeof home !== 'string' || !home.trim()) {
    throw new Error('findFirefoxProfiles requires a non-empty home directory');
  }
  if (!fs || typeof fs.existsSync !== 'function' || typeof fs.readFileSync !== 'function') {
    throw new Error('findFirefoxProfiles requires fs.existsSync and fs.readFileSync');
  }
  if (!path || typeof path.join !== 'function') {
    throw new Error('findFirefoxProfiles requires path.join');
  }
  const normalizedHome = normalizePath(home.trim());
  const env = options.env ?? {};
  const roots: string[] = [];
  const seenRoots = new Set<string>();
  const addRoot = (candidate: string): void => {
    const normalized = normalizePath(candidate);
    if (!normalized || seenRoots.has(normalized)) return;
    seenRoots.add(normalized);
    roots.push(normalized);
  };
  addRoot(path.join(normalizedHome, '.mozilla', 'firefox'));
  addRoot(path.join(normalizedHome, 'snap', 'firefox', 'common', '.mozilla', 'firefox'));
  addRoot(path.join(normalizedHome, '.var', 'app', 'org.mozilla.firefox', '.mozilla', 'firefox'));

  const profiles: FirefoxProfile[] = [];
  const seenProfilePaths = new Set<string>();
  const pushProfile = (profile: FirefoxProfile): void => {
    const normalized = normalizePath(profile.path);
    if (!normalized) return;
    if (seenProfilePaths.has(normalized)) {
      const existing = profiles.find((item) => item.path === normalized);
      if (existing && profile.isDefault) existing.isDefault = true;
      return;
    }
    seenProfilePaths.add(normalized);
    profiles.push({ ...profile, path: normalized });
  };
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const profile of collectRootProfiles(root, fs, path)) pushProfile(profile);
  }

  const mozProfileDir = typeof env.MOZ_PROFILE_DIR === 'string' ? env.MOZ_PROFILE_DIR.trim() : '';
  if (mozProfileDir && isSafeAbsolutePath(mozProfileDir)) {
    const normalizedDir = normalizePath(mozProfileDir);
    const iniPath = path.join(normalizedDir, 'profiles.ini');
    if (fs.existsSync(iniPath)) {
      if (!seenRoots.has(normalizedDir)) {
        seenRoots.add(normalizedDir);
        for (const profile of collectRootProfiles(normalizedDir, fs, path)) pushProfile(profile);
      }
    } else if (fs.existsSync(normalizedDir)) {
      const base = basename(normalizedDir);
      pushProfile({
        id: base,
        name: base,
        path: normalizedDir,
        isDefault: true,
        root: dirname(normalizedDir),
      });
    }
  }
  return profiles.sort((left, right) => Number(right.isDefault) - Number(left.isDefault));
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function firstStderrLine(stderr: string): string {
  const line = stderr.split(/\r?\n/)[0] ?? '';
  const trimmed = line.trim();
  return trimmed.length > 300 ? `${trimmed.slice(0, 300)}...` : trimmed;
}

function applyLimit<T>(records: T[], options?: FirefoxReadOptions): T[] {
  const limit = options?.limit;
  if (limit === undefined) return records;
  if (typeof limit !== 'number' || !Number.isFinite(limit) || limit < 0) return [];
  return records.slice(0, Math.floor(limit));
}

function runPythonScript(
  label: string,
  script: string,
  profileDir: string,
  runner: FirefoxRunner,
): { ok: true; payload: Record<string, unknown> } | FirefoxReadFailure {
  if (typeof profileDir !== 'string' || !profileDir.trim()) {
    return { ok: false, error: `${label}: profile directory must be a non-empty string` };
  }
  if (typeof runner !== 'function') {
    return { ok: false, error: `${label}: runner must be a function` };
  }
  let result: unknown;
  try {
    result = runner(script, [profileDir]);
  } catch (error) {
    return { ok: false, error: `${label}: runner failed: ${errorText(error)}` };
  }
  if (!isRecord(result)) {
    return { ok: false, error: `${label}: runner returned an invalid result` };
  }
  const status = result.status;
  const stdout = typeof result.stdout === 'string' ? result.stdout : '';
  const stderr = typeof result.stderr === 'string' ? result.stderr : '';
  if (typeof status !== 'number' || status !== 0) {
    const statusLabel = typeof status === 'number' ? `status ${status}` : 'no exit status';
    const detail = firstStderrLine(stderr);
    return {
      ok: false,
      error: detail
        ? `${label}: runner exited with ${statusLabel}: ${detail}`
        : `${label}: runner exited with ${statusLabel}`,
    };
  }
  const trimmed = stdout.trim();
  if (!trimmed) return { ok: false, error: `${label}: runner produced no output` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, error: `${label}: runner produced invalid JSON` };
  }
  if (!isRecord(parsed)) {
    return { ok: false, error: `${label}: runner produced an invalid JSON payload` };
  }
  if (parsed.ok === false) {
    const message = typeof parsed.error === 'string' ? parsed.error.trim() : '';
    return { ok: false, error: message || `${label}: reported an unspecified error` };
  }
  if (parsed.ok !== true) {
    return { ok: false, error: `${label}: runner produced an invalid response` };
  }
  return { ok: true, payload: parsed };
}

export function readFirefoxHistory(
  profileDir: string,
  runner: FirefoxRunner,
  options?: FirefoxReadOptions,
): FirefoxHistoryReadResult {
  const response = runPythonScript('firefox-history', FIREFOX_HISTORY_SCRIPT, profileDir, runner);
  if (!response.ok) return response;
  const rawRecords = response.payload.records;
  if (!Array.isArray(rawRecords)) {
    return { ok: false, error: 'firefox-history: records must be an array' };
  }
  const records: FirefoxHistoryRecord[] = [];
  for (const entry of rawRecords) {
    if (!isRecord(entry)) continue;
    if (typeof entry.url !== 'string' || !entry.url.trim()) continue;
    const title = typeof entry.title === 'string' ? entry.title : '';
    const visitCount =
      typeof entry.visitCount === 'number' && Number.isFinite(entry.visitCount) && entry.visitCount >= 1
        ? Math.floor(entry.visitCount)
        : 1;
    const lastVisitAt =
      typeof entry.lastVisitAt === 'number' && Number.isFinite(entry.lastVisitAt) && entry.lastVisitAt >= 0
        ? Math.trunc(entry.lastVisitAt)
        : 0;
    records.push({ url: entry.url.trim(), title, visitCount, lastVisitAt });
  }
  return { ok: true, records: applyLimit(records, options) };
}

export function readFirefoxBookmarks(profileDir: string, runner: FirefoxRunner): FirefoxBookmarksReadResult {
  const response = runPythonScript('firefox-bookmarks', FIREFOX_BOOKMARKS_SCRIPT, profileDir, runner);
  if (!response.ok) return response;
  const rawRecords = response.payload.records;
  if (!Array.isArray(rawRecords)) {
    return { ok: false, error: 'firefox-bookmarks: records must be an array' };
  }
  const records: FirefoxBookmarkRecord[] = [];
  for (const entry of rawRecords) {
    if (!isRecord(entry)) continue;
    if (typeof entry.url !== 'string' || !entry.url.trim()) continue;
    const title = typeof entry.title === 'string' ? entry.title : '';
    const folderPath = Array.isArray(entry.folderPath)
      ? entry.folderPath.filter((part): part is string => typeof part === 'string')
      : [];
    const addedAt =
      typeof entry.addedAt === 'number' && Number.isFinite(entry.addedAt) && entry.addedAt >= 0
        ? Math.trunc(entry.addedAt)
        : 0;
    const updatedAt =
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) && entry.updatedAt >= 0
        ? Math.trunc(entry.updatedAt)
        : 0;
    records.push({ title, url: entry.url.trim(), folderPath, addedAt, updatedAt });
  }
  return { ok: true, records };
}

export function readFirefoxLogins(
  profileDir: string,
  runner: FirefoxRunner,
  options?: FirefoxReadOptions,
): FirefoxLoginsReadResult {
  const response = runPythonScript('firefox-logins', FIREFOX_LOGINS_SCRIPT, profileDir, runner);
  if (!response.ok) return response;
  const rawRecords = response.payload.records;
  if (!Array.isArray(rawRecords)) {
    return { ok: false, error: 'firefox-logins: records must be an array' };
  }
  const records: FirefoxLoginRecord[] = [];
  for (const entry of rawRecords) {
    if (!isRecord(entry)) continue;
    if (typeof entry.origin !== 'string' || !entry.origin.trim()) continue;
    if (typeof entry.username !== 'string' || typeof entry.password !== 'string') continue;
    const record: FirefoxLoginRecord = {
      origin: entry.origin,
      username: entry.username,
      password: entry.password,
    };
    if (typeof entry.formSubmitURL === 'string' || entry.formSubmitURL === null) {
      record.formSubmitURL = entry.formSubmitURL;
    }
    if (typeof entry.httpRealm === 'string' || entry.httpRealm === null) {
      record.httpRealm = entry.httpRealm;
    }
    records.push(record);
  }
  return { ok: true, records: applyLimit(records, options) };
}
