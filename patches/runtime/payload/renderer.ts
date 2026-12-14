import type { PatchBridge } from '../../../src/payload-kit/bridge.js';
import { installRuntime } from '../../../src/payload-kit/flags.js';

/**
 * Runs once when the renderer's main module is evaluated, after the preload
 * bridge exists and before React renders, so every unit reads real switches
 * and values from its first use. Pages without the bridge (embedded browser
 * tabs) are left alone.
 */
export default (): void => {
  const bridge = (globalThis as { zcodePatches?: PatchBridge }).zcodePatches;
  if (!bridge) return;
  let snapshot;
  try {
    snapshot = bridge.stateSync();
  } catch {
    return;
  }
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.catalog)) return;
  const runtime = installRuntime(snapshot.version, snapshot.catalog, snapshot);
  bridge.onStateChanged((state) => runtime.apply(state));
};
