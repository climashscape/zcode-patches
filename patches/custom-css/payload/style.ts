import { flag, value } from '../../../src/payload-kit/flags.js';

export const UNIT_ID = 'custom-css';
const STYLE_ID = 'zp-custom-css';

/**
 * Keep one `<style>` in the document in sync with the setting. The unit switch
 * turns it on and off; the text itself is the user's, not the build's.
 */
export default (): void => {
  const runtime = globalThis.__zcodePatches;
  const render = (): void => {
    const text = value('custom-css.text', '').trim();
    const existing = document.getElementById(STYLE_ID);
    if (!flag(UNIT_ID, false) || !text) {
      existing?.remove();
      return;
    }
    const style = existing ?? document.createElement('style');
    if (!existing) {
      style.id = STYLE_ID;
      document.head.append(style);
    }
    style.textContent = text;
  };
  runtime?.subscribe(render);
  render();
};
