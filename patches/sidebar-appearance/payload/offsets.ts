import { flag, value } from '../../../src/payload-kit/flags.js';

import { QUICK_ACTION_OFFSETS } from '../offsets.js';

/**
 * Copies the quick-action offsets from the settings onto <html> as CSS custom
 * properties; the stylesheet reads them with the old values as fallbacks, so
 * nothing breaks when this payload is not running.
 */
export default (): void => {
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  if (!root) return;
  const apply = (): void => {
    const enabled = flag('sidebar-appearance', true);
    for (const { variable, key, fallback } of QUICK_ACTION_OFFSETS) {
      if (enabled) root.style.setProperty(variable, `${value(key, fallback)}px`);
      else root.style.removeProperty(variable);
    }
  };
  apply();
  globalThis.__zcodePatches?.subscribe(apply);
};
