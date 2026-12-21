import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AsarReader } from '../src/engine/asar/archive.js';
import { buildFixtureArchive } from '../src/engine/asar/fixture.js';
import { computeIntegrity } from '../src/engine/asar/integrity.js';
import { rebuildArchive } from '../src/engine/asar/rebuild.js';
import { guardSelectors } from '../src/engine/css.js';
import { FileEdits } from '../src/engine/edit.js';
import { PatchError } from '../src/engine/errors.js';
import { locate, locateOne } from '../src/engine/locate.js';
import { runPatches, selectUnits } from '../src/engine/pipeline.js';
import { BuildSession } from '../src/engine/session.js';
import { Symbols } from '../src/engine/symbols.js';
import type { PatchUnit } from '../src/engine/unit.js';
import { verifyArchive } from '../src/engine/verify.js';
import type { BuildManifest } from '../src/engine/manifest.js';

const MAIN = '/out/main/index.js';
const CSS = '/out/renderer/assets/styles-abc.css';
const MAIN_SOURCE = 'import{app as Q}from"electron";const keep=1;\n';
const CLIENT = [
  { path: '/package.json', content: '{"name":"client","version":"1.2.3"}' },
  { path: MAIN, content: MAIN_SOURCE },
  { path: '/out/renderer/assets/styles-abc.js', content: 'const a=1;\n' },
  { path: CSS, content: '.a{color:red}\n' },
];
const PAYLOAD = '(host, data) => { globalThis.__zcodePatches = data; }';

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'zcode-patches-test-'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeArchive(name: string, files = CLIENT): string {
  const path = join(dir, name);
  writeFileSync(path, buildFixtureArchive(files));
  return path;
}

function demoUnit(id: string, extra: Partial<PatchUnit> = {}): PatchUnit {
  return {
    id,
    title: { zh: id, en: id },
    description: { zh: id, en: id },
    targets: ['main'],
    defaultEnabled: true,
    compat: ['1.2.3'],
    apply: (ctx) => ctx.appendPayload(MAIN, 'demo', { host: { app: 'Q' }, data: { id } }),
    ...extra,
  };
}

function sessionWith(path: string, units: PatchUnit[]): BuildSession {
  return new BuildSession(
    AsarReader.open(path),
    { clientVersion: '1.2.3', buildSettings: {}, skillUsage: {} },
    units,
    () => PAYLOAD,
  );
}

describe('payload shape', () => {
  it('rejects a payload that is not a function expression', () => {
    const unit = demoUnit('shape');
    const session = new BuildSession(
      AsarReader.open(writeArchive('shape.asar')),
      { clientVersion: '1.2.3', buildSettings: {}, skillUsage: {} },
      [unit],
      () => 'main',
    );
    expect(() => runPatches(session)).toThrow(/shape\/demo is of kind Identifier/);
  });
});

describe('asar reading', () => {
  it('parses the header, reads members and passes integrity', () => {
    const reader = AsarReader.open(writeArchive('ok.asar'));
    expect(reader.intact()).toEqual({ ok: true });
    expect(reader.verifyIntegrity()).toEqual([]);
    expect(reader.read(MAIN).toString()).toBe(MAIN_SOURCE);
    expect(reader.readLimit('/package.json', 7).toString()).toBe('{"name"');
    reader.close();
  });

  it('keeps the official header alignment: S = 8 + align4(L)', () => {
    const head = readFileSync(writeArchive('align.asar')).subarray(0, 16);
    const inner = head.readUInt32LE(4);
    const length = head.readUInt32LE(12);
    expect(head.readUInt32LE(0)).toBe(4);
    expect(inner).toBe(8 + Math.ceil(length / 4) * 4);
    expect(head.readUInt32LE(8)).toBe(inner - 4);
  });

  it('reports a truncated archive as not intact', () => {
    const path = writeArchive('truncated.asar');
    const truncated = join(dir, 'truncated-2.asar');
    writeFileSync(truncated, readFileSync(path).subarray(0, readFileSync(path).length - 10));
    const reader = AsarReader.open(truncated);
    expect(reader.intact()).toMatchObject({ ok: false });
    reader.close();
  });

  it('flags a flipped content byte through the declared integrity', () => {
    const bytes = readFileSync(writeArchive('flip-src.asar'));
    bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 0xff;
    const flipped = join(dir, 'flip.asar');
    writeFileSync(flipped, bytes);
    const reader = AsarReader.open(flipped);
    expect(reader.digestMembers(true).integrityFailures).toEqual([CSS]);
    reader.close();
  });
});

