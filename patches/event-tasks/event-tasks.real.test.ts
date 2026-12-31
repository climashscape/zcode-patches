import { expect, it } from 'vitest';

import { buildReal, real } from '../../test/helpers/real.js';
import { eventTasks } from './patch.js';

real('event-tasks real client build', () => {
  it('builds, verifies and injects all five targets into the installed 4.2.4 client', async () => {
    const build = await buildReal([eventTasks]);
    const unit = build.manifest.units.find((record) => record.id === 'event-tasks');
    expect(unit).toBeDefined();
    expect(unit!.markers['/out/main/index.js']).toBeGreaterThan(0);
    expect(unit!.markers['/out/host/index.js']).toBeGreaterThan(0);
    expect(unit!.markers['/out/preload/index.cjs']).toBeGreaterThan(0);
    const renderer = [...build.entries.entries()].find(([path]) =>
      /^\/out\/renderer\/assets\/styles-[\w-]+\.js$/.test(path),
    );
    expect(renderer?.[1]).toContain('data-zp-event-workspace');
    expect(renderer?.[1]).toContain('zcode-patches:event-tasks');
    expect(build.manifest.cli?.units.some((record) => record.id === 'event-tasks')).toBe(true);
  }, 180_000);
});
