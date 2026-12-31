// Zero-dependency CLI for vscode-compose.

import fs from 'node:fs';
import path from 'node:path';
import {
  buildWorkspace,
  checkWorkspace,
  composeWorkspace,
  initWorkspace,
} from './compose.js';
import { diffSettings } from './merge.js';

const HELP = `vscode-compose — Compose .vscode/settings.json with extends (#15909),
platform scopes (#5595), and gitignored local overrides (#40233).

Usage:
  vscode-compose [command] [dir] [options]

Commands:
  build [dir]          Compose layers into .vscode/settings.json (default)
  init [dir]           Migrate existing settings, scaffold local overrides, update .gitignore
  check [dir]          Exit 1 if .vscode/settings.json is out of sync (great for CI)
  diff [dir]           Show key-level diff vs disk (or --from <p> --to <p> across platforms)
  explain <key> [dir]  Show which layer and scope won for a specific setting key
  watch [dir]          Watch layer files and rebuild on change

Options:
  --platform <name>    Override active platform (windows, macos, linux, wsl)
  --profile <name>     Include .vscode/settings.<name>.json before local overrides
  --config <path>      Custom base file path (default: .vscode/settings.base.json)
  --output <path>      Custom output path (default: .vscode/settings.json)
  --from <platform>    Source platform for "diff"
  --to <platform>      Target platform for "diff"
  --no-header          Omit generated header comment
  --json               Emit machine-readable JSON output
  -h, --help           Show this help message
  -v, --version        Show version
`;

