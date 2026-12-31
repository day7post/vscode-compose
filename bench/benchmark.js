// Performance benchmark (Rule #8 Gate 1):
// Compares naive regex-based JSONC stripping & JSON-clone merge vs single-pass charCode slicer & direct clone.

import { performance } from 'node:perf_hooks';
import { stripJsonc } from '../src/jsonc.js';
import { composeLayers } from '../src/compose.js';

function naiveStripJsonc(input) {
  // Naive multi-pass regex stripper (rebuilds string multiple times per pass)
  return input
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/,\s*([}\]])/g, '$1');
}

function naiveCompose(layers) {
  let out = {};
  for (const layer of layers) {
    for (const [k, v] of Object.entries(layer.data)) {
      if (k === 'extends' || k.startsWith('[windows]') || k.startsWith('[macos]') || k.startsWith('[linux]')) continue;
      out = JSON.parse(JSON.stringify({ ...out, [k]: v })); // O(N^2) classic config-merger mistake
    }
  }
  return out;
}

// Build realistic 500-key JSONC config
const lines = ['{', '  // Header comment'];
for (let i = 0; i < 500; i++) {
  lines.push(`  "ext.setting.${i}": { "enabled": true, "value": ${i}, }, // inline comment ${i}`);
}
lines.push('  "last.key": true,', '}');
const bigJsonc = lines.join('\n');

const bigLayers = [
  {
    path: 'base.json',
    data: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`key.${i}`, { a: i, b: true }])),
  },
  {
    path: 'local.json',
    data: { '[linux]': { 'key.10': { a: 999 } }, 'key.42': { a: 42 } },
  },
];

// Warmup
stripJsonc(bigJsonc);
naiveStripJsonc(bigJsonc);
composeLayers(bigLayers, 'linux');
naiveCompose(bigLayers);

const ITERS_JSONC = 100;
const t0 = performance.now();
for (let i = 0; i < ITERS_JSONC; i++) naiveStripJsonc(bigJsonc);
const tNaiveJsonc = performance.now() - t0;

const t1 = performance.now();
for (let i = 0; i < ITERS_JSONC; i++) stripJsonc(bigJsonc);
const tFastJsonc = performance.now() - t1;

const ITERS_MERGE = 30;
const t2 = performance.now();
for (let i = 0; i < ITERS_MERGE; i++) naiveCompose(bigLayers);
const tNaiveMerge = performance.now() - t2;

const t3 = performance.now();
for (let i = 0; i < ITERS_MERGE; i++) composeLayers(bigLayers, 'linux');
const tFastMerge = performance.now() - t3;

console.log(`JSONC strip (${ITERS_JSONC}x, 500 keys): naive=${tNaiveJsonc.toFixed(2)}ms | fast=${tFastJsonc.toFixed(2)}ms | speedup=${(tNaiveJsonc / tFastJsonc).toFixed(1)}x`);
console.log(`Compose merge (${ITERS_MERGE}x, 500 keys): naive=${tNaiveMerge.toFixed(2)}ms | fast=${tFastMerge.toFixed(2)}ms | speedup=${(tNaiveMerge / tFastMerge).toFixed(1)}x`);
