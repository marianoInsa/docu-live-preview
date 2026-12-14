import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LINT_CONFIG,
  formatLintMessage,
  lintMarkdown,
  toMonacoMarkers,
} from '../src/linter.js';

const monaco = { MarkerSeverity: { Error: 8, Warning: 4 } };

describe('linter', () => {
  it('detects trailing spaces, multiple blank lines and headings', () => {
    const trailing = lintMarkdown('# A\n\nText \n');
    expect(trailing.some((r) => r.ruleNames[0] === 'MD009')).toBe(true);

    const blanks = lintMarkdown('# A\n\n\n\nText\n');
    expect(blanks.some((r) => r.ruleNames[0] === 'MD012')).toBe(true);

    const heading = lintMarkdown('# A\n\n# B\n');
    expect(heading.some((r) => r.ruleNames[0] === 'MD025')).toBe(true);
  });

  it('returns [] for empty or missing markdown without throwing', () => {
    for (const value of ['', null, undefined, '   ']) {
      expect(() => lintMarkdown(value)).not.toThrow();
      expect(Array.isArray(lintMarkdown(value))).toBe(true);
    }
    expect(lintMarkdown('')).toEqual([]);
    expect(lintMarkdown(null)).toEqual([]);
  });

  it('disables configured rules and tolerates unknown rules', () => {
    const markdown = '# A\n\n\n\nText \n';
    const all = lintMarkdown(markdown);
    expect(all.some((r) => r.ruleNames[0] === 'MD012')).toBe(true);

    const withoutBlanks = lintMarkdown(markdown, { ...DEFAULT_LINT_CONFIG, MD012: false });
    expect(withoutBlanks.length).toBeLessThan(all.length);
    expect(withoutBlanks.some((r) => r.ruleNames[0] === 'MD012')).toBe(false);

    expect(() => lintMarkdown(markdown, { ...DEFAULT_LINT_CONFIG, MD999: false })).not.toThrow();
    expect(lintMarkdown(markdown, { ...DEFAULT_LINT_CONFIG, MD999: false }).length).toBeGreaterThan(0);
  });

  it('formats rule name, alias, description and detail', () => {
    const message = formatLintMessage({
      ruleNames: ['MD009', 'no-trailing-spaces'],
      ruleDescription: 'Trailing spaces',
      errorDetail: 'Expected: 0 or 2; Actual: 1',
    });
    expect(message).toBe('MD009/no-trailing-spaces: Trailing spaces [Expected: 0 or 2; Actual: 1]');

    expect(
      formatLintMessage({
        ruleNames: ['MD041'],
        ruleDescription: 'First line should be a heading',
        errorDetail: null,
      }),
    ).toBe('MD041: First line should be a heading');

    expect(() => formatLintMessage(null)).not.toThrow();
    expect(formatLintMessage(null)).toContain('markdownlint');
  });

  it('maps results to Monaco markers with severity, line and columns', () => {
    const results = [
      {
        lineNumber: 3,
        ruleNames: ['MD009', 'no-trailing-spaces'],
        ruleDescription: 'Trailing spaces',
        errorDetail: 'Expected: 0 or 2; Actual: 1',
        errorRange: [5, 1],
        severity: 'error',
      },
      {
        lineNumber: 7,
        ruleNames: ['MD025', 'single-title', 'single-h1'],
        ruleDescription: 'Single title',
        errorDetail: null,
        errorRange: null,
        severity: 'warning',
      },
    ];
    const markers = toMonacoMarkers(results, monaco);
    expect(markers).toHaveLength(2);
    expect(markers[0]).toEqual({
      startLineNumber: 3,
      endLineNumber: 3,
      startColumn: 5,
      endColumn: 6,
      message: 'MD009/no-trailing-spaces: Trailing spaces [Expected: 0 or 2; Actual: 1]',
      severity: 8,
      code: 'MD009',
      source: 'markdownlint',
    });
    expect(markers[1]).toMatchObject({
      startLineNumber: 7,
      endLineNumber: 7,
      startColumn: 1,
      endColumn: 2,
      severity: 4,
      code: 'MD025',
      source: 'markdownlint',
    });
  });

  it('maps actual lint output and warning severity config', () => {
    const errors = lintMarkdown('# A\n\nText \n');
    const errorMarkers = toMonacoMarkers(errors, monaco);
    expect(errorMarkers.length).toBeGreaterThan(0);
    expect(errorMarkers[0].severity).toBe(monaco.MarkerSeverity.Error);
    expect(errorMarkers[0].startColumn).toBe(5);
    expect(errorMarkers[0].endColumn).toBe(6);

    const warnings = lintMarkdown('# A\n\n# B\n', { default: true, MD025: { severity: 'warning' } });
    const warningMarkers = toMonacoMarkers(warnings, monaco);
    expect(warningMarkers.some((m) => m.severity === monaco.MarkerSeverity.Warning)).toBe(true);
  });

  it('ignores malformed results gracefully', () => {
    expect(toMonacoMarkers(null, monaco)).toEqual([]);
    expect(toMonacoMarkers(undefined, monaco)).toEqual([]);
    const markers = toMonacoMarkers(
      [
        null,
        undefined,
        'bad',
        {},
        { lineNumber: 0, ruleNames: ['MD001'] },
        { lineNumber: '2', ruleNames: ['MD001'] },
        { lineNumber: 4, ruleNames: ['MD009'], errorRange: 'bad', severity: 'error' },
      ],
      monaco,
    );
    expect(markers).toHaveLength(1);
    expect(markers[0]).toMatchObject({
      startLineNumber: 4,
      startColumn: 1,
      endColumn: 2,
      severity: monaco.MarkerSeverity.Error,
      code: 'MD009',
    });
  });
});
