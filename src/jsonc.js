// Single-pass charCode JSONC stripper (comments + trailing commas).
// Zero regexes, O(N) time, slice-coalesced output to avoid per-char allocations.

const CC_SLASH = 47;   // /
const CC_STAR = 42;    // *
const CC_QUOTE = 34;   // "
const CC_BSLASH = 92;  // \
const CC_COMMA = 44;   // ,
const CC_LF = 10;      // \n
const CC_CR = 13;      // \r
const CC_SPACE = 32;   // ' '
const CC_TAB = 9;      // \t
const CC_RBRACE = 125; // }
const CC_RBRACK = 93;  // ]

/**
 * Strip `//` line comments, `/* *\/` block comments, and trailing commas
 * from a JSONC string while preserving strings and exact line structure.
 * Throws SyntaxError on unterminated block comment.
 */
export function stripJsonc(input) {
  const len = input.length;
  // Strip UTF-8 BOM if present
  let i = len > 0 && input.charCodeAt(0) === 0xfeff ? 1 : 0;
  // Fast path: no slash or comma in input -> return verbatim (slice only if BOM stripped)
  if (input.indexOf('/', i) === -1 && input.indexOf(',', i) === -1) {
    return i === 0 ? input : input.slice(i);
  }
  let start = i;
  const chunks = [];

  while (i < len) {
    const ch = input.charCodeAt(i);

    if (ch === CC_QUOTE) {
      i++;
      while (i < len) {
        const sc = input.charCodeAt(i);
        if (sc === CC_BSLASH) {
          i += 2;
        } else if (sc === CC_QUOTE) {
          i++;
          break;
        } else {
          i++;
        }
      }
      continue;
    }

    if (ch === CC_SLASH && i + 1 < len) {
      const next = input.charCodeAt(i + 1);
      if (next === CC_SLASH) {
        if (i > start) chunks.push(input.slice(start, i));
        i = input.indexOf('\n', i + 2);
        if (i === -1) {
          start = len;
          break;
        }
        start = i;
        continue;
      }
      if (next === CC_STAR) {
        if (i > start) chunks.push(input.slice(start, i));
        const end = input.indexOf('*/', i + 2);
        if (end === -1) {
          throw new SyntaxError(`Unterminated block comment at offset ${i}`);
        }
        i = end + 2;
        start = i;
        continue;
      }
    }

    if (ch === CC_COMMA) {
      // Peek past whitespace and comments to check for closing } or ]
      let j = i + 1;
      while (j < len) {
        const pc = input.charCodeAt(j);
        if (pc === CC_SPACE || pc === CC_TAB || pc === CC_LF || pc === CC_CR) {
          j++;
          continue;
        }
        if (pc === CC_SLASH && j + 1 < len) {
          const pn = input.charCodeAt(j + 1);
          if (pn === CC_SLASH) {
            const nl = input.indexOf('\n', j + 2);
            if (nl === -1) {
              j = len;
              break;
            }
            j = nl + 1;
            continue;
          }
          if (pn === CC_STAR) {
            const end = input.indexOf('*/', j + 2);
            if (end === -1) break;
            j = end + 2;
            continue;
          }
        }
        break;
      }
      if (j < len && (input.charCodeAt(j) === CC_RBRACE || input.charCodeAt(j) === CC_RBRACK)) {
        if (i > start) chunks.push(input.slice(start, i));
        start = i + 1;
      }
      i++;
      continue;
    }

    i++;
  }

  if (chunks.length === 0) return start === 0 ? input : input.slice(start);
  if (len > start) chunks.push(input.slice(start, len));
  return chunks.join('');
}

/**
 * Parse a JSONC string into a JS value with optional filename context on errors.
 */
export function parseJsonc(input, filename = '<input>') {
  try {
    return JSON.parse(stripJsonc(input));
  } catch (err) {
    throw new SyntaxError(`Invalid JSONC in ${filename}: ${err.message}`);
  }
}