export function parseArgs(argv) {
  const positionals = [];
  const flags = { header: true, json: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') flags.help = true;
    else if (arg === '-v' || arg === '--version') flags.version = true;
    else if (arg === '--no-header') flags.header = false;
    else if (arg === '--json') flags.json = true;
    else if (arg === '--platform' || arg === '--profile' || arg === '--config' || arg === '--output' || arg === '--from' || arg === '--to') {
      const next = argv[++i];
      if (!next) throw new Error(`Missing value for flag ${arg}`);
      flags[arg.slice(2)] = next;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown flag: ${arg}`);
    } else {
      positionals.push(arg);
    }
  }

  return { positionals, flags };
}

function formatDiff(diff, label = '') {
  const lines = [];
  if (label) lines.push(label);
  for (const a of diff.added) lines.push(`+ ${a.key}: ${JSON.stringify(a.after)}`);
  for (const r of diff.removed) lines.push(`- ${r.key}: ${JSON.stringify(r.before)}`);
  for (const c of diff.changed) lines.push(`~ ${c.key}: ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`);
  return lines.length ? lines.join('\n') : 'No differences.';
}

function getVersion() {
  const pkgUrl = new URL('../package.json', import.meta.url);
  return JSON.parse(fs.readFileSync(pkgUrl, 'utf8')).version;
}

export function runCli(argv = process.argv.slice(2), io = { out: console.log, err: console.error }) {
  try {
    const { positionals, flags } = parseArgs(argv);
    if (flags.help) {
      io.out(HELP.trimEnd());
      return 0;
    }
    if (flags.version) {
      io.out(getVersion());
      return 0;
    }

    const cmd = positionals[0] ?? 'build';

    if (cmd === 'init') {
      const dir = positionals[1] ?? process.cwd();
      const res = initWorkspace(dir, flags);
      if (flags.json) io.out(JSON.stringify({ actions: res.actions, platform: res.built.platform, output: res.built.paths.outputPath }, null, 2));
      else res.actions.forEach((a) => io.out(`✓ ${a}`));
      return 0;
    }

    if (cmd === 'build') {
      const dir = positionals[1] ?? process.cwd();
      const res = buildWorkspace(dir, flags);
      if (flags.json) io.out(JSON.stringify({ platform: res.platform, layers: res.layers, output: res.paths.outputPath, keys: Object.keys(res.settings).length }, null, 2));
      else io.out(`✓ Composed ${Object.keys(res.settings).length} keys from ${res.layers.length} layer(s) [${res.platform}] -> ${path.relative(dir, res.paths.outputPath) || res.paths.outputPath}`);
      return 0;
    }

    if (cmd === 'check') {
      const dir = positionals[1] ?? process.cwd();
      const res = checkWorkspace(dir, flags);
      if (flags.json) io.out(JSON.stringify({ ok: res.ok, reason: res.reason, diff: res.diff }, null, 2));
      else if (res.ok) io.out(`✓ Up to date [${res.composed.platform}]`);
      else io.err(`✗ Out of sync (${res.reason}):\n${formatDiff(res.diff)}`);
      return res.ok ? 0 : 1;
    }

    if (cmd === 'diff') {
      const dir = positionals[1] ?? process.cwd();
      if (flags.from && flags.to) {
        const a = composeWorkspace(dir, { ...flags, platform: flags.from });
        const b = composeWorkspace(dir, { ...flags, platform: flags.to });
        const diff = diffSettings(a.settings, b.settings);
        if (flags.json) io.out(JSON.stringify({ from: a.platform, to: b.platform, diff }, null, 2));
        else io.out(formatDiff(diff, `Diff ${a.platform} -> ${b.platform}:`));
        return 0;
      }
      const res = checkWorkspace(dir, flags);
      if (flags.json) io.out(JSON.stringify({ ok: res.ok, diff: res.diff }, null, 2));
      else io.out(formatDiff(res.diff));
      return 0;
    }

    if (cmd === 'explain') {
      const key = positionals[1];
      if (!key) throw new Error('Usage: vscode-compose explain <setting.key> [dir]');
      const dir = positionals[2] ?? process.cwd();
      const res = composeWorkspace(dir, flags);
      const history = res.provenance.get(key);
      if (!history) {
        if (flags.json) io.out(JSON.stringify({ key, found: false }, null, 2));
        else io.err(`Key "${key}" is not defined in any active layer [${res.platform}].`);
        return 1;
      }
      const finalValue = res.settings[key];
      if (flags.json) {
        io.out(JSON.stringify({ key, found: true, platform: res.platform, value: finalValue, history }, null, 2));
      } else {
        io.out(`${key} = ${JSON.stringify(finalValue)}  [${res.platform}]`);
        history.forEach((h, i) => {
          const marker = i === history.length - 1 ? '→' : ' ';
          const scope = h.scope ? ` ${h.scope}` : '';
          io.out(`  ${marker} ${path.relative(dir, h.source) || h.source}${scope} = ${JSON.stringify(h.value)}`);
        });
      }
      return 0;
    }

    if (cmd === 'watch') {
      const dir = positionals[1] ?? process.cwd();
      const initial = buildWorkspace(dir, flags);
      io.out(`Watching ${initial.layers.length} layer(s) [${initial.platform}]... (Ctrl+C to stop)`);
      const watchers = [];
      let timer = null;
      const rebuild = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          try {
            const res = buildWorkspace(dir, flags);
            io.out(`✓ Rebuilt ${Object.keys(res.settings).length} keys [${res.platform}]`);
          } catch (err) {
            io.err(`✗ Rebuild failed: ${err.message}`);
          }
        }, 80);
      };
      const watchTargets = new Set([initial.paths.vscodeDir, ...initial.layers.map((l) => path.dirname(l))]);
      for (const target of watchTargets) {
        if (fs.existsSync(target)) {
          watchers.push(fs.watch(target, (_evt, fname) => {
            if (fname && fname.endsWith('.json') && fname !== path.basename(initial.paths.outputPath)) {
              rebuild();
            }
          }));
        }
      }
      process.on('SIGINT', () => {
        watchers.forEach((w) => w.close());
        process.exit(0);
      });
      return 0;
    }

    throw new Error(`Unknown command: ${cmd}. Run "vscode-compose --help".`);
  } catch (err) {
    io.err(`Error: ${err.message}`);
    return 1;
  }
}
