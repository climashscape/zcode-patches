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
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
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
  mkdirSync(profile, { recursive: true });
  // The renderer gates the workspace behind the client's login and onboarding
  // state. Copy only the small bootstrap files so the isolated data root can
  // mount the workspace without sharing the user's databases.
  const realDataBase = process.env.ZCODE_DATA_BASE_DIR?.trim() || process.env.HOME?.trim() || homedir();
  const realV2 = join(realDataBase, '.zcode', 'v2');
  const isolatedV2 = join(dir, 'home', '.zcode', 'v2');
  mkdirSync(isolatedV2, { recursive: true });
  for (const file of ['credentials.json', 'setting.json', 'provider_config.json', 'onboarding-record.json']) {
    const source = join(realV2, file);
    if (!existsSync(source)) continue;
    const target = join(isolatedV2, file);
    copyFileSync(source, target);
    chmodSync(target, 0o600);
  }
  const onboardingFile = join(isolatedV2, 'onboarding-record.json');
  if (existsSync(onboardingFile)) {
    try {
      const record = JSON.parse(readFileSync(onboardingFile, 'utf8'));
      const decisions = Array.isArray(record.decisions) ? record.decisions : [];
      if (!decisions.some((decision) => decision && decision.status === 'dismissed')) {
        decisions.push({
          userId: null,
          status: 'dismissed',
          reason: 'self-check',
          decidedAt: new Date().toISOString(),
        });
        record.decisions = decisions;
        writeFileSync(onboardingFile, JSON.stringify(record), { mode: 0o600 });
      }
    } catch {
      // A malformed record only costs the onboarding shortcut; the page still opens.
    }
  }
  mkdirSync(join(profile, 'session'), { recursive: true });
  mkdirSync(join(dir, 'data', 'zcode-patches'), { recursive: true });
  const workspace = join(dir, 'workspace');
  mkdirSync(join(workspace, 'src'), { recursive: true });
  mkdirSync(join(workspace, 'docs'), { recursive: true });
  writeFileSync(join(workspace, 'package.json'), '{"name":"self-check-workspace","private":true}\n');
  writeFileSync(join(workspace, 'LICENSE'), 'Apache-2.0\n');
  writeFileSync(
    join(workspace, 'README.md'),
    [
      '# zcode-patches',
      '',
      '[![CI](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml/badge.svg)](https://github.com/climashscape/zcode-patches/actions/workflows/ci.yml)',
      '[![npm](https://img.shields.io/npm/v/zcode-patches)](https://www.npmjs.com/package/zcode-patches)',
      '[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)',
      '',
      'A patch queue.',
      '',
    ].join('\n'),
  );
  writeFileSync(join(workspace, 'src', 'a.ts'), 'export const alpha = 1;\nexport const label = "a";\n');
  writeFileSync(join(workspace, 'src', 'b.ts'), 'export const beta = 2;\n');
  const sourceNote = join(workspace, 'docs', 'c.md');
  writeFileSync(sourceNote, '# C\n\nSelf-check document.\n');
  const studyDir = join(dir, 'data', 'study-memory');
  mkdirSync(studyDir, { recursive: true });
  const studyEntry = {
    id: 'self-check-1',
    source: sourceNote,
    question: '这份自检文档说明了什么？',
    answer: '它只说明这是一次自检。',
    status: 'open',
    created: '2026-12-23T00:00:00.000Z',
    updated: '2026-12-23T00:00:00.000Z',
    anchor: { quote: 'Self-check document.', heading: 'C', lines: [3, 3] },
  };
  writeFileSync(
    join(studyDir, 'study-memory.md'),
    `# 研读记忆\n\n<!-- study-memory:entry:v1 ${JSON.stringify(studyEntry)} -->\n`,
    'utf8',
  );
  writeFileSync(
    settingsPath(dir),
    JSON.stringify(
      {
        version: 1,
        units: { 'file-nav-workbench': true, 'study-memory': true, 'linux-cua': true },
        values: { 'study-memory.directory': studyDir },
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );

  child = spawn(
    'xvfb-run',
    [
      '-a',
      APP,
      `--remote-debugging-port=${port}`,
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--open-workspace',
      workspace,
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
        // The client's storage root follows ZCODE_DATA_BASE_DIR or HOME, not
        // ZCODE_DATA_DIR; without these the self-check writes its temporary
        // workspace into the user's real tasks-index.sqlite.
        HOME: join(dir, 'home'),
        ZCODE_DATA_BASE_DIR: join(dir, 'home'),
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

  let workspaceReadySince = 0;
  await waitFor('workspace', START_TIMEOUT, async () => {
    const probe = await cdp.evaluate(`(() => {
      if (document.querySelector('[data-testid="onboarding-page"]')) {
        window.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }),
        );
        return 'onboarding';
      }
      return document.querySelector('[data-testid="task-settings-button"]') ? 'ready' : 'wait';
    })()`);
    if (probe !== 'ready') {
      workspaceReadySince = 0;
      return false;
    }
    if (!workspaceReadySince) workspaceReadySince = Date.now();
    // The onboarding decision resolves asynchronously and may mount the page
    // after the workspace shell first appears; require a quiet window.
    return Date.now() - workspaceReadySince >= 1500;
  });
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

  const linuxCuaBuilt = await cdp.evaluate(`Boolean(document.querySelector('[data-zp-unit="linux-cua"]'))`);
  if (linuxCuaBuilt) {
    const clicked = await cdp.evaluate(`(() => {
      const button = document.querySelector('[data-settings-section-nav="computerUse"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clicked) fail('computer use settings section', 'computerUse nav button is missing');
    const cua = await waitFor('computer use settings', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const page = document.querySelector('[data-testid="settings-page"]');
        if (!page || page.getAttribute('data-active-section') !== 'computerUse') return null;
        const text = page.innerText || '';
        return {
          unsupported: /暂不支持|not yet supported|unavailable here|当前环境不可用|ここでは Computer Use を利用できません/.test(text),
          toggle: /启用电脑控制|Enable Computer Use|Computer Use を有効/.test(text),
          switches: [...document.querySelectorAll('[role="switch"]')].map((item) => ({
            label: item.getAttribute('aria-label') || '',
            disabled: item.disabled,
          })),
        };
      })()`),
    );
    if (cua.unsupported) fail('computer use settings show Linux supported', 'unsupported notice is visible');
    if (!cua.toggle) fail('computer use settings show Linux supported', 'enable toggle is missing');
    const enableSwitch = cua.switches.find((item) => /启用电脑控制|Enable Computer Use/.test(item.label));
    if (!enableSwitch || enableSwitch.disabled) {
      fail('computer use enable switch is usable', JSON.stringify(cua.switches));
    }
    pass('computer use settings show Linux supported', `switches=${cua.switches.length}`);
  } else {
    console.log('skip computer use UI (linux-cua unit not present in built archive)');
  }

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

  const workbenchAvailable = await cdp.evaluate(`Boolean(globalThis.__zcodePatchesFileNavWb)`);
  if (!workbenchAvailable) {
    console.log('skip file navigation workbench (unit not present in installed archive)');
  } else {
    const rowTestId = (relative) => `workspace-file-tree-row-${join(workspace, relative)}`;
    const rowSelector = (relative) => JSON.stringify(`[data-testid="${rowTestId(relative)}"]`);
    const clickRow = (relative) =>
      cdp.evaluate(`document.querySelector(${rowSelector(relative)})?.click(); true`);
    const focusRow = (relative) =>
      cdp.evaluate(`(() => {
        const row = document.querySelector(${rowSelector(relative)});
        row?.focus();
        return Boolean(row);
      })()`);

    await cdp.evaluate(`document.querySelector('[data-testid="virtual-project-files"]')?.click(); true`);
    const paneMounted = await waitFor('file-manager pane', STEP_TIMEOUT, () =>
      cdp.evaluate(`Boolean(document.querySelector('[data-file-manager-pane]'))`),
    );
    if (!paneMounted) fail('file-manager pane mounts', 'pane not found');
    await cdp.evaluate(`(() => {
      const pane = document.querySelector('[data-file-manager-pane]');
      const toggle = [...(pane?.querySelectorAll('button') ?? [])].find(
        (button) => button.hasAttribute('aria-expanded') && button.getAttribute('aria-expanded') === 'false',
      );
      if (toggle) toggle.click();
      return true;
    })()`);
    pass('file-manager pane mounts');

    const tree = await waitFor('tree rows', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const rows = [...document.querySelectorAll('[data-file-manager-pane] [role="tree"] [role="treeitem"]')];
        if (rows.length < 2) return null;
        const state = {
          levels: rows.map((row) => row.getAttribute('aria-level')),
          selected: rows.map((row) => row.getAttribute('aria-selected')),
          tabStops: rows.filter((row) => row.getAttribute('tabindex') === '0').length,
          stickyTabs: [...document.querySelectorAll('[data-file-manager-pane] [role="treeitem"][data-zp-fnb-sticky="true"]')].map((row) => row.getAttribute('tabindex')),
        };
        if (
          state.tabStops !== 1 ||
          !state.levels.every(Boolean) ||
          !state.selected.every(Boolean) ||
          !state.stickyTabs.every((value) => value === '-1')
        ) {
          return null;
        }
        return state;
      })()`),
    );
    if (tree.tabStops !== 1) fail('tree roving tabindex', `tabStops=${tree.tabStops}`);
    if (!tree.levels.every(Boolean) || !tree.selected.every(Boolean)) {
      fail('tree aria levels and selection', JSON.stringify(tree));
    }
    if (tree.stickyTabs.some((value) => value !== '-1')) {
      fail('sticky tree copies leave tab order', JSON.stringify(tree.stickyTabs));
    }
    pass('tree aria levels, selection and single tab stop', `rows=${tree.levels.length}`);

    await clickRow('package.json');
    const opened = await waitFor('package preview', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const status = document.querySelector('[data-zp-fnb-status]')?.textContent || '';
        const tab = document.querySelector('[data-zp-fnb-tab][data-preview="true"]');
        if (!status.includes('package.json') || !tab) return null;
        let shadowLines = 0;
        for (const el of document.querySelectorAll('[data-testid="preview-pane"] *')) {
          if (el.shadowRoot) shadowLines += el.shadowRoot.querySelectorAll('[data-line]').length;
        }
        if (shadowLines < 1) return null;
        const style = getComputedStyle(tab);
        return {
          status,
          language: document.querySelector('[data-zp-fnb-status-part][data-kind="language"]')?.textContent || '',
          readOnly: document.querySelector('[data-zp-fnb-status-part][data-kind="readonly"]')?.textContent || '',
          height: style.height,
          shadowLines,
        };
      })()`),
    );
    if (opened.height !== '28px') fail('workbench tab height', `height=${opened.height}`);
    if (!opened.status.includes('JSON') || !opened.status.includes('只读')) {
      fail('preview status bar info', opened.status);
    }
    if (opened.shadowLines < 1) fail('preview line numbers', `shadowLines=${opened.shadowLines}`);
    pass(
      'preview opens with status bar, line numbers and preview tab',
      `${opened.status}, lines=${opened.shadowLines}`,
    );

    await focusRow('package.json');
    await cdp.evaluate(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })); true`,
    );
    await waitFor('quick open', STEP_TIMEOUT, () =>
      cdp.evaluate(`Boolean(document.querySelector('[data-zp-fnb-quickopen-dialog] input'))`),
    );
    await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-zp-fnb-quickopen-dialog] input');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'b');
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'b' }));
      return true;
    })()`);
    await sleep(250);
    await cdp.evaluate(
      `document.querySelector('[data-zp-fnb-quickopen-dialog] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); true`,
    );
    await waitFor('quick open preview', STEP_TIMEOUT, () =>
      cdp.evaluate(`(document.querySelector('[data-zp-fnb-status]')?.textContent || '').includes('b.ts')`),
    );

    await cdp.evaluate(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'p', ctrlKey: true, bubbles: true, cancelable: true })); true`,
    );
    await waitFor('quick open again', STEP_TIMEOUT, () =>
      cdp.evaluate(`Boolean(document.querySelector('[data-zp-fnb-quickopen-dialog] input'))`),
    );
    await cdp.evaluate(`(() => {
      const input = document.querySelector('[data-zp-fnb-quickopen-dialog] input');
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'c');
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'c' }));
      return true;
    })()`);
    await sleep(250);
    await cdp.evaluate(
      `document.querySelector('[data-zp-fnb-quickopen-dialog] input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })); true`,
    );
    const pinned = await waitFor('quick open pinned tab', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const tabs = [...document.querySelectorAll('[data-zp-fnb-tab]')].map((tab) => ({
          text: tab.textContent || '',
          pinned: tab.getAttribute('data-pinned'),
          preview: tab.getAttribute('data-preview'),
        }));
        const status = document.querySelector('[data-zp-fnb-status]')?.textContent || '';
        return status.includes('c.md') && tabs.some((tab) => tab.text.includes('c.md') && tab.pinned === 'true') ? tabs : null;
      })()`),
    );
    if (!pinned.some((tab) => tab.text.includes('b.ts') && tab.preview === 'true')) {
      fail('preview tab stays temporary', JSON.stringify(pinned));
    }
    pass('Quick Open previews and pins files', JSON.stringify(pinned));

    const studyMemory = await waitFor('study memory preview block', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const blocks = [...document.querySelectorAll('[data-zp-study-memory]')];
        const block = blocks.find((el) => (el.getAttribute('data-zp-study-state') || '') === 'ready');
        if (!block) return null;
        return {
          text: block.textContent || '',
          open: Boolean(block.querySelector('.zp-study-status.is-open')),
        };
      })()`),
    );
    if (
      !studyMemory.text.includes('这份自检文档说明了什么') ||
      !studyMemory.text.includes('它只说明这是一次自检') ||
      !studyMemory.text.includes('未解决') ||
      !studyMemory.open
    ) {
      fail('study memory preview block content', JSON.stringify(studyMemory));
    }
    pass('study memory preview block', studyMemory.text.slice(0, 120));

    const headerActions = await cdp.evaluate(`(() => {
      const actions = document.querySelector('[data-zp-fnb-header-actions]');
      const buttons = [...(actions?.querySelectorAll('button') ?? [])];
      return {
        titles: buttons.map((button) => button.getAttribute('title') || button.textContent || ''),
        reveal: Boolean(actions?.querySelector('[data-zp-fnb-reveal-action]')),
        collapseAll: Boolean(actions?.querySelector('[data-zp-fnb-collapse-all]')),
      };
    })()`);
    if (!headerActions.reveal || !headerActions.collapseAll) {
      fail('header actions', JSON.stringify(headerActions));
    }
    pass('header keeps Reveal and collapse-all actions', JSON.stringify(headerActions.titles));
    if (
      headerActions.titles.some(
        (title) => title.includes('导航历史') || title.includes('后退') || title.includes('前进'),
      )
    ) {
      fail('navigation history controls', JSON.stringify(headerActions.titles));
    }
    pass('navigation history controls are removed');

    await cdp.evaluate(`(() => {
      const row = document.querySelector(${rowSelector('src')});
      if (row && row.getAttribute('aria-expanded') !== 'true') row.click();
      return true;
    })()`);
    await waitFor('src directory rows', STEP_TIMEOUT, () =>
      cdp.evaluate(`Boolean(document.querySelector(${rowSelector('src/a.ts')}))`),
    );
    await clickRow('src/a.ts');
    const nested = await waitFor('nested file preview', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const status = document.querySelector('[data-zp-fnb-status]')?.textContent || '';
        if (!status.includes('a.ts') || !status.includes('TypeScript')) return null;
        const crumbs = [...document.querySelectorAll('[data-zp-fnb-breadcrumb-path]')].map((span) => ({
          text: span.textContent || '',
          path: span.getAttribute('data-zp-fnb-breadcrumb-path') || '',
          role: span.getAttribute('role'),
        }));
        return { status, crumbs };
      })()`),
    );
    if (nested.crumbs.length < 2 || !nested.crumbs.every((crumb) => crumb.role === 'button')) {
      fail('breadcrumb directory buttons', JSON.stringify(nested.crumbs));
    }
    pass(
      'preview status and clickable breadcrumb directories',
      `${nested.status}, crumbs=${nested.crumbs.length}`,
    );

    await cdp.evaluate(`(() => {
      const row = document.querySelector(${rowSelector('src')});
      if (row && row.getAttribute('aria-expanded') === 'true') row.click();
      return true;
    })()`);
    await waitFor('src collapsed for breadcrumb', STEP_TIMEOUT, () =>
      cdp.evaluate(
        `document.querySelector(${rowSelector('src')})?.getAttribute('aria-expanded') === 'false'`,
      ),
    );
    const crumbDir = await cdp.evaluate(`(() => {
      const crumbs = [...document.querySelectorAll('[data-file-manager-pane] [data-zp-fnb-breadcrumb-path]')];
      const target = crumbs.find((span) => (span.getAttribute('data-zp-fnb-breadcrumb-path') || '').endsWith('/src'));
      if (!target) return null;
      target.click();
      return target.getAttribute('data-zp-fnb-breadcrumb-path');
    })()`);
    if (!crumbDir) fail('breadcrumb directory click', String(crumbDir));
    await waitFor('breadcrumb expands src', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const row = document.querySelector(${rowSelector('src')});
        return row?.getAttribute('aria-expanded') === 'true' && row?.getAttribute('aria-selected') === 'true';
      })()`),
    );
    pass('breadcrumb click expands and selects a directory in the tree', crumbDir);

    const crumbRoot = await cdp.evaluate(`(() => {
      const crumbs = [...document.querySelectorAll('[data-file-manager-pane] [data-zp-fnb-breadcrumb-path]')];
      const target = crumbs[0];
      if (!target) return null;
      target.click();
      return target.getAttribute('data-zp-fnb-breadcrumb-path');
    })()`);
    if (!crumbRoot) fail('breadcrumb root click', String(crumbRoot));
    await waitFor('breadcrumb focuses root entries', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const active = document.activeElement;
        const pane = document.querySelector('[data-file-manager-pane]');
        return Boolean(active && pane && pane.contains(active) && active.getAttribute('role') === 'treeitem');
      })()`),
    );
    pass('root breadcrumb focuses the top of the tree', crumbRoot);

    await cdp.evaluate(`(() => {
      const row = document.querySelector(${rowSelector('src')});
      if (row && row.getAttribute('aria-expanded') === 'true') row.click();
      return true;
    })()`);
    await waitFor('src collapsed', STEP_TIMEOUT, () =>
      cdp.evaluate(
        `document.querySelector(${rowSelector('src')})?.getAttribute('aria-expanded') === 'false'`,
      ),
    );
    await cdp.evaluate(`document.querySelector('[data-zp-fnb-reveal-action]')?.click(); true`);
    const revealed = await waitFor('reveal active file', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const src = document.querySelector(${rowSelector('src')});
        const row = document.querySelector(${rowSelector('src/a.ts')});
        if (!src || src.getAttribute('aria-expanded') !== 'true' || !row) return null;
        if (row.getAttribute('aria-selected') !== 'true') return null;
        return { selected: row.getAttribute('aria-selected'), tabindex: row.getAttribute('tabindex') };
      })()`),
    );
    if (revealed.selected !== 'true') {
      fail('Reveal Active File expands and selects the current file', JSON.stringify(revealed));
    }
    pass('Reveal Active File expands ancestors and highlights the current file');

    await focusRow('src/a.ts');
    await cdp.evaluate(
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true })); true`,
    );
    const searchFocused = await waitFor('review filter focus', STEP_TIMEOUT, () =>
      cdp.evaluate(`document.activeElement?.getAttribute('placeholder') || ''`),
    );
    if (!searchFocused) fail('slash focuses fuzzy filter', String(searchFocused));
    const searchMetrics = await cdp.evaluate(`(() => {
      const input = document.activeElement;
      const style = getComputedStyle(input);
      return { height: input.getBoundingClientRect().height, radius: style.borderRadius };
    })()`);
    if (Math.abs(searchMetrics.height - 28) > 1 || !searchMetrics.radius || searchMetrics.radius === '0px') {
      fail('tree search input tokens', JSON.stringify(searchMetrics));
    }
    await cdp.evaluate(`(() => {
      const input = document.activeElement;
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      set.call(input, 'a');
      input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: 'a' }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor('filter cleared', STEP_TIMEOUT, () =>
      cdp.evaluate(`(document.activeElement?.value ?? '') === ''`),
    );
    pass('slash focuses the fuzzy filter and Escape clears it');

    const directoryWidth = await cdp.evaluate(
      `document.querySelector('[data-file-manager-pane] [data-panel][id="directory"]')?.getBoundingClientRect().width ?? 0`,
    );
    if (Math.abs(directoryWidth - 160) > 2) {
      fail('directory tree default width', `${directoryWidth}`);
    }
    pass('directory tree defaults to host minimum width', `${directoryWidth.toFixed(1)}px`);
    const sidePaneBefore = await cdp.evaluate(`(() => {
      const directory = document.querySelector('[data-file-manager-pane] [data-panel][id="directory"]');
      const pane = document.querySelector('[data-file-manager-pane]');
      const separator = document.querySelector('[data-workspace-side-pane-resize-handle]');
      if (!directory || !pane || !separator) return null;
      const result = {
        directory: directory.getBoundingClientRect().width,
        pane: pane.getBoundingClientRect().width,
      };
      separator.focus();
      for (let index = 0; index < 3; index += 1) {
        separator.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }),
        );
      }
      return result;
    })()`);
    if (!sidePaneBefore) fail('side pane resize handle', 'missing file manager pane or side pane separator');
    await sleep(300);
    const sidePaneAfter = await cdp.evaluate(`(() => {
      const directory = document.querySelector('[data-file-manager-pane] [data-panel][id="directory"]');
      const pane = document.querySelector('[data-file-manager-pane]');
      return {
        directory: directory?.getBoundingClientRect().width ?? 0,
        pane: pane?.getBoundingClientRect().width ?? 0,
      };
    })()`);
    if (Math.abs(sidePaneAfter.pane - sidePaneBefore.pane) < 8) {
      fail('side pane resizes', `${sidePaneBefore.pane} -> ${sidePaneAfter.pane}`);
    }
    if (Math.abs(sidePaneAfter.directory - sidePaneBefore.directory) > 2) {
      fail(
        'directory width stays fixed when the side pane resizes',
        `tree ${sidePaneBefore.directory.toFixed(1)} -> ${sidePaneAfter.directory.toFixed(1)}, pane ${sidePaneBefore.pane.toFixed(1)} -> ${sidePaneAfter.pane.toFixed(1)}`,
      );
    }
    pass(
      'directory width stays fixed when the side pane resizes',
      `tree ${sidePaneBefore.directory.toFixed(1)}px, pane ${sidePaneBefore.pane.toFixed(1)} -> ${sidePaneAfter.pane.toFixed(1)}px`,
    );
    await cdp.evaluate(`(() => {
      const separator = document.querySelector('[data-file-manager-pane] [role="separator"]');
      separator?.focus();
      separator?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      return true;
    })()`);
    await sleep(250);
    const directoryWidthAfter = await cdp.evaluate(
      `document.querySelector('[data-file-manager-pane] [data-panel][id="directory"]')?.getBoundingClientRect().width ?? 0`,
    );
    if (!(directoryWidthAfter - directoryWidth >= 8)) {
      fail('host separator keyboard resize', `${directoryWidth} -> ${directoryWidthAfter}`);
    }
    pass(
      'host separator resizes the directory tree from the keyboard',
      `${directoryWidth.toFixed(1)} -> ${directoryWidthAfter.toFixed(1)}px`,
    );

    const lineHighlight = await cdp.evaluate(`(() => {
      const preview = document.querySelector('[data-file-manager-pane] [data-testid="preview-pane"]');
      let line = null;
      for (const el of preview?.querySelectorAll('*') ?? []) {
        if (el.shadowRoot) {
          line = el.shadowRoot.querySelector('[data-line="1"]');
          if (line) break;
        }
      }
      if (!line) return null;
      line.click();
      return {
        active: line.getAttribute('data-zp-fnb-active-line'),
        wait: true,
      };
    })()`);
    await sleep(100);
    const currentLineActive = await cdp.evaluate(`(() => {
      const preview = document.querySelector('[data-file-manager-pane] [data-testid="preview-pane"]');
      for (const el of preview?.querySelectorAll('*') ?? []) {
        if (el.shadowRoot) {
          const line = el.shadowRoot.querySelector('[data-line="1"]');
          if (line) return line.getAttribute('data-zp-fnb-active-line');
        }
      }
      return null;
    })()`);
    if (!lineHighlight || currentLineActive !== 'true') {
      fail('current line highlight', JSON.stringify({ lineHighlight, currentLineActive }));
    }
    pass('code preview highlights the current line');

    await cdp.evaluate(`document.querySelector('[data-zp-fnb-collapse-all]')?.click(); true`);
    await waitFor('collapse all directories', STEP_TIMEOUT, () =>
      cdp.evaluate(
        `document.querySelector(${rowSelector('src')})?.getAttribute('aria-expanded') === 'false'`,
      ),
    );
    pass('collapse-all button folds every expanded directory');

    await clickRow('README.md');
    const markdown = await waitFor('markdown badge preview', STEP_TIMEOUT, () =>
      cdp.evaluate(`(() => {
        const preview = document.querySelector('[data-file-manager-pane] [data-testid="preview-pane"]');
        if (!preview) return null;
        const badges = [...preview.querySelectorAll('[data-zp-md-badge]')];
        if (badges.length < 3) return null;
        const text = preview.textContent || '';
        const interactive = badges.map((badge) => Boolean(badge.closest('a,button')));
        return {
          count: badges.length,
          blocked: text.includes('[blocked]'),
          styles: badges.map((badge) => getComputedStyle(badge).display),
          interactive,
        };
      })()`),
    );
    if (markdown.blocked) fail('markdown badge preview', 'blocked URL placeholder is visible');
    if (!markdown.styles.every((display) => display === 'inline-block')) {
      fail('markdown badge preview', JSON.stringify(markdown.styles));
    }
    if (!markdown.interactive.every(Boolean)) {
      fail('markdown badge preview', JSON.stringify(markdown.interactive));
    }
    pass('README badges stay inline and relative links are not blocked', `count=${markdown.count}`);

    const persisted = await cdp.evaluate(`(() => {
      const key = Object.keys(localStorage).find((item) => item.startsWith('zcode-file-nav-workbench.v1:'));
      if (!key) return null;
      return JSON.parse(localStorage.getItem(key) || 'null');
    })()`);
    if (
      !persisted ||
      persisted.version !== 2 ||
      !Array.isArray(persisted.tabs) ||
      persisted.tabs.length < 2 ||
      !persisted.tabs.some((tab) => tab.pinned) ||
      typeof persisted.activeTabPath !== 'string' ||
      'history' in persisted ||
      'historyIndex' in persisted ||
      'expandedDirs' in persisted ||
      'directoryWidthPx' in persisted
    ) {
      fail('workspace persistence payload', JSON.stringify(persisted));
    }
    pass(
      'workspace persistence stores tabs and pins without history, width or expansion state',
      `tabs=${persisted.tabs.length} active=${persisted.activeTabPath}`,
    );
  }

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
