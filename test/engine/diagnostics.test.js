import { describe, expect, it } from 'vitest';
import {
  combineChecks,
  sortDiagnostics,
  toMonacoMarkers,
} from '../../src/engine/diagnostics.js';

const monaco = { MarkerSeverity: { Error: 8, Warning: 4, Info: 2 } };

/** @returns {import('../../src/engine/diagnostics.js').Diagnostic} */
function diagnostic(overrides = {}) {
  return /** @type {any} */ ({
    ruleId: 'MD009',
    severity: 'error',
    source: 'markdownlint',
    message: 'MD009: Trailing spaces',
    location: { file: null, line: 1, column: 1 },
    ...overrides,
  });
}

describe('diagnostics helpers', () => {
  it('sorts diagnostics deterministically by file, line, column, end, source, ruleId and message', () => {
    const input = [
      diagnostic({ location: { file: null, line: 2, column: 1 } }),
      diagnostic({ location: { file: 'b.md', line: 1, column: 1 } }),
      diagnostic({ location: { file: 'a.md', line: 2, column: 1 } }),
      diagnostic({ location: { file: 'a.md', line: 1, column: 5, endColumn: 7 } }),
      diagnostic({ location: { file: 'a.md', line: 1, column: 5, endColumn: 6 } }),
      diagnostic({
        location: { file: 'a.md', line: 1, column: 5, endLine: 1, endColumn: 6 },
        source: 'katex',
      }),
      diagnostic({
        location: { file: 'a.md', line: 1, column: 5, endColumn: 6 },
        ruleId: 'MD001',
      }),
      diagnostic({
        location: { file: 'a.md', line: 1, column: 5, endColumn: 6 },
        message: 'MD009: Another',
      }),
    ];

    const sorted = sortDiagnostics(input);

    expect(sorted.map((d) => [
      d.location.file,
      d.location.line,
      d.location.column,
      d.location.endLine ?? 0,
      d.location.endColumn ?? 0,
      d.source,
      d.ruleId,
      d.message,
    ])).toEqual([
      [null, 2, 1, 0, 0, 'markdownlint', 'MD009', 'MD009: Trailing spaces'],
      ['a.md', 1, 5, 0, 6, 'markdownlint', 'MD001', 'MD009: Trailing spaces'],
      ['a.md', 1, 5, 0, 6, 'markdownlint', 'MD009', 'MD009: Another'],
      ['a.md', 1, 5, 0, 6, 'markdownlint', 'MD009', 'MD009: Trailing spaces'],
      ['a.md', 1, 5, 0, 7, 'markdownlint', 'MD009', 'MD009: Trailing spaces'],
      ['a.md', 1, 5, 1, 6, 'katex', 'MD009', 'MD009: Trailing spaces'],
      ['a.md', 2, 1, 0, 0, 'markdownlint', 'MD009', 'MD009: Trailing spaces'],
      ['b.md', 1, 1, 0, 0, 'markdownlint', 'MD009', 'MD009: Trailing spaces'],
    ]);
    expect(input[0].location.line).toBe(2);
  });

  it('combines checks in fixed order and aggregates status', () => {
    const markdownlint = {
      id: 'markdownlint',
      status: 'findings',
      diagnostics: [diagnostic({ location: { file: null, line: 3, column: 1 } })],
    };
    const math = {
      id: 'math',
      status: 'passed',
      diagnostics: [diagnostic({
        source: 'katex',
        ruleId: 'KATEX_PARSE',
        location: { file: null, line: 1, column: 2 },
      })],
    };
    const mermaid = { id: 'mermaid', status: 'passed', diagnostics: [] };
    const platform = { id: 'platform', status: 'passed', diagnostics: [] };

    const complete = combineChecks(/** @type {any} */ ([platform, mermaid, math, markdownlint]));
    expect(complete.checks.map((check) => check.id)).toEqual([
      'markdownlint',
      'math',
      'mermaid',
      'platform',
    ]);
    expect(complete.status).toBe('complete');
    expect(complete.diagnostics.map((d) => d.location.line)).toEqual([1, 3]);

    const skipped = combineChecks(/** @type {any} */ ([
      markdownlint,
      { id: 'math', status: 'skipped', diagnostics: [], reason: 'size-limit' },
      mermaid,
      platform,
    ]));
    expect(skipped.status).toBe('incomplete');

    const failed = combineChecks(/** @type {any} */ ([
      markdownlint,
      { id: 'math', status: 'skipped', diagnostics: [] },
      {
        id: 'mermaid',
        status: 'failed',
        diagnostics: [],
        error: { code: 'MERMAID_RUNTIME_ERROR', message: 'boom' },
      },
      platform,
    ]));
    expect(failed.status).toBe('error');
  });

  it('maps normalized diagnostics to Monaco markers', () => {
    const markers = toMonacoMarkers([
      diagnostic({
        ruleId: 'MD009',
        severity: 'error',
        message: 'MD009/no-trailing-spaces: Trailing spaces',
        location: { file: 'doc.md', line: 3, column: 5, endColumn: 6 },
      }),
      diagnostic({
        ruleId: 'MD025',
        severity: 'warning',
        message: 'MD025: Single title',
        location: { file: null, line: 7, column: 1 },
      }),
      diagnostic({
        ruleId: 'KATEX_PARSE',
        severity: 'info',
        source: 'katex',
        message: 'Parse error',
        location: { file: null, line: 2, column: 2, endLine: 2, endColumn: 9 },
      }),
    ], monaco);

    expect(markers).toEqual([
      {
        startLineNumber: 3,
        endLineNumber: 3,
        startColumn: 5,
        endColumn: 6,
        message: 'MD009/no-trailing-spaces: Trailing spaces',
        severity: 8,
        code: 'MD009',
        source: 'markdownlint',
      },
      {
        startLineNumber: 7,
        endLineNumber: 7,
        startColumn: 1,
        endColumn: 2,
        message: 'MD025: Single title',
        severity: 4,
        code: 'MD025',
        source: 'markdownlint',
      },
      {
        startLineNumber: 2,
        endLineNumber: 2,
        startColumn: 2,
        endColumn: 9,
        message: 'Parse error',
        severity: 2,
        code: 'KATEX_PARSE',
        source: 'katex',
      },
    ]);
  });

  it('adds versioned coverage metadata without changing existing fields', () => {
    const result = combineChecks(/** @type {any} */ ([
      { id: 'markdownlint', status: 'passed', diagnostics: [] },
      { id: 'math', status: 'failed', diagnostics: [], error: { code: 'RENDER_ERROR', message: 'x' } },
      { id: 'mermaid', status: 'skipped', diagnostics: [], reason: 'test' },
      { id: 'platform', status: 'findings', diagnostics: [diagnostic({ certainty: 'heuristic' })] },
    ]), { uncheckedFeatures: ['emoji-set'] });

    expect(result.schemaVersion).toBe(1);
    expect(result.status).toBe('error');
    expect(result.coverage).toEqual({
      performedChecks: ['markdownlint', 'platform'],
      skippedChecks: ['mermaid'],
      failedChecks: ['math'],
      uncheckedFeatures: ['emoji-set'],
    });
    expect(result.diagnostics[0].certainty).toBe('heuristic');
    expect(result.checks.map((check) => check.id)).toEqual([
      'markdownlint',
      'math',
      'mermaid',
      'platform',
    ]);
  });

  it('ignores malformed diagnostics when building Monaco markers', () => {
    expect(toMonacoMarkers(null, monaco)).toEqual([]);
    expect(toMonacoMarkers(undefined, monaco)).toEqual([]);

    const markers = toMonacoMarkers(/** @type {any} */ ([
      null,
      undefined,
      'bad',
      {},
      { ruleId: 'MD001', location: { line: 0, column: 1 } },
      { ruleId: 'MD001', location: { line: '2', column: 1 } },
      { ruleId: 'MD001', location: { line: 2, column: 0 } },
      { ruleId: 'MD001', location: null },
      diagnostic({ location: { file: null, line: 4, column: 1, endColumn: 'bad' } }),
    ]), monaco);

    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      startLineNumber: 4,
      endLineNumber: 4,
      startColumn: 1,
      endColumn: 2,
      severity: 8,
    });
  });
});
