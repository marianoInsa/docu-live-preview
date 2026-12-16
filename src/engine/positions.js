function normalizeSource(source) {
  return String(source ?? '').replace(/\r\n?/g, '\n');
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\r') {
      if (text[i + 1] === '\n') i += 1;
      starts.push(i + 1);
    } else if (text[i] === '\n') {
      starts.push(i + 1);
    }
  }
  return starts;
}

/**
 * @param {number[]} starts
 * @param {number} target
 * @param {string | null} file
 * @returns {{ file: string | null, line: number, column: number }}
 */
function locationFromStarts(starts, target, file) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (starts[mid] <= target) low = mid;
    else high = mid - 1;
  }
  return { file, line: low + 1, column: target - starts[low] + 1 };
}

/**
 * @param {string} source
 * @param {number} offset
 * @param {string | null} [file]
 * @returns {{ file: string | null, line: number, column: number }}
 */
export function offsetToLocation(source, offset, file = null) {
  const text = typeof source === 'string' ? source : '';
  const target = Math.max(0, Math.min(Number.isFinite(offset) ? offset : 0, text.length));
  return locationFromStarts(lineStarts(text), target, file);
}

/**
 * Finds a token whose raw text has container prefixes (list indentation,
 * blockquote markers) stripped from each line by Marked.
 * @param {string} normalized
 * @param {string} raw
 * @param {{ cursor: number, windowStart: number, windowEnd: number }} state
 * @param {number[]} starts
 * @returns {{ start: number, end: number } | null}
 */
function findPrefixedRange(normalized, raw, state, starts) {
  const rawLines = raw.split('\n');
  if (!rawLines[0]) return null;
  const lines = starts.map((start, index) => {
    const end = index + 1 < starts.length ? starts[index + 1] - 1 : normalized.length;
    return { start, end, text: normalized.slice(start, end) };
  });

  for (let i = 0; i < lines.length; i += 1) {
    const first = lines[i];
    if (!first.text.endsWith(rawLines[0])) continue;
    let last = first;
    let matched = true;
    for (let offset = 1; offset < rawLines.length; offset += 1) {
      const line = lines[i + offset];
      if (!line || !line.text.endsWith(rawLines[offset])) {
        matched = false;
        break;
      }
      last = line;
    }
    if (!matched) continue;
    const start = first.end - rawLines[0].length;
    if (start < state.cursor || start < state.windowStart || last.end > state.windowEnd) {
      continue;
    }
    return { start, end: last.end };
  }
  return null;
}

/**
 * Maps each token in a Marked token tree to its 1-based source location.
 * @param {any[]} tokens
 * @param {string} source
 * @param {string | null} [file]
 * @returns {WeakMap<object, { file: string | null, line: number, column: number }>}
 */
export function mapTokenLocations(tokens, source, file = null) {
  const normalized = normalizeSource(source);
  const starts = lineStarts(normalized);
  const locations = new WeakMap();
  const rootLocation = locationFromStarts(starts, 0, file);

  /**
   * @param {any} token
   * @param {{ cursor: number, windowStart: number, windowEnd: number }} state
   * @param {{ file: string | null, line: number, column: number }} fallbackLocation
   */
  function walkToken(token, state, fallbackLocation) {
    if (!token || typeof token !== 'object') return;

    const raw = typeof token.raw === 'string' ? normalizeSource(token.raw) : '';
    let start = -1;
    let end = -1;
    if (raw) {
      const index = normalized.indexOf(raw, state.cursor);
      if (
        index !== -1
        && index >= state.windowStart
        && index < state.windowEnd
        && index + raw.length <= state.windowEnd
      ) {
        start = index;
        end = index + raw.length;
        state.cursor = end;
      } else if (token.type === 'code') {
        const prefixed = findPrefixedRange(normalized, raw, state, starts);
        if (prefixed) {
          start = prefixed.start;
          end = prefixed.end;
          state.cursor = end;
        }
      }
    }

    const location = start === -1 ? fallbackLocation : locationFromStarts(starts, start, file);
    locations.set(token, location);

    const childState = start === -1
      ? { cursor: state.cursor, windowStart: state.windowStart, windowEnd: state.windowEnd }
      : { cursor: start, windowStart: start, windowEnd: end };

    if (Array.isArray(token.tokens)) walkTokens(token.tokens, childState, location);
    if (Array.isArray(token.items)) walkTokens(token.items, childState, location);
    if (Array.isArray(token.header)) walkTokens(token.header, childState, location);
    if (Array.isArray(token.rows)) {
      for (const row of token.rows) {
        if (Array.isArray(row)) walkTokens(row, childState, location);
      }
    }
    if (start === -1) state.cursor = Math.max(state.cursor, childState.cursor);
  }

  /**
   * @param {any[]} list
   * @param {{ cursor: number, windowStart: number, windowEnd: number }} state
   * @param {{ file: string | null, line: number, column: number }} fallbackLocation
   */
  function walkTokens(list, state, fallbackLocation) {
    for (const token of list) walkToken(token, state, fallbackLocation);
  }

  walkTokens(
    Array.isArray(tokens) ? tokens : [],
    { cursor: 0, windowStart: 0, windowEnd: normalized.length },
    rootLocation,
  );
  return locations;
}
