import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LINT_CONFIG,
  formatLintMessage,
  lintMarkdown,
  normalizeMarkdownlintResult,
} from '../../src/engine/lint.js';
import { combineChecks, sortDiagnostics, toMonacoMarkers } from '../../src/engine/diagnostics.js';
import { createMarkdownEngine } from '../../src/engine/index.js';

function ruleIds(result) {
  return result.diagnostics.map((d) => d.ruleId);
}

describe('normalized markdownlint results', () => {
  it('normalizes markdownlint entries to diagnostic fields, severity, message and range', () => {
    const diagnostics = normalizeMarkdownlintResult({
      content: [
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
      ],
    }, 'doc.md');

    expect(diagnostics).toEqual([
      {
        ruleId: 'MD009',
        severity: 'error',
        source: 'markdownlint',
        certainty: 'exact',
        message: 'MD009/no-trailing-spaces: Trailing spaces [Expected: 0 or 2; Actual: 1]',
        location: { file: 'doc.md', line: 3, column: 5, endColumn: 6 },
      },
      {
        ruleId: 'MD025',
        severity: 'warning',
        source: 'markdownlint',
        certainty: 'exact',
        message: 'MD025/single-title: Single title',
        location: { file: 'doc.md', line: 7, column: 1 },
      },
    ]);
    expect(normalizeMarkdownlintResult([])).toEqual([]);
    expect(normalizeMarkdownlintResult({ content: [] }, null)).toEqual([]);
  });

  it('ignores malformed raw results', () => {
    expect(normalizeMarkdownlintResult(null)).toEqual([]);
    expect(normalizeMarkdownlintResult([
      null,
      'bad',
      {},
      { lineNumber: 0, ruleNames: ['MD001'] },
      { lineNumber: '2', ruleNames: ['MD001'] },
    ])).toEqual([]);
    expect(normalizeMarkdownlintResult([
      { lineNumber: 4, ruleNames: ['MD009'], errorRange: 'bad', severity: 'error' },
    ])).toEqual([
      {
        ruleId: 'MD009',
        severity: 'error',
        source: 'markdownlint',
        certainty: 'exact',
        message: 'MD009: ',
        location: { file: null, line: 4, column: 1 },
      },
    ]);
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
});

describe('engine lint', () => {
  it('returns passed with no diagnostics for a clean document', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint('# Title\n\nText.\n');

    expect(result).toEqual({
      id: 'markdownlint',
      status: 'passed',
      diagnostics: [],
    });
  });

  it('returns normalized findings for trailing spaces, blank lines and headings', () => {
    const engine = createMarkdownEngine();

    const trailing = engine.lint('# A\n\nText \n');
    expect(trailing.id).toBe('markdownlint');
    expect(trailing.status).toBe('findings');
    const md009 = trailing.diagnostics.find((d) => d.ruleId === 'MD009');
    expect(md009).toEqual({
      ruleId: 'MD009',
      severity: 'error',
      source: 'markdownlint',
      certainty: 'exact',
      message: 'MD009/no-trailing-spaces: Trailing spaces [Expected: 0 or 2; Actual: 1]',
      location: { file: null, line: 3, column: 5, endColumn: 6 },
    });

    expect(ruleIds(engine.lint('# A\n\n\n\nText\n'))).toContain('MD012');
    expect(ruleIds(engine.lint('# A\n\n# B\n'))).toContain('MD025');
  });

  it('attaches an optional file to diagnostic locations', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint('# A\n\nText \n', { file: 'notes.md' });

    expect(result.diagnostics[0].location.file).toBe('notes.md');
  });

  it('handles empty or missing markdown without throwing', () => {
    const engine = createMarkdownEngine();
    for (const value of ['', null, undefined, '   ']) {
      expect(() => engine.lint(value)).not.toThrow();
      expect(engine.lint(value).id).toBe('markdownlint');
      expect(Array.isArray(engine.lint(value).diagnostics)).toBe(true);
    }
    for (const value of ['', null, undefined]) {
      expect(engine.lint(value)).toEqual({
        id: 'markdownlint',
        status: 'passed',
        diagnostics: [],
      });
    }
  });

  it('disables configured rules and tolerates unknown rule keys', () => {
    const engine = createMarkdownEngine();
    const markdown = '# A\n\n\n\nText \n';
    const all = engine.lint(markdown);
    expect(ruleIds(all)).toContain('MD012');

    const withoutBlanks = engine.lint(markdown, {
      config: { ...DEFAULT_LINT_CONFIG, MD012: false },
    });
    expect(withoutBlanks.status).toBe('findings');
    expect(ruleIds(withoutBlanks)).not.toContain('MD012');

    expect(() => engine.lint(markdown, {
      config: { ...DEFAULT_LINT_CONFIG, MD999: false },
    })).not.toThrow();
    const unknown = engine.lint(markdown, {
      config: { ...DEFAULT_LINT_CONFIG, MD999: false },
    });
    expect(unknown.status).toBe('findings');
    expect(unknown.diagnostics.length).toBeGreaterThan(0);
  });

  it('applies warning severity from rule config', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint('# A\n\n# B\n', {
      config: { default: true, MD025: { severity: 'warning' } },
    });

    const md025 = result.diagnostics.find((d) => d.ruleId === 'MD025');
    expect(md025).toBeDefined();
    expect(md025.severity).toBe('warning');
  });

  it('returns failed INVALID_CONFIG with key and value context', () => {
    const engine = createMarkdownEngine();

    const badSeverity = engine.lint('# A\n', {
      config: { default: true, MD025: { severity: 'fatal' } },
    });
    expect(badSeverity.status).toBe('failed');
    expect(badSeverity.diagnostics).toEqual([]);
    expect(badSeverity.error).toMatchObject({
      code: 'INVALID_CONFIG',
      details: { key: 'MD025.severity', value: 'fatal' },
    });
    expect(badSeverity.error.message).toContain('MD025.severity');
    expect(badSeverity.error.message).toContain('fatal');

    const badDefault = engine.lint('# A\n', { config: { default: 'yes' } });
    expect(badDefault.status).toBe('failed');
    expect(badDefault.error).toMatchObject({
      code: 'INVALID_CONFIG',
      details: { key: 'default', value: 'yes' },
    });

    const badRule = engine.lint('# A\n', { config: { default: true, MD009: 'off' } });
    expect(badRule.status).toBe('failed');
    expect(badRule.error).toMatchObject({
      code: 'INVALID_CONFIG',
      details: { key: 'MD009', value: 'off' },
    });

    const badConfig = engine.lint('# A\n', { config: ['default'] });
    expect(badConfig.status).toBe('failed');
    expect(badConfig.error.code).toBe('INVALID_CONFIG');

    expect(() => engine.lint('# A\n', { config: { MD025: { severity: 3 } } })).not.toThrow();
  });

  it('returns INVALID_CONFIG safely for circular and BigInt config values', () => {
    const engine = createMarkdownEngine();
    const circular = [];
    circular.push(circular);

    const circularResult = engine.lint('# A\n', {
      config: { default: true, MD009: circular },
    });
    expect(circularResult.status).toBe('failed');
    expect(circularResult.error.code).toBe('INVALID_CONFIG');
    expect(circularResult.error.message).toContain('MD009');
    expect(() => JSON.stringify(circularResult)).not.toThrow();

    const bigintResult = engine.lint('# A\n', {
      config: { default: true, MD009: 10n },
    });
    expect(bigintResult.status).toBe('failed');
    expect(bigintResult.error.code).toBe('INVALID_CONFIG');
    expect(bigintResult.error.message).toContain('10');
    expect(() => JSON.stringify(bigintResult)).not.toThrow();
  });

  it('returns LINT_RUNTIME_ERROR when config inspection throws at the engine boundary', () => {
    const engine = createMarkdownEngine();
    const config = {};
    Object.defineProperty(config, 'default', {
      enumerable: true,
      get() {
        throw new Error('config getter exploded');
      },
    });

    let result;
    try {
      result = engine.lint('# A\n', { config });
    } catch {
      result = 'threw';
    }

    expect(result).not.toBe('threw');
    expect(result).toEqual({
      id: 'markdownlint',
      status: 'failed',
      diagnostics: [],
      error: {
        code: 'LINT_RUNTIME_ERROR',
        message: 'config getter exploded',
      },
    });
  });

  it('returns failed LINT_RUNTIME_ERROR with original message when linting throws', () => {
    /** @type {any} */
    let result;
    try {
      result = lintMarkdown('# A\n', {
        lintFn: () => {
          throw new Error('markdownlint exploded');
        },
      });
    } catch {
      result = 'threw';
    }

    expect(result).not.toBe('threw');
    expect(result).toEqual({
      id: 'markdownlint',
      status: 'failed',
      diagnostics: [],
      error: {
        code: 'LINT_RUNTIME_ERROR',
        message: 'markdownlint exploded',
      },
    });
  });

  it('skips oversized documents with size-limit details and aggregates incomplete', () => {
    const engine = createMarkdownEngine();
    const markdown = '# A\n\nText \n';
    const result = engine.lint(markdown, { maxLength: 5 });

    expect(result).toEqual({
      id: 'markdownlint',
      status: 'skipped',
      reason: 'size-limit',
      details: { length: markdown.length, maxLength: 5 },
      diagnostics: [],
    });
    const combined = combineChecks([result]);
    expect(combined.status).toBe('incomplete');
    expect(combined.diagnostics).toEqual([]);
  });

  it('processes documents over 100k characters when no maxLength is set', () => {
    const engine = createMarkdownEngine();
    const markdown = `# A\n\nText \n${'line\n'.repeat(25000)}`;
    expect(markdown.length).toBeGreaterThan(100000);

    const result = engine.lint(markdown);
    expect(result.status).toBe('findings');
    expect(ruleIds(result)).toContain('MD009');

    const skipped = engine.lint(markdown, { maxLength: 100000 });
    expect(skipped.status).toBe('skipped');
    expect(skipped.reason).toBe('size-limit');
    expect(skipped.details).toEqual({ length: markdown.length, maxLength: 100000 });
  });

  it('maps actual lint output and warning severity config to Monaco markers', () => {
    const engine = createMarkdownEngine();
    const monaco = { MarkerSeverity: { Error: 8, Warning: 4, Info: 2 } };

    const errorMarkers = toMonacoMarkers(engine.lint('# A\n\nText \n').diagnostics, monaco);
    expect(errorMarkers.length).toBeGreaterThan(0);
    expect(errorMarkers[0]).toMatchObject({
      severity: monaco.MarkerSeverity.Error,
      startLineNumber: 3,
      startColumn: 5,
      endColumn: 6,
      code: 'MD009',
      source: 'markdownlint',
    });

    const warningMarkers = toMonacoMarkers(
      engine.lint('# A\n\n# B\n', {
        config: { default: true, MD025: { severity: 'warning' } },
      }).diagnostics,
      monaco,
    );
    expect(warningMarkers.some((m) => m.severity === monaco.MarkerSeverity.Warning)).toBe(true);
  });

  it('returns diagnostics in deterministic sorted order', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint('# A\n\n# B\n\n\n\nText \n');

    expect(result.diagnostics.length).toBeGreaterThan(1);
    expect(result.diagnostics).toEqual(sortDiagnostics(result.diagnostics));
  });
});
