// Platform scope normalization, prototype-safe deep merge, and structural diff.

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const isSafeSettingKey = (key) => !FORBIDDEN_KEYS.has(key) && key !== 'extends';

export const PLATFORM_ALIASES = Object.freeze({
  windows: 'win32',
  win32: 'win32',
  win: 'win32',
  macos: 'darwin',
  mac: 'darwin',
  osx: 'darwin',
  darwin: 'darwin',
  linux: 'linux',
  unix: 'linux',
  wsl: 'wsl',
});

export const RESERVED_META_KEYS = new Set(['extends']);

export function normalizePlatform(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase();
  return Object.hasOwn(PLATFORM_ALIASES, key) ? PLATFORM_ALIASES[key] : null;
}

/**
 * If key is a platform scope like "[windows]", "[darwin]", "[linux]", "[wsl]",
 * return the canonical platform name; otherwise return null.
 * Non-platform VS Code language scopes like "[typescript]" return null.
 */
export function parsePlatformScopeKey(key) {
  if (typeof key !== 'string' || key.length < 4) return null;
  if (key.charCodeAt(0) !== 91 || key.charCodeAt(key.length - 1) !== 93) return null;
  return normalizePlatform(key.slice(1, -1));
}

export function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Prototype-safe deep clone for JSON-compatible values.
 */
export function cloneValue(val) {
  if (Array.isArray(val)) return val.map(cloneValue);
  if (isPlainObject(val)) {
    const out = {};
    for (const k of Object.keys(val)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = cloneValue(val[k]);
    }
    return out;
  }
  return val;
}

/**
 * Deep merge `source` onto `target` in place.
 * Plain objects recurse; arrays and primitives replace.
 * Forbidden prototype-pollution keys are silently skipped.
 */
export function deepMergeInto(target, source) {
  if (!isPlainObject(source)) return target;
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    const sv = source[key];
    const tv = target[key];
    if (isPlainObject(sv) && isPlainObject(tv)) {
      deepMergeInto(tv, sv);
    } else {
      target[key] = cloneValue(sv);
    }
  }
  return target;
}

/**
 * Split a layer object into:
 *  - base: all non-meta, non-platform keys
 *  - scoped: array of { scopeKey, value } matching `platform`
 */
export function extractLayerForPlatform(layer, platform) {
  const base = {};
  const scoped = [];
  if (!isPlainObject(layer)) return { base, scoped };

  for (const key of Object.keys(layer)) {
    if (FORBIDDEN_KEYS.has(key) || RESERVED_META_KEYS.has(key)) continue;
    const scopePlatform = parsePlatformScopeKey(key);
    if (scopePlatform !== null) {
      // WSL also inherits [linux] / [unix] scopes before [wsl] overrides them
      if (scopePlatform === platform || (platform === 'wsl' && scopePlatform === 'linux')) {
        if (isPlainObject(layer[key])) {
          scoped.push({ scopeKey: key, platform: scopePlatform, value: layer[key] });
        }
      }
      continue;
    }
    base[key] = layer[key];
  }

  // Ensure [linux] always runs before [wsl] when active platform is wsl
  if (platform === 'wsl' && scoped.length > 1) {
    scoped.sort((a, b) => (a.platform === b.platform ? 0 : a.platform === 'linux' ? -1 : 1));
  }

  return { base, scoped };
}

export function valuesEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!valuesEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    for (let i = 0; i < ka.length; i++) {
      const k = ka[i];
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!valuesEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

/**
 * Shallow top-level key diff suitable for VS Code settings objects.
 * Returns { added, removed, changed } sorted by key.
 */
export function diffSettings(before, after) {
  const b = isPlainObject(before) ? before : {};
  const a = isPlainObject(after) ? after : {};
  const added = [];
  const removed = [];
  const changed = [];

  for (const key of Object.keys(a)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(b, key)) {
      added.push({ key, after: a[key] });
    } else if (!valuesEqual(b[key], a[key])) {
      changed.push({ key, before: b[key], after: a[key] });
    }
  }
  for (const key of Object.keys(b)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(a, key)) {
      removed.push({ key, before: b[key] });
    }
  }

  const byKey = (x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0);
  added.sort(byKey);
  removed.sort(byKey);
  changed.sort(byKey);
  return { added, removed, changed };
}
