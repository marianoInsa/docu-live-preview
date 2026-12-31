import { describe, expect, it } from 'vitest';
import { EditorState } from '@codemirror/state';
import { toCodeMirrorDiagnostics } from '../../src/editor/diagnostics.js';

/** @returns {import('../../src/engine/diagnostics.js').Diagnostic} */
function diagnostic(overrides = {}) {
  return /** @type {any} */ ({
    ruleId: 'MD009',
    severity: 'error',
    source: 'markdownlint',
    message: 'Trailing spaces',
    location: { file: null, line: 1, column: 1 },
    ...overrides,
  });
}

describe('toCodeMirrorDiagnostics', () => {
  it('maps error/warning/info severities from 1-based line/column to doc offsets', () => {
    const state = EditorState.create({ doc: 'one\ntwo\nthree' });
    const markers = toCodeMirrorDiagnostics([
      diagnostic({ severity: 'error', message: 'err', location: { file: null, line: 1, column: 2 } }),
      diagnostic({ severity: 'warning', message: 'warn', location: { file: null, line: 2, column: 1 } }),
      diagnostic({ severity: 'info', message: 'info', location: { file: null, line: 3, column: 3 } }),
    ], state);

    expect(markers).toEqual([
      { from: 1, to: 2, severity: 'error', message: 'err' },
      { from: 4, to: 5, severity: 'warning', message: 'warn' },
      { from: 10, to: 11, severity: 'info', message: 'info' },
    ]);
  });

  it('maps endColumn exclusively and supports multi-line spans', () => {
    const state = EditorState.create({ doc: 'one\ntwo\nthree' });
    const markers = toCodeMirrorDiagnostics([
      diagnostic({ location: { file: null, line: 2, column: 1, endColumn: 3 }, message: 'tw' }),
      diagnostic({ location: { file: null, line: 1, column: 1, endLine: 1, endColumn: 4 }, message: 'one' }),
      diagnostic({ location: { file: null, line: 1, column: 1, endLine: 2, endColumn: 2 }, message: 'cross' }),
    ], state);

    expect(markers.map((m) => [m.from, m.to])).toEqual([
      [4, 6],
      [0, 3],
      [0, 5],
    ]);
  });

  it('defaults endColumn to startColumn + 1 when absent', () => {
    const state = EditorState.create({ doc: 'ab' });
    const markers = toCodeMirrorDiagnostics([
      diagnostic({ location: { file: null, line: 1, column: 1 }, message: 'a' }),
    ], state);

    expect(markers).toEqual([{ from: 0, to: 1, severity: 'error', message: 'a' }]);
  });

  it('clamps out-of-range line and column to the document bounds', () => {
    const state = EditorState.create({ doc: 'one\ntwo\nthree' });
    const markers = toCodeMirrorDiagnostics([
      // line 99 clamps to the last line (3)
      diagnostic({ location: { file: null, line: 99, column: 1 }, message: 'past' }),
      // column 99 clamps to end of line 1
      diagnostic({ location: { file: null, line: 1, column: 99 }, message: 'wide' }),
    ], state);

    expect(markers[0].from).toBe(8);
    expect(markers[0].to).toBe(9);
    expect(markers[1].from).toBe(3);
    expect(markers[1].to).toBe(4);
  });

  it('skips diagnostics with a missing or invalid location', () => {
    const state = EditorState.create({ doc: 'hello' });
    const markers = toCodeMirrorDiagnostics(/** @type {any} */ ([
      null,
      undefined,
      'bad',
      {},
      diagnostic({ location: null }),
      diagnostic({ location: { line: 0, column: 1 } }),
      diagnostic({ location: { line: 1, column: 0 } }),
      diagnostic({ location: { line: '2', column: 1 } }),
      diagnostic({ location: { line: 1, column: 1 }, message: 'keep' }),
    ]), state);

    expect(markers).toEqual([{ from: 0, to: 1, severity: 'error', message: 'keep' }]);
  });

  it('returns an empty array for non-array input', () => {
    const state = EditorState.create({ doc: 'x' });
    expect(toCodeMirrorDiagnostics(/** @type {any} */ (null), state)).toEqual([]);
    expect(toCodeMirrorDiagnostics(/** @type {any} */ (undefined), state)).toEqual([]);
  });

  it('defaults missing severity to warning', () => {
    const state = EditorState.create({ doc: 'x' });
    const markers = toCodeMirrorDiagnostics([
      diagnostic({ severity: undefined, location: { file: null, line: 1, column: 1 } }),
    ], state);
    expect(markers[0].severity).toBe('warning');
  });
});
