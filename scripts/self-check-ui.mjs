#!/usr/bin/env node
/**
 * Runtime self-check for the patch-settings section.
 *
 * The fixture tests never see the real settings page, so a section that is
 * merely inserted can still sit on top of the host content forever. This
 * script launches an isolated ZCode instance under Xvfb, attaches to its
 * renderer through the DevTools protocol, and drives the section the way a
 * user would: open Settings, open the patch section, switch to a host
 * section, and write one setting back to disk.
 *
 * It tests the archive currently installed in /opt/ZCode. Run it after
 * `npm run build` and `zcode-patches install`. It never writes to /opt, never
 * touches the running user's profile, and kills the whole test process group
 * on exit.
 */

import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { onProcessExitCleanup, trackProcessGroup } from './ui-test-process-guard.mjs';

const APP = process.env.ZCODE_BIN ?? '/opt/ZCode/zcode';
const START_TIMEOUT = 45_000;
const STEP_TIMEOUT = 20_000;
const results = [];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function pass(name, detail = '') {
  results.push({ name, ok: true, detail });
  console.log(`ok   ${name}${detail ? `  ${detail}` : ''}`);
}

function fail(name, detail = '') {
  results.push({ name, ok: false, detail });
  console.error(`FAIL ${name}${detail ? `  ${detail}` : ''}`);
  throw new Error(name);
}

function executable(name) {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!dir) continue;
    try {
      accessSync(join(dir, name), constants.X_OK);
      return join(dir, name);
    } catch {
      // Not here.
    }
  }
  return undefined;
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

async function fetchJson(path) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

async function waitFor(name, timeout, check) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(250);
  }
  throw new Error(`${name} timed out${lastError ? `: ${lastError.message}` : ''}`);
}

/** Minimal DevTools client: one page target, one request at a time is enough here. */
class Cdp {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.next = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      if (message.error) pending.reject(new Error(JSON.stringify(message.error)));
      else pending.resolve(message.result);
    });
  }

  async open() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'evaluation failed',
      );
    }
    return result.result.value;
  }

  close() {
    this.ws.close();
  }
}

const STATE = `(() => {
  const page = document.querySelector('[data-testid="settings-page"]');
  const panel = document.querySelector('[data-zp-settings-panel]');
  const native = page?.querySelector('[data-zp-native]') ?? null;
  return {
    hasPage: Boolean(page),
    hasPatchNav: Boolean(document.querySelector('[data-zp-settings-nav]')),
    zp: page?.getAttribute('data-zp-settings') ?? null,
    active: page?.getAttribute('data-active-section') ?? null,
    panel: panel ? getComputedStyle(panel).display : null,
    native: native ? getComputedStyle(native).display : null,
    navs: [...document.querySelectorAll('[data-settings-section-nav]')].map((button) =>
      button.getAttribute('data-settings-section-nav'),
    ),
  };
})()`;

const settingsPath = (root) => join(root, 'data', 'zcode-patches', 'settings.json');

let port;
let dir;
let child;
let cdp;
let output = '';

