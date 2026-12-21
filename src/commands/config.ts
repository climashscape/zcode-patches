import { catalogOf } from '../../patches/runtime/patch.js';
import { QUEUE } from '../../patches/queue.js';
import type { JsonValue } from '../payload-kit/settings.js';
import { coerceValue, settingIndex } from '../payload-kit/settings.js';
import { applySettingsPatch, loadStore, writeJsonAtomic } from '../payload-kit/store.js';
import type { Command } from '../command.js';
import { fail, render, table } from '../output.js';
import { nodeFs, toolHome } from '../paths.js';

interface Entry {
  key: string;
  kind: string;
  value: string;
}

export const config: Command = {
  name: 'config',
  summary: 'Read and write the same settings file the settings page uses.',
  options: `zcode-patches config list
zcode-patches config get <key>
zcode-patches config set <key> <value>
zcode-patches config unset <key>
zcode-patches config secret <key>    read the value from standard input

      --json  print machine-readable output`,
  flags: {},
  run: async (parsed) => {
    const [sub, key, value] = parsed.positionals;
    const paths = toolHome();
    const store = loadStore(nodeFs, paths);
    const catalog = catalogOf(QUEUE);
    const settings = settingIndex(catalog);
    const secretKeys = new Set(
      catalog.flatMap((unit) =>
        unit.settings.filter((setting) => setting.kind === 'secret').map((setting) => setting.key),
      ),
    );

    if (sub === 'list') {
      const entries: Entry[] = [
        ...[...settings.values()].map((setting) => ({
          key: setting.key,
          kind: setting.kind,
          value: show(store.settings.values[setting.key] ?? setting.default),
        })),
        ...[...secretKeys].map((secret) => ({
          key: secret,
          kind: 'secret',
          value: store.secrets.secrets[secret] ? '(set)' : '',
        })),
      ];
      render({ entries, problems: store.problems }, (view) =>
        [
          table(
            view.entries.map((entry) => [entry.key, entry.kind, entry.value]),
            ['key', 'kind', 'value'],
          ),
          ...view.problems.map((problem) => `warning: ${problem}`),
        ].join('\n'),
      );
      return 0;
    }

    if (sub === 'get') {
      if (!key) return fail('usage', 'config get needs a key');
      const setting = settings.get(key);
      if (!setting) return fail('unknown-setting', `no setting named ${key}; zcode-patches config list`);
      if (secretKeys.has(key)) {
        const set = Boolean(store.secrets.secrets[key]);
        render({ key, secret: true, set }, (view) => (view.set ? 'set' : 'not set'));
        return 0;
      }
      const current = show(store.settings.values[key] ?? setting.default);
      render({ key, value: current }, (view) => view.value);
      return 0;
    }

    if (sub === 'set') {
      if (store.blocked) return fail('unsupported-schema', store.problems.join('; '));
      if (!key || value === undefined) return fail('usage', 'config set needs a key and a value');
      const setting = settings.get(key);
      if (!setting) return fail('unknown-setting', `no setting named ${key}; zcode-patches config list`);
      if (setting.kind === 'secret')
        return fail('secret-setting', `${key} is a secret; use config secret ${key}`);
      const coerced = coerceValue(setting, parseValue(value));
      if (coerced === undefined) return fail('bad-value', `${key} does not accept ${value}`);
      const result = applySettingsPatch(store.settings, { values: { [key]: coerced } }, catalog);
      if (result.problems.length > 0) return fail('bad-value', result.problems.join('; '));
      writeJsonAtomic(nodeFs, paths.settingsFile, result.settings);
      render({ key, value: coerced }, (view) => `${view.key} = ${show(view.value)}`);
      return 0;
    }

    if (sub === 'unset') {
      if (store.blocked) return fail('unsupported-schema', store.problems.join('; '));
      if (!key) return fail('usage', 'config unset needs a key');
      const settingsFile = { ...store.settings, values: { ...store.settings.values } };
      delete settingsFile.values[key];
      writeJsonAtomic(nodeFs, paths.settingsFile, settingsFile);
      render({ key }, (view) => `${view.key} reset to its declared default`);
      return 0;
    }

    if (sub === 'secret') {
      if (store.blocked) return fail('unsupported-schema', store.problems.join('; '));
      if (!key) return fail('usage', 'config secret needs a key');
      if (!secretKeys.has(key)) {
        return fail('unknown-setting', `no secret setting named ${key}; zcode-patches config list`);
      }
      if (process.stdin.isTTY) {
        return fail('usage', `pipe the value in: printf %s "$VALUE" | zcode-patches config secret ${key}`);
      }
      const chunks: Buffer[] = [];
      for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks)
        .toString('utf8')
        .replace(/\r?\n$/, '');
      if (!text) return fail('bad-value', 'empty value; nothing written');
      store.secrets.secrets[key] = text;
      writeJsonAtomic(nodeFs, paths.secretsFile, store.secrets);
      render({ key, set: true }, (view) => `${view.key} set`);
      return 0;
    }

    return fail('usage', config.options);
  },
};

function show(value: JsonValue | undefined): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** JSON first so booleans and numbers keep their type; anything else stays text. */
function parseValue(raw: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw;
  }
}
