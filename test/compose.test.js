import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseJsonc, stripJsonc } from '../src/jsonc.js';
import {
  buildWorkspace,
  checkWorkspace,
  composeLayers,
  composeWorkspace,
  initWorkspace,
  patchGitignoreContent,
  resolveLayerPath,
} from '../src/compose.js';
import { runCli } from '../src/cli.js';
import { diffSettings, parsePlatformScopeKey } from '../src/merge.js';

function makeTempDir(prefix = 'vscode-compose-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(obj, null, 2), 'utf8');
}

test('jsonc: strips line comments, block comments, trailing commas, and BOM', () => {
  const input = `\uFEFF{
    // single line comment with "quotes"
    "url": "https://example.com//not-a-comment", /* inline block */
    "arr": [1, 2, 3,], /* trailing comma before ] */
    "nested": {
      "a": "/* not a comment */",
      "b": "escaped \\"quote\\" here",
    }, // comment after trailing comma
  }`;
  const parsed = parseJsonc(input, 'sample.jsonc');
  assert.deepEqual(parsed, {
    url: 'https://example.com//not-a-comment',
    arr: [1, 2, 3],
    nested: { a: '/* not a comment */', b: 'escaped "quote" here' },
  });
});

test('jsonc: throws SyntaxError on unterminated block comment', () => {
  assert.throws(() => stripJsonc('{ "a": 1 /* unterminated'), SyntaxError);
  assert.throws(() => stripJsonc('{ "a": 1, /* unterminated'), SyntaxError);
});

test('platform scopes: distinguishes OS scopes from VS Code language scopes', () => {
  assert.equal(parsePlatformScopeKey('[windows]'), 'win32');
  assert.equal(parsePlatformScopeKey('[win32]'), 'win32');
  assert.equal(parsePlatformScopeKey('[macos]'), 'darwin');
  assert.equal(parsePlatformScopeKey('[darwin]'), 'darwin');
  assert.equal(parsePlatformScopeKey('[osx]'), 'darwin');
  assert.equal(parsePlatformScopeKey('[linux]'), 'linux');
  assert.equal(parsePlatformScopeKey('[unix]'), 'linux');
  assert.equal(parsePlatformScopeKey('[wsl]'), 'wsl');
  // Language scopes MUST return null so they pass through untouched
  assert.equal(parsePlatformScopeKey('[typescript]'), null);
  assert.equal(parsePlatformScopeKey('[python]'), null);
  assert.equal(parsePlatformScopeKey('[javascriptreact]'), null);
});