describe('asar rebuilding', () => {
  it('replaces one member, keeps the others byte-identical and stays verifiable', () => {
    const source = AsarReader.open(writeArchive('rebuild-src.asar'));
    const replacement = Buffer.from('const patched=true;\n');
    const out = join(dir, 'rebuild-out.asar');
    const result = rebuildArchive(source, new Map([[MAIN, { content: replacement }]]), out);
    expect(result.changed).toEqual([MAIN]);
    const built = AsarReader.open(out);
    expect(built.intact()).toEqual({ ok: true });
    expect(built.verifyIntegrity()).toEqual([]);
    expect(built.read(MAIN).equals(replacement)).toBe(true);
    expect(built.read(CSS).toString()).toBe('.a{color:red}\n');
    expect(built.members.map((member) => member.path)).toEqual(source.members.map((member) => member.path));
    expect(built.member(MAIN)!.entry.integrity).toEqual(computeIntegrity(replacement));
    built.close();
    source.close();
  });
});

describe('anchors and symbols', () => {
  it('captures minified names and refuses a count other than expected', () => {
    const text = 'let a=Q.useState(0),b=W.useState(0);';
    expect(
      locate(text, /(?<alias>\w+)\.useState\(0\)/, 'hook', 2).map((found) => found.groups.alias),
    ).toEqual(['Q', 'W']);
    expect(() => locateOne(text, /useState/, 'hook')).toThrow(PatchError);
    expect(() => locateOne(text, /nothing/, 'hook')).toThrow(/matched 0 times/);
  });

  it('resolves module aliases by usage and import bindings by statement', () => {
    const symbols = new Symbols('import{app as Q,net as n}from"electron";Q.on("x");Q.once("y");n.fetch(u);');
    expect(symbols.moduleAlias('on')).toBe('Q');
    expect(symbols.imported('electron', 'app')).toBe('Q');
    expect(symbols.imported('electron', 'net')).toBe('n');
    expect(() => symbols.imported('electron', 'dialog')).toThrow(/cannot resolve/);
    expect(() => symbols.moduleAlias('useRef')).toThrow(/cannot resolve the module alias/);
  });
});

describe('edits', () => {
  const original = 'function f(a){return a+1}function g(b){return b+2}';

  it('applies non-overlapping edits and keeps append order', () => {
    const edits = new FileEdits(original);
    edits.replace(locateOne(original, /return a\+1/, 'first'), 'return a+10', 'one');
    edits.replace(locateOne(original, /return b\+2/, 'second'), 'return b+20', 'two');
    edits.append(';/*tail-one*/', 'one');
    edits.append(';/*tail-two*/', 'two');
    expect(edits.apply()).toBe(
      'function f(a){return a+10}function g(b){return b+20};/*tail-one*/;/*tail-two*/',
    );
  });

  it('refuses two units rewriting the same region', () => {
    const edits = new FileEdits(original);
    const anchor = locateOne(original, /return a\+1/, 'first');
    edits.replace(anchor, 'x', 'one');
    edits.replace(anchor, 'y', 'two');
    expect(() => edits.apply()).toThrow(/both rewrite the same code/);
  });

  it('prepends after a shebang and strict directive, in call order', () => {
    const scripts = [
      '#!/usr/bin/env node\n"use strict";var a=1;',
      '#!/usr/bin/env node\nvar a=1;',
      '"use strict";var a=1;',
    ];
    const expected = [
      '#!/usr/bin/env node\n"use strict";;one();;two();var a=1;',
      '#!/usr/bin/env node\n;one();;two();var a=1;',
      '"use strict";;one();;two();var a=1;',
    ];
    scripts.forEach((text, index) => {
      const edits = new FileEdits(text);
      edits.prepend(';one();', 'one');
      edits.prepend(';two();', 'two');
      expect(edits.apply()).toBe(expected[index]);
    });
  });
});

describe('css guards', () => {
  it('prefixes every selector of every rule, including nested at-rules', () => {
    const guarded = guardSelectors(
      '.a,.b{color:red}\n@media (min-width:1px){.c{color:blue}}\n@keyframes spin{to{x:1}}',
      'html[data-x]',
    );
    expect(guarded).toContain('html[data-x] .a,html[data-x] .b{color:red}');
    expect(guarded).toContain('@media (min-width:1px){html[data-x] .c{color:blue}}');
    expect(guarded).toContain('@keyframes spin{to{x:1}}');
  });

  it('joins a selector that targets the guarded element itself', () => {
    const guarded = guardSelectors(
      'html.platform-linux-desktop .x{color:red}\n.y{color:blue}',
      'html[data-x]',
    );
    expect(guarded).toContain('html[data-x].platform-linux-desktop .x{color:red}');
    expect(guarded).toContain('html[data-x] .y{color:blue}');
  });

  it('refuses an unbalanced stylesheet', () => {
    expect(() => guardSelectors('.a{color:red', 'html')).toThrow(/unclosed block/);
  });
});