try {
  if (!existsSync(APP)) {
    console.error(`skip: no client binary at ${APP}; pass ZCODE_BIN to point elsewhere`);
    process.exit(2);
  }
  if (!executable('xvfb-run')) {
    console.error('skip: xvfb-run is not on PATH');
    process.exit(2);
  }

  port = await freePort();
  dir = mkdtempSync(join(tmpdir(), 'zcode-patches-selfcheck-'));
  const profile = join(dir, 'profile');
  mkdirSync(join(dir, 'home'), { recursive: true });
  mkdirSync(join(dir, 'data'), { recursive: true });
  mkdirSync(join(dir, 'cache'), { recursive: true });
  mkdirSync(join(profile, 'session'), { recursive: true });

  child = spawn(
    'xvfb-run',
    [
      '-a',
      APP,
      `--remote-debugging-port=${port}`,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
    ],
    {
      env: {
        ...process.env,
        // A unique application identity keeps Electron's single-instance lock
        // away from the user's running client.
        ZCODE_DESKTOP_APPLICATION_NAME: 'ZCode Self Check',
        ZCODE_DESKTOP_USER_DATA_DIR: profile,
        ZCODE_DESKTOP_SESSION_DATA_DIR: join(profile, 'session'),
        ZCODE_DESKTOP_HOME_DIR: join(dir, 'home'),
        ZCODE_DATA_DIR: join(dir, 'data'),
        XDG_CACHE_HOME: join(dir, 'cache'),
        ZCODE_PATCHES_HOME: join(dir, 'cache', 'zcode-patches'),
      },
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  trackProcessGroup(child);
  onProcessExitCleanup(() => {
    if (!process.env.ZP_SELFCHECK_KEEP) rmSync(dir, { recursive: true, force: true });
  });

  await waitFor('debug port', START_TIMEOUT, async () => {
    try {
      await fetchJson('/json/version');
      return true;
    } catch {
      return false;
    }
  });

  const page = await waitFor('renderer target', START_TIMEOUT, async () => {
    const targets = await fetchJson('/json');
    if (!Array.isArray(targets)) return undefined;
    return targets.find((target) => target.type === 'page' && target.url.includes('out/renderer/index.html'));
  });
  if (!page) fail('renderer target', 'no index.html page target');

  cdp = new Cdp(page.webSocketDebuggerUrl);
  await cdp.open();

  await waitFor('workspace', START_TIMEOUT, async () =>
    cdp.evaluate(`Boolean(document.querySelector('[data-testid="task-settings-button"]'))`),
  );
  await cdp.evaluate(`document.querySelector('[data-testid="task-settings-button"]').click(); true`);

  let state = await waitFor('settings page', STEP_TIMEOUT, async () => {
    const next = await cdp.evaluate(STATE);
    return next.hasPage && next.hasPatchNav ? next : undefined;
  });
  pass('settings page mounts');

  if (state.zp !== null) fail('patch section starts closed', `data-zp-settings=${state.zp}`);
  if (state.panel !== 'none') fail('patch panel starts hidden', `display=${state.panel}`);
  if (state.native === 'none') fail('settings content starts visible', `display=${state.native}`);
  pass('patch section starts closed and hidden');

  await cdp.evaluate(`document.querySelector('[data-zp-settings-nav]').click(); true`);
  state = await waitFor('patch section open', STEP_TIMEOUT, async () => {
    const next = await cdp.evaluate(STATE);
    return next.zp === 'open' ? next : undefined;
  });
  if (state.panel !== 'block') fail('patch panel opens', `display=${state.panel}`);
  if (state.native !== 'none') fail('settings content hides while open', `display=${state.native}`);
  pass('patch section opens and covers the host content');

  const beforeActive = state.active;
  const target = await cdp.evaluate(`(() => {
    const page = document.querySelector('[data-testid="settings-page"]');
    const active = page?.getAttribute('data-active-section');
    const button = [...document.querySelectorAll('[data-settings-section-nav]')].find(
      (candidate) => candidate.getAttribute('data-settings-section-nav') !== active,
    );
    if (!button) return null;
    const id = button.getAttribute('data-settings-section-nav');
    button.click();
    return id;
  })()`);
  if (!target) fail('host navigation', 'no host section button found');
  await sleep(800);
  state = await cdp.evaluate(STATE);
  if (state.active === beforeActive) {
    fail('host section changes', `stayed on ${state.active}`);
  }
  if (state.zp !== null) fail('patch section closes on host navigation', `data-zp-settings=${state.zp}`);
  if (state.panel !== 'none') fail('patch panel hides on host navigation', `display=${state.panel}`);
  if (state.native === 'none') fail('settings content returns', `display=${state.native}`);
  pass('host navigation closes the section', `${beforeActive} -> ${state.active}`);

  await cdp.evaluate(`document.querySelector('[data-zp-settings-nav]').click(); true`);
  await waitFor('patch section reopened', STEP_TIMEOUT, async () => {
    const next = await cdp.evaluate(STATE);
    return next.zp === 'open' ? next : undefined;
  });

  const before = await cdp.evaluate(
    `document.querySelector('[data-zp-unit="db-watch"] .zp-action [role="switch"]')?.getAttribute('aria-checked') ?? null`,
  );
  if (before === null) fail('settings switch', 'db-watch switch is not on screen');
  await cdp.evaluate(
    `document.querySelector('[data-zp-unit="db-watch"] .zp-action [role="switch"]').click(); true`,
  );
  const expected = before !== 'true';
  await waitFor('settings write', 5000, () => {
    const path = settingsPath(dir);
    if (!existsSync(path)) return false;
    try {
      const parsed = JSON.parse(readFileSync(path, 'utf8'));
      return parsed?.units?.['db-watch'] === expected;
    } catch {
      return false;
    }
  });
  pass('settings write reaches disk', `${settingsPath(dir)} (db-watch=${expected})`);

  const back = await cdp.evaluate(`(() => {
    const button = [...document.querySelectorAll('button')].find((candidate) =>
      (candidate.textContent || '').includes('返回工作区'),
    );
    if (!button) return false;
    button.click();
    return true;
  })()`);
  if (!back) fail('back to workspace', 'no 返回工作区 button');

  const sidebar = await waitFor('sidebar quick actions', STEP_TIMEOUT, async () =>
    cdp.evaluate(`(() => {
      const button = document.querySelector('[data-testid="task-new-button"]');
      if (!button) return null;
      const style = getComputedStyle(button);
      return {
        position: style.position,
        fontSize: style.fontSize,
        guarded: Boolean(
          document.querySelector(
            'html:not([data-zp-off~="sidebar-appearance"]).platform-linux-desktop [data-testid="task-new-button"]',
          ),
        ),
      };
    })()`),
  );
  if (!sidebar.guarded) fail('sidebar appearance selector matches', 'guard or platform class did not match');
  if (sidebar.position !== 'fixed')
    fail('sidebar quick actions leave the list', `position=${sidebar.position}`);
  if (sidebar.fontSize !== '0px')
    fail('sidebar quick actions show icons only', `font-size=${sidebar.fontSize}`);
  pass('sidebar appearance applies', `${sidebar.position}, ${sidebar.fontSize}`);

  console.log(`\n${results.filter((entry) => entry.ok).length}/${results.length} checks passed`);
} catch (error) {
  console.error(`\nself-check failed: ${error instanceof Error ? error.message : String(error)}`);
  if (dir) {
    const path = settingsPath(dir);
    console.error(`settings file ${path}: ${existsSync(path) ? readFileSync(path, 'utf8') : 'missing'}`);
    try {
      const ui = await cdp?.evaluate(`(() => {
        const button = document.querySelector('[data-zp-unit="db-watch"] .zp-action [role="switch"]');
        const feedback = document.querySelector('[data-zp-unit="db-watch"] .zp-feedback');
        return {
          aria: button?.getAttribute('aria-checked') ?? null,
          feedback: feedback?.textContent ?? null,
          zp: document.querySelector('[data-testid="settings-page"]')?.getAttribute('data-zp-settings') ?? null,
        };
      })()`);
      console.error(`ui state: ${JSON.stringify(ui)}`);
    } catch {
      // The page is already gone.
    }
  }
  if (output.trim()) {
    console.error('\nlast client output:');
    console.error(output.trim().split('\n').slice(-15).join('\n'));
  }
  process.exitCode = 1;
} finally {
  cdp?.close();
  if (child?.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      // Already gone.
    }
    await sleep(1500);
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      // Already gone.
    }
  }
  if (dir && !process.env.ZP_SELFCHECK_KEEP) rmSync(dir, { recursive: true, force: true });
  else if (dir) console.error(`kept ${dir}`);
}
