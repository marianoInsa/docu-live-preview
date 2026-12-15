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
 * @param {string} source
 * @param {number} offset
 * @param {string | null} [file]
 * @returns {{ file: string | null, line: number, column: number }}
 */
export function offsetToLocation(source, offset, file = null) {
  const text = typeof source === 'string' ? source : '';
  const target = Math.max(0, Math.min(Number.isFinite(offset) ? offset : 0, text.length));
  const starts = lineStarts(text);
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
 * Maps each token in a Marked token tree to its 1-based source location.
 * @param {any[]} tokens
 * @param {string} source
 * @param {string | null} [file]
 * @returns {WeakMap<object, { file: string | null, line: number, column: number }>}
 */
export function mapTokenLocations(tokens, source, file = null) {
  const normalized = normalizeSource(source);
  const locations = new WeakMap();
  const rootLocation = offsetToLocation(normalized, 0, file);

  /**
   * @param {any} token
   * @param {{ cursor: number, windowStart: number, windowEnd: number }} state
   * @param {{ file: string | null, line: number, column: number }} fallbackLocation
   */
  function walkToken(token, state, fallbackLocation) {
    if (!token || typeof token !== 'object') return;

    const raw = typeof token.raw === 'string' ? normalizeSource(token.raw) : '';
    let start = -1;
    if (raw) {
      const index = normalized.indexOf(raw, state.cursor);
      if (
        index !== -1
        && index >= state.windowStart
        && index < state.windowEnd
        && index + raw.length <= state.windowEnd
      ) {
        start = index;
        state.cursor = index + raw.length;
      }
    }

    const location = start === -1 ? fallbackLocation : offsetToLocation(normalized, start, file);
    locations.set(token, location);

    const childState = start === -1
      ? { cursor: state.cursor, windowStart: state.windowStart, windowEnd: state.windowEnd }
      : { cursor: start, windowStart: start, windowEnd: start + raw.length };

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
