# vscode-compose

[简体中文](./README.zh-CN.md)

> Zero-dependency CLI & library that solves **VS Code's 3 oldest settings pain points** (4,830+ combined 👍 reactions, open for 9–10 years) in one tiny tool — works with VS Code, Cursor, Windsurf, VSCodium, and any `.vscode/settings.json` editor.

[![CI](https://github.com/day7post/vscode-compose/actions/workflows/ci.yml/badge.svg)](https://github.com/day7post/vscode-compose/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](#)
[![Node >= 18](https://img.shields.io/badge/node-%3E%3D18-informational.svg)](#)

## The 3 Decade-Old Problems It Solves

| GitHub Issue | Age | Reactions | What's Missing in VS Code | How `vscode-compose` Solves It |
| :--- | :--- | :--- | :--- | :--- |
| [microsoft/vscode#15909](https://github.com/microsoft/vscode/issues/15909) | Open since **2016** | **1,741 👍** | Extend from other settings files | Multi-level `extends` chains with relative & `~/` paths, diamond dedup, and cycle detection |
| [microsoft/vscode#5595](https://github.com/microsoft/vscode/issues/5595) | Open since **2016** | **1,609 👍** | Scope settings by OS / platform | Declarative `[windows]`, `[macos]`, `[linux]`, `[wsl]` blocks (WSL inherits `[linux]` first) |
| [microsoft/vscode#40233](https://github.com/microsoft/vscode/issues/40233) | Open since **2017** | **1,480 👍** | Gitignored local workspace overrides | Automatic `.vscode/settings.local.json` + optional `--profile` layered over committed team base |

## Quick Start

```bash
# Run without installing (or install globally via npm i -g vscode-compose)
node bin/vscode-compose.js init

# Or inspect / rebuild anytime
vscode-compose build
vscode-compose check                # exit 1 if drifted (ideal for CI & git hooks)
vscode-compose diff --from windows --to linux
vscode-compose explain editor.fontSize
vscode-compose watch                # live rebuild on layer changes
```

`init` is **non-destructive**: it migrates your existing `.vscode/settings.json` (preserving comments!) to `.vscode/settings.base.json`, creates a template `.vscode/settings.local.json`, idempotently adds `.vscode/settings.local.json` to `.gitignore`, and generates your composed `.vscode/settings.json`.

## Example Configuration

`.vscode/settings.base.json` *(commit this file)*:
```jsonc
{
  // Shared team/personal presets (#15909)
  "extends": ["~/dotfiles/vscode-base.json", "../shared/vscode.json"],

  "editor.tabSize": 2,
  "editor.fontSize": 13,

  // Language scopes pass through untouched to VS Code
  "[typescript]": {
    "editor.defaultFormatter": "esbenp.prettier-vscode"
  },

  // OS-scoped overrides (#5595) — flattened & stripped from emitted output
  "[windows]": {
    "terminal.integrated.defaultProfile.windows": "PowerShell",
    "files.eol": "\r\n"
  },
  "[macos]": {
    "editor.fontFamily": "SF Mono, Menlo, monospace"
  },
  "[linux]": {
    "files.eol": "\n"
  },
  "[wsl]": {
    "terminal.integrated.fontSize": 14
  }
}
```

`.vscode/settings.local.json` *(gitignored personal overrides — #40233)*:
```jsonc
{
  "editor.fontSize": 15,
  "editor.minimap.enabled": true
}
```

### Layer Precedence (lowest → highest)
1. Transitive `extends` dependencies (topological post-order, diamond-deduplicated)
2. `.vscode/settings.base.json`
3. `.vscode/settings.<profile>.json` (when `--profile <name>` is passed)
4. `.vscode/settings.local.json` (gitignored)

Within each layer, base keys are applied first, then matching `[platform]` scope overrides (on WSL, `[linux]` runs before `[wsl]`).

## CLI Reference

```text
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
```

## Programmatic API

```js
import { composeWorkspace, buildWorkspace, checkWorkspace } from 'vscode-compose';

const { platform, settings, provenance, layers } = composeWorkspace(process.cwd(), {
  platform: 'linux',
  profile: 'pair',
});
```

## Security & Reliability Guarantees

- **Zero runtime dependencies** — tiny footprint, no supply-chain bloat.
- **Native JSONC parser** — handles `//` comments, `/* */` blocks, trailing commas, UTF-8 BOM, and preserves comment-like substrings inside URLs/strings.
- **Prototype-pollution safe** — `__proto__`, `constructor`, and `prototype` keys are blocked across merging, cloning, and diffing.
- **Atomic writes** — writes to a temp file and renames so `.vscode/settings.json` is never left half-written.
- **Property-tested invariants** — seeded generative tests verify JSONC fidelity, zero platform/meta-key leaks, idempotence, provenance completeness, diff symmetry, and cross-root diamond deduplication.

## Benchmark

Measured on Node 24 (`npm run bench`):

| Workload | Naive Baseline | `vscode-compose` | Speedup |
| :--- | :--- | :--- | :--- |
| Compose merge (30×, 500 keys) | `1,861.65 ms` | **`15.23 ms`** | **122.2×** |
| JSONC strip (100×, 500 keys, string-safe) | `7.72 ms` *(regex, corrupts URLs)* | **`15.49 ms`** *(exact state machine)* | ~0.15 ms / file |

## Tests

```bash
npm test
```

15 test suites covering unit tests, CLI integration, security checks, and 1,000+ randomized property-based & invariant checks.

## License

MIT © [day7post](https://github.com/day7post)

### Safety details

The generated output must not overwrite any active input layer (including a transitive `extends` file). Unchanged builds avoid rewriting the file. Prototype-related keys are filtered in platform scopes as well as top-level settings. The generated file contains local overrides: review before committing it, even if `settings.local.json` itself is ignored.
