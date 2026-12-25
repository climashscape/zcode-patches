// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import guestPreloadPayload from '../payload/guestPreload.js';
import { ENV_BROWSER_IPC } from '../payload/protocol.js';

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

function trustedClick(element: Element): void {
  const event = new Event('click', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'isTrusted', { value: true });
  element.dispatchEvent(event);
}

describe('guest password autofill UI', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<form><input id="user" name="username" type="text"><input id="pass" type="password"></form>';
    const user = document.getElementById('user') as HTMLInputElement;
    const pass = document.getElementById('pass') as HTMLInputElement;
    user.getBoundingClientRect = () => rect(100, 60, 200, 30);
    pass.getBoundingClientRect = () => rect(100, 100, 200, 30);
    Object.defineProperty(window, 'innerWidth', { value: 1024, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 768, configurable: true });
  });

  afterEach(() => {
    document.body.innerHTML = '';
    document.querySelectorAll('[data-zcode-autofill]').forEach((node) => node.remove());
  });

  it('shows an autofill button and fills the login form from the vault', async () => {
    const invokes: string[] = [];
    guestPreloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: {
          invoke(channel: string) {
            invokes.push(channel);
            return Promise.resolve({
              ok: true,
              unlocked: true,
              entries: [{ id: 'p1', origin: 'https://example.com', username: 'alice', password: 'secret' }],
            });
          },
        },
      },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const pass = document.getElementById('pass') as HTMLInputElement;
    pass.focus();
    pass.dispatchEvent(new Event('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const host = document.querySelector('[data-zcode-autofill]') as HTMLElement;
    expect(host).toBeTruthy();
    const shadow = host.shadowRoot!;
    const button = shadow.querySelector('.za-btn') as HTMLButtonElement;
    expect(button.textContent).toBe('自动填充密码');
    expect(button.hidden).toBe(false);

    trustedClick(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(invokes).toEqual([ENV_BROWSER_IPC.autofill]);
    const menu = shadow.querySelector('.za-menu') as HTMLDivElement;
    expect(menu.hidden).toBe(false);
    const item = menu.querySelector('.za-item') as HTMLButtonElement;
    expect(item.textContent).toBe('alice');

    trustedClick(item);
    const user = document.getElementById('user') as HTMLInputElement;
    expect(user.value).toBe('alice');
    expect(pass.value).toBe('secret');
    expect(menu.hidden).toBe(true);
  });

  it('keeps the autofill button hidden until a login field receives focus', async () => {
    guestPreloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: {
          invoke() {
            return Promise.resolve({ ok: true, unlocked: true, entries: [] });
          },
        },
      },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const host = document.querySelector('[data-zcode-autofill]') as HTMLElement;
    const button = host.shadowRoot!.querySelector<HTMLButtonElement>('.za-btn')!;
    expect(button.hidden).toBe(true);
    expect(button.style.display).toBe('none');
    const pass = document.getElementById('pass') as HTMLInputElement;
    pass.focus();
    pass.dispatchEvent(new Event('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(button.hidden).toBe(false);
    expect(button.style.display).toBe('inline-flex');
    pass.blur();
    pass.dispatchEvent(new Event('focusout', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(button.hidden).toBe(true);
    expect(button.style.display).toBe('none');
  });

  it('explains when the vault is locked or has no saved password', async () => {
    const responses = [
      { ok: true, unlocked: false, entries: [] },
      { ok: true, unlocked: true, entries: [] },
    ];
    guestPreloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: {
          invoke(channel: string) {
            return Promise.resolve(channel === ENV_BROWSER_IPC.autofill ? responses.shift() : { ok: true });
          },
        },
      },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const pass = document.getElementById('pass') as HTMLInputElement;
    pass.focus();
    pass.dispatchEvent(new Event('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const host = document.querySelector('[data-zcode-autofill]') as HTMLElement;
    const shadow = host.shadowRoot!;
    const button = shadow.querySelector('.za-btn') as HTMLButtonElement;
    const menu = shadow.querySelector('.za-menu') as HTMLDivElement;
    trustedClick(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu.textContent).toContain('密码库已锁定');
    trustedClick(button);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(menu.textContent).toContain('当前站点没有保存的密码');
  });

  it('does not show the autofill button for hidden or offscreen password fields', async () => {
    const pass = document.getElementById('pass') as HTMLInputElement;
    pass.getBoundingClientRect = () => rect(0, -30, 200, 20);
    guestPreloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: {
          invoke() {
            return Promise.resolve({ ok: true, unlocked: true, entries: [] });
          },
        },
      },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    pass.focus();
    pass.dispatchEvent(new Event('focusin', { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const host = document.querySelector<HTMLElement>('[data-zcode-autofill]');
    const button = host?.shadowRoot?.querySelector<HTMLButtonElement>('.za-btn');
    expect(button?.hidden ?? true).toBe(true);
  });

  it('prompts to update a changed password and saves it on confirmation', async () => {
    const calls: Array<{ channel: string; args: unknown[] }> = [];
    let existing = [{ id: 'p1', origin: 'https://example.com', username: 'alice', password: 'old' }];
    guestPreloadPayload({
      electron: {
        contextBridge: { exposeInMainWorld() {} },
        ipcRenderer: {
          invoke(channel: string, ...args: unknown[]) {
            calls.push({ channel, args });
            if (channel === ENV_BROWSER_IPC.autofill) {
              return Promise.resolve({ ok: true, unlocked: true, entries: existing });
            }
            if (channel === ENV_BROWSER_IPC.autofillSave) {
              existing = [
                { id: 'p1', origin: 'https://example.com', username: 'alice', password: 'newpass' },
              ];
              return Promise.resolve({ ok: true, saved: true, updated: true, id: 'p1' });
            }
            return Promise.resolve({ ok: true });
          },
        },
      },
    });
    document.dispatchEvent(new Event('DOMContentLoaded'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    const host = document.querySelector('[data-zcode-autofill]') as HTMLElement;
    const shadow = host.shadowRoot!;
    const user = document.getElementById('user') as HTMLInputElement;
    const pass = document.getElementById('pass') as HTMLInputElement;
    user.value = 'alice';
    pass.value = 'newpass';
    const form = document.querySelector('form')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const saveBox = shadow.querySelector('.za-save') as HTMLDivElement;
    expect(saveBox.hidden).toBe(false);
    expect(saveBox.textContent).toContain('更新已保存的密码？');
    const saveBtn = shadow.querySelector('.za-save button') as HTMLButtonElement;
    expect(saveBtn.textContent).toBe('更新密码');
    trustedClick(saveBtn);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls.some((call) => call.channel === ENV_BROWSER_IPC.autofillSave)).toBe(true);
    expect(calls.find((call) => call.channel === ENV_BROWSER_IPC.autofillSave)?.args[0]).toEqual({
      username: 'alice',
      password: 'newpass',
    });
    expect(saveBox.textContent).toContain('密码已更新');

    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shadow.querySelector('.za-save')?.textContent).toContain('密码已更新');
  });
});