describe('pipeline', () => {
  const queue = [
    demoUnit('base'),
    demoUnit('needs-base', { requires: ['base'] }),
    demoUnit('off-by-default', { defaultEnabled: false, experimental: true }),
  ];

  it('selects defaults with dependencies and honours only / skip', () => {
    expect(selectUnits(queue).map((item) => item.id)).toEqual(['base', 'needs-base']);
    expect(selectUnits(queue, { only: ['needs-base'] }).map((item) => item.id)).toEqual([
      'base',
      'needs-base',
    ]);
    expect(selectUnits(queue, { only: ['off-by-default'] }).map((item) => item.id)).toEqual([
      'off-by-default',
    ]);
    expect(() => selectUnits(queue, { skip: ['base'] })).toThrow(/cannot be built without/);
    expect(selectUnits(queue, { skip: ['base', 'needs-base'] }).map((item) => item.id)).toEqual([]);
  });

  it('applies payloads in queue order, wraps them safely and leaves markers', () => {
    const session = sessionWith(writeArchive('pipeline.asar'), selectUnits(queue));
    const result = runPatches(session);
    const after = result.entries[0]!.after;
    expect(result.entries.map((entry) => entry.entry)).toEqual([MAIN]);
    expect(after.startsWith(MAIN_SOURCE)).toBe(true);
    expect(after.indexOf('zcode-patches:base')).toBeLessThan(after.indexOf('zcode-patches:needs-base'));
    expect(after).toContain(
      'begin*/((host, data) => { globalThis.__zcodePatches = data; })({app:Q},{"id":"base"})/*zcode-patches:base:end*/',
    );
    expect(after).toContain('}catch(error){}');
    session.archive.close();
  });

  it('aborts when a unit introduces an undefined name or a syntax error', () => {
    const path = writeArchive('pipeline-broken.asar');
    const undefinedName = sessionWith(path, [
      demoUnit('base', { apply: (ctx) => ctx.appendCode(MAIN, 'notDefinedAnywhere();') }),
    ]);
    expect(() => runPatches(undefinedName)).toThrow(/references names that are not defined/);
    undefinedName.archive.close();
    const badSyntax = sessionWith(path, [
      demoUnit('base', { apply: (ctx) => ctx.appendCode(MAIN, 'let a=1,a=2);') }),
    ]);
    expect(() => runPatches(badSyntax)).toThrow(/does not parse/);
    badSyntax.archive.close();
  });

  it('aborts when a unit changes a file without declaring that target', () => {
    const path = writeArchive('pipeline-undeclared.asar');
    const stray = sessionWith(path, [demoUnit('base', { apply: (ctx) => ctx.appendCode(CSS, 'x') })]);
    expect(() => runPatches(stray)).toThrow(/without declaring it/);
    stray.archive.close();
  });

  it('aborts when the client version is outside the compatibility declaration', () => {
    const path = writeArchive('pipeline-compat.asar');
    const session = sessionWith(path, [demoUnit('base', { compat: ['9.9.9'] })]);
    expect(() => runPatches(session)).toThrow(/was verified on client 9.9.9/);
    session.archive.close();
  });

  it('verifies a sound build and rejects a tampered manifest', () => {
    const source = AsarReader.open(writeArchive('verify-src.asar'));
    const result = runPatches(sessionWith(writeArchive('verify-src-2.asar'), [queue[0]!]));
    const out = join(dir, 'verify-out.asar');
    rebuildArchive(source, new Map([[MAIN, { content: Buffer.from(result.entries[0]!.after) }]]), out);
    const manifest: BuildManifest = {
      schemaVersion: 1,
      tool: 'zcode-patches',
      toolVersion: 'test',
      clientVersion: '1.2.3',
      builtAt: '',
      sourceSha256: '',
      artifactSha256: '',
      units: [{ id: 'base', markers: { [MAIN]: 2 } }],
      entries: [
        { path: MAIN, kind: 'module', sha256: computeIntegrity(Buffer.from(result.entries[0]!.after)).hash },
      ],
    };
    const built = AsarReader.open(out);
    const sound = verifyArchive(built, manifest, source, { deep: false });
    expect(sound.filter((check) => !check.ok)).toEqual([]);
    const tampered: BuildManifest = { ...manifest, units: [{ id: 'base', markers: { [MAIN]: 5 } }] };
    expect(verifyArchive(built, tampered, source, { deep: false }).some((check) => !check.ok)).toBe(true);
    built.close();
    source.close();
  });
});
