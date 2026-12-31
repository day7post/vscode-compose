// Property-based tests & implicit-invariant counterexample search (Rule #8 Gates 3 & 4).
// Uses a deterministic mulberry32 PRNG so failures are 100% reproducible.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseJsonc } from '../src/jsonc.js';
import { composeLayers, patchGitignoreContent } from '../src/compose.js';
import { diffSettings, valuesEqual } from '../src/merge.js';

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const KEYS = ['editor.tabSize', 'editor.fontSize', 'files.autoSave', 'files.exclude', 'search.exclude', '[typescript]', '[python]', 'workbench.colorTheme'];
const PLATFORM_SCOPE_KEYS = ['[windows]', '[win32]', '[macos]', '[darwin]', '[osx]', '[linux]', '[unix]', '[wsl]'];
const PLATFORMS = ['win32', 'darwin', 'linux', 'wsl'];

function randItem(rng, arr) {
  return arr[Math.floor(rng() * arr.length)];
}

function randValue(rng, depth = 0) {
  const pick = rng();
  if (depth >= 2 || pick < 0.25) return Math.floor(rng() * 100);
  if (pick < 0.45) return rng() < 0.5;
  if (pick < 0.65) return `str_${rng() < 0.3 ? '// /* , */ ' : ''}${Math.floor(rng() * 1000)}`;
  if (pick < 0.8) return [Math.floor(rng() * 10), 'x'];
  const obj = {};
  const n = 1 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) obj[`k${Math.floor(rng() * 5)}`] = randValue(rng, depth + 1);
  return obj;
}

function randLayer(rng) {
  const data = {};
  const n = 1 + Math.floor(rng() * 6);
  for (let i = 0; i < n; i++) {
    data[randItem(rng, KEYS)] = randValue(rng);
  }
  if (rng() < 0.5) data.extends = './fake-parent.json';
  if (rng() < 0.7) {
    const pk = randItem(rng, PLATFORM_SCOPE_KEYS);
    data[pk] = { [randItem(rng, KEYS)]: randValue(rng) };
  }
  return data;
}

test('property (300 trials): JSONC parser agrees with JSON.parse with random comments and trailing commas', () => {
  const rng = mulberry32(0x5eed1234);
  for (let i = 0; i < 300; i++) {
    const obj = randLayer(rng);
    let raw = JSON.stringify(obj, null, 2);
    // Inject trailing commas before } and ]
    raw = raw.replace(/\n(\s*[\]}])/g, (m, p1) => (rng() < 0.5 ? `,\n${p1}` : m));
    // Inject single-line comment after opening brace and block comment before closing
    raw = raw.replace('{', '{\n  // injected comment //\n');
    raw = raw.replace(/}$/, '  /* injected block */\n}');
    const parsed = parseJsonc(raw, `trial-${i}.jsonc`);
    assert.equal(valuesEqual(parsed, obj), true, `Mismatch on trial ${i}`);
  }
});

test('invariant (300 trials): no platform scope or extends key ever leaks into composed output', () => {
  const rng = mulberry32(0xdeadbeef);
  for (let i = 0; i < 300; i++) {
    const layerCount = 1 + Math.floor(rng() * 4);
    const layers = Array.from({ length: layerCount }, (_, idx) => ({
      path: `layer-${idx}.json`,
      data: randLayer(rng),
    }));
    const platform = randItem(rng, PLATFORMS);
    const snapshot = JSON.stringify(layers);
    const res = composeLayers(layers, platform);

    // Immutability invariant: inputs untouched
    assert.equal(JSON.stringify(layers), snapshot);

    // No meta/platform key leak invariant
    assert.equal(Object.prototype.hasOwnProperty.call(res.settings, 'extends'), false);
    for (const pk of PLATFORM_SCOPE_KEYS) {
      assert.equal(Object.prototype.hasOwnProperty.call(res.settings, pk), false, `Leaked ${pk}`);
    }

    // Provenance completeness invariant: every emitted key has >= 1 history entry
    for (const key of Object.keys(res.settings)) {
      const hist = res.provenance.get(key);
      assert.ok(hist && hist.length >= 1, `Missing provenance for ${key}`);
    }
  }
});

test('invariant (200 trials): self-composition idempotence and diffSettings symmetry', () => {
  const rng = mulberry32(0xc0ffee42);
  for (let i = 0; i < 200; i++) {
    const a = randLayer(rng);
    const b = randLayer(rng);
    const platform = randItem(rng, PLATFORMS);

    const once = composeLayers([{ path: 'a.json', data: a }], platform).settings;
    const twice = composeLayers([{ path: 'a.json', data: a }, { path: 'a.json', data: a }], platform).settings;
    assert.equal(valuesEqual(once, twice), true, `Idempotence violated on trial ${i}`);

    // diffSettings(x, x) is always empty
    const selfDiff = diffSettings(once, once);
    assert.equal(selfDiff.added.length + selfDiff.removed.length + selfDiff.changed.length, 0);

    // diffSettings symmetry: added(a->b) == removed(b->a), changed count matches
    const dAB = diffSettings(a, b);
    const dBA = diffSettings(b, a);
    assert.deepEqual(
      dAB.added.map((x) => x.key),
      dBA.removed.map((x) => x.key)
    );
    assert.deepEqual(
      dAB.removed.map((x) => x.key),
      dBA.added.map((x) => x.key)
    );
    assert.deepEqual(
      dAB.changed.map((x) => x.key),
      dBA.changed.map((x) => x.key)
    );
  }
});

test('invariant (200 trials): patchGitignoreContent is always idempotent', () => {
  const rng = mulberry32(0x12345678);
  const linesPool = ['node_modules/', 'dist/', '.env', '.vscode/settings.local.json', 'coverage/', ''];
  for (let i = 0; i < 200; i++) {
    const count = Math.floor(rng() * 6);
    const sep = rng() < 0.5 ? '\n' : '\r\n';
    const initial = Array.from({ length: count }, () => randItem(rng, linesPool)).join(sep);
    const first = patchGitignoreContent(initial, '.vscode/settings.local.json');
    const second = patchGitignoreContent(first.content, '.vscode/settings.local.json');
    assert.equal(second.changed, false);
    assert.equal(second.content, first.content);
    assert.ok(first.content.split(/\r?\n/).some((l) => l.trim() === '.vscode/settings.local.json'));
  }
});