test('issue #15909: resolves multi-level extends chain and diamond dependencies once', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, 'shared.json'), {
      'editor.tabSize': 4,
      'files.exclude': { '.git': true, 'node_modules': true },
    });
    writeJson(path.join(dir, 'preset-a.json'), {
      extends: './shared.json',
      'editor.tabSize': 2,
      'files.exclude': { 'dist': true },
    });
    writeJson(path.join(dir, 'preset-b.json'), {
      extends: ['./shared.json'],
      'editor.formatOnSave': true,
    });
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), {
      extends: ['../preset-a.json', '../preset-b.json'],
      'editor.fontSize': 14,
    });

    const composed = composeWorkspace(dir, { platform: 'linux' });
    assert.equal(composed.settings['editor.tabSize'], 2);
    assert.equal(composed.settings['editor.formatOnSave'], true);
    assert.equal(composed.settings['editor.fontSize'], 14);
    assert.deepEqual(composed.settings['files.exclude'], {
      '.git': true,
      node_modules: true,
      dist: true,
    });
    // shared.json appeared only once in resolved graph
    const sharedPath = path.resolve(dir, 'shared.json');
    assert.equal(composed.layers.filter((l) => l === sharedPath).length, 1);
    assert.equal('extends' in composed.settings, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('issue #15909: detects circular extends and reports cycle path', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, '.vscode', 'a.json'), { extends: './b.json' });
    writeJson(path.join(dir, '.vscode', 'b.json'), { extends: './settings.base.json' });
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), { extends: './a.json' });

    assert.throws(() => composeWorkspace(dir), /Circular extends detected/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('issue #5595: applies platform scopes cleanly and lets WSL inherit [linux] before [wsl]', () => {
  const layers = [
    {
      path: 'settings.base.json',
      data: {
        'editor.fontSize': 13,
        '[typescript]': { 'editor.tabSize': 2 },
        '[windows]': { 'terminal.integrated.defaultProfile.windows': 'PowerShell', 'editor.fontSize': 14 },
        '[macos]': { 'editor.fontFamily': 'SF Mono' },
        '[linux]': { 'terminal.integrated.fontSize': 12, 'files.eol': '\n' },
        '[wsl]': { 'terminal.integrated.fontSize': 14 },
      },
    },
  ];

  const win = composeLayers(layers, 'win32');
  assert.equal(win.settings['editor.fontSize'], 14);
  assert.equal(win.settings['terminal.integrated.defaultProfile.windows'], 'PowerShell');
  assert.equal(win.settings['editor.fontFamily'], undefined);
  assert.deepEqual(win.settings['[typescript]'], { 'editor.tabSize': 2 });

  const wsl = composeLayers(layers, 'wsl');
  assert.equal(wsl.settings['files.eol'], '\n'); // inherited from [linux]
  assert.equal(wsl.settings['terminal.integrated.fontSize'], 14); // overridden by [wsl]
  assert.equal(wsl.settings['[windows]'], undefined);
  assert.equal(wsl.settings['[linux]'], undefined);
  assert.equal(wsl.settings['[wsl]'], undefined);
});

test('issue #40233: merges gitignored settings.local.json and profile on top of base', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), {
      'editor.tabSize': 2,
      'editor.fontSize': 13,
      'editor.minimap.enabled': false,
    });
    writeJson(path.join(dir, '.vscode', 'settings.pair.json'), {
      'editor.fontSize': 16,
    });
    writeJson(path.join(dir, '.vscode', 'settings.local.json'), {
      'editor.minimap.enabled': true,
      '[windows]': { 'editor.fontSize': 15 },
    });

    const composed = composeWorkspace(dir, { platform: 'windows', profile: 'pair' });
    assert.equal(composed.settings['editor.tabSize'], 2);
    assert.equal(composed.settings['editor.fontSize'], 15);
    assert.equal(composed.settings['editor.minimap.enabled'], true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('issue #40233: cross-root diamond dedup prevents local extends from clobbering base', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, 'shared.json'), { 'editor.tabSize': 4 });
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), {
      extends: '../shared.json',
      'editor.tabSize': 2,
    });
    writeJson(path.join(dir, '.vscode', 'settings.local.json'), {
      extends: '../shared.json',
      'editor.wordWrap': 'on',
    });

    const composed = composeWorkspace(dir, { platform: 'linux' });
    assert.equal(composed.settings['editor.tabSize'], 2);
    assert.equal(composed.settings['editor.wordWrap'], 'on');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('init migrates existing settings, updates .gitignore idempotently, and builds output', () => {
  const dir = makeTempDir();
  try {
    fs.mkdirSync(path.join(dir, '.vscode'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, '.vscode', 'settings.json'),
      '{\n  // preserved comment\n  "editor.tabSize": 4,\n}\n',
      'utf8'
    );
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/', 'utf8');

    initWorkspace(dir, { platform: 'linux' });
    const base = fs.readFileSync(path.join(dir, '.vscode', 'settings.base.json'), 'utf8');
    assert.match(base, /preserved comment/);
    assert.equal(fs.existsSync(path.join(dir, '.vscode', 'settings.local.json')), true);

    const ignore = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
    assert.equal(ignore, 'node_modules/\n.vscode/settings.local.json\n');

    const check = checkWorkspace(dir, { platform: 'linux' });
    assert.equal(check.ok, true);

    // Calling patchGitignoreContent again is a no-op
    assert.deepEqual(patchGitignoreContent(ignore, '.vscode/settings.local.json'), {
      content: ignore,
      changed: false,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CLI: build, check drift detection, explain provenance, and cross-platform diff', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), {
      'editor.fontSize': 13,
      '[windows]': { 'files.eol': '\r\n' },
      '[linux]': { 'files.eol': '\n' },
    });
    writeJson(path.join(dir, '.vscode', 'settings.local.json'), {
      'editor.fontSize': 15,
    });

    const capture = () => {
      const out = [];
      const err = [];
      return { out, err, io: { out: (m) => out.push(m), err: (m) => err.push(m) } };
    };

    const c1 = capture();
    assert.equal(runCli(['build', dir, '--platform', 'linux'], c1.io), 0);
    assert.equal(runCli(['check', dir, '--platform', 'linux'], c1.io), 0);

    // Drift check catches manual edits
    writeJson(path.join(dir, '.vscode', 'settings.json'), { 'editor.fontSize': 99 });
    const c2 = capture();
    assert.equal(runCli(['check', dir, '--platform', 'linux'], c2.io), 1);

    // Explain shows winning layer
    const c3 = capture();
    assert.equal(runCli(['explain', 'editor.fontSize', dir, '--platform', 'linux', '--json'], c3.io), 0);
    const explained = JSON.parse(c3.out.join('\n'));
    assert.equal(explained.value, 15);
    assert.equal(explained.history.length, 2);

    // Cross-platform diff
    const c4 = capture();
    assert.equal(runCli(['diff', dir, '--from', 'windows', '--to', 'linux', '--json'], c4.io), 0);
    const diffJson = JSON.parse(c4.out.join('\n'));
    assert.equal(diffJson.diff.changed.length, 1);
    assert.equal(diffJson.diff.changed[0].key, 'files.eol');

    // Home path resolution
    assert.equal(resolveLayerPath('~/base.json', dir, '/tmp/home'), path.resolve('/tmp/home', 'base.json'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('security: deepMerge and composeLayers block prototype pollution keys', () => {
  const malicious = JSON.parse('{"__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"safe":1}');
  const res = composeLayers([{ path: 'evil.json', data: malicious }], 'linux');
  assert.equal(({}).polluted, undefined);
  assert.equal(res.settings.safe, 1);
  assert.equal(Object.prototype.hasOwnProperty.call(res.settings, '__proto__'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(res.settings, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(res.settings, 'prototype'), false);

  const d = diffSettings(malicious, { safe: 1 });
  assert.deepEqual(d, { added: [], removed: [], changed: [] });
});


test('platform scope cannot mutate Object.prototype or inject metadata', () => {
  const malicious = JSON.parse('{"[linux]":{"__proto__":{"scopedPolluted":true},"constructor":{"bad":1},"prototype":{"bad":2},"extends":"not-a-setting","safe":1}}');
  try {
    const res = composeLayers([{ path: 'evil.json', data: malicious }], 'linux');
    assert.equal(({}).scopedPolluted, undefined);
    assert.deepEqual(res.settings, {safe: 1});
    assert.equal(res.provenance.has('__proto__'), false);
  } finally { delete Object.prototype.scopedPolluted; }
});

test('unsupported prototype identifiers are not platform aliases', () => {
  assert.equal(parsePlatformScopeKey('[constructor]'), null);
  assert.equal(parsePlatformScopeKey('[__proto__]'), null);
});

test('output cannot overwrite an input layer, including an extended file', () => {
  const dir = makeTempDir();
  try {
    const base = path.join(dir, '.vscode', 'settings.base.json');
    const parent = path.join(dir, 'shared.json');
    writeJson(base, {extends: '../shared.json', 'editor.tabSize': 2});
    writeJson(parent, {'editor.fontSize': 15});
    const originalBase = fs.readFileSync(base, 'utf8');
    const originalParent = fs.readFileSync(parent, 'utf8');
    assert.throws(() => buildWorkspace(dir, {output: base}), /cannot overwrite/);
    assert.throws(() => buildWorkspace(dir, {output: parent}), /cannot overwrite/);
    assert.throws(() => initWorkspace(dir, {output: base}), /cannot overwrite/);
    assert.equal(fs.readFileSync(base, 'utf8'), originalBase);
    assert.equal(fs.readFileSync(parent, 'utf8'), originalParent);
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});

test('identical build preserves output timestamp and check rejects non-object output', () => {
  const dir = makeTempDir();
  try {
    writeJson(path.join(dir, '.vscode', 'settings.base.json'), {});
    const result = buildWorkspace(dir);
    const file = result.paths.outputPath;
    fs.utimesSync(file, new Date(0), new Date(0));
    const mtime = fs.statSync(file).mtimeMs;
    buildWorkspace(dir);
    assert.equal(fs.statSync(file).mtimeMs, mtime);
    fs.writeFileSync(file, '[]');
    assert.equal(checkWorkspace(dir).reason, 'invalid-output');
  } finally { fs.rmSync(dir, {recursive: true, force: true}); }
});
