import { afterEach, describe, expect, it, vi } from 'vitest';
import { composeValidation } from '../../src/engine/validation.js';
import { checkMermaidFences } from '../../src/engine/mermaid.js';

afterEach(() => {
  vi.restoreAllMocks();
});

/** @type {import('../../src/engine/diagnostics.js').CheckResult} */
const lintPassed = { id: 'markdownlint', status: 'passed', diagnostics: [] };
/** @type {import('../../src/engine/diagnostics.js').CheckResult} */
const mermaidPassed = { id: 'mermaid', status: 'passed', diagnostics: [] };

describe('browser validation composition', () => {
  it('builds math and platform checks from compile diagnostics', () => {
    const diagnostics = [
      {
        ruleId: 'katex/invalid-math',
        severity: 'error',
        source: 'katex',
        message: 'bad math',
        location: { file: null, line: 1, column: 1 },
      },
      {
        ruleId: 'platform/github/highlight-unsupported',
        severity: 'warning',
        source: 'platform',
        message: 'highlight',
        location: { file: null, line: 2, column: 1 },
      },
    ];
    const result = composeValidation({
      lintCheck: lintPassed,
      compileResult: { diagnostics },
      mermaidCheck: mermaidPassed,
    });

    expect(result.status).toBe('complete');
    expect(result.checks.map((check) => check.id)).toEqual([
      'markdownlint',
      'math',
      'mermaid',
      'platform',
    ]);
    expect(result.checks.find((check) => check.id === 'math')?.status).toBe('findings');
    expect(result.checks.find((check) => check.id === 'platform')?.status).toBe('findings');
    expect(result.diagnostics).toHaveLength(2);
  });

  it('turns compile failure into failed math and platform checks', () => {
    const result = composeValidation({
      lintCheck: lintPassed,
      renderError: new Error('render boom'),
      mermaidCheck: mermaidPassed,
    });

    expect(result.status).toBe('error');
    const math = result.checks.find((check) => check.id === 'math');
    const platform = result.checks.find((check) => check.id === 'platform');
    expect(math).toMatchObject({
      status: 'failed',
      error: { code: 'RENDER_ERROR', message: 'render boom' },
    });
    expect(platform).toMatchObject({
      status: 'failed',
      error: { code: 'RENDER_ERROR', message: 'render boom' },
    });
  });

  it('forwards uncheckedFeatures into coverage.uncheckedFeatures', () => {
    const result = composeValidation({
      lintCheck: lintPassed,
      compileResult: { diagnostics: [] },
      mermaidCheck: mermaidPassed,
      uncheckedFeatures: ['github-remote'],
    });

    expect(result.coverage.uncheckedFeatures).toEqual(['github-remote']);
  });
});

describe('Mermaid fence validation from compiled locations', () => {
  it('validates supplied fences and maps parser offsets to the fence location', async () => {
    const valid = await checkMermaidFences([]);
    expect(valid).toEqual({ id: 'mermaid', status: 'passed', diagnostics: [] });

    const invalid = await checkMermaidFences([{
      text: 'graph TD\nA-->',
      location: { file: 'doc.md', line: 5, column: 1 },
    }]);
    expect(invalid.id).toBe('mermaid');
    expect(invalid.status).toBe('findings');
    expect(invalid.diagnostics[0].location.line).toBeGreaterThanOrEqual(6);
    expect(invalid.diagnostics[0].location.file).toBe('doc.md');
  });

  it('returns skipped when cancelled before start', async () => {
    const result = await checkMermaidFences(
      [{ text: 'graph TD\nA-->B', location: { file: 'doc.md', line: 1, column: 1 } }],
      { isCancelled: () => true },
    );

    expect(result).toEqual({
      id: 'mermaid',
      status: 'skipped',
      reason: 'cancelled',
      diagnostics: [],
    });
  });

  it('stops between fences when cancelled mid-loop', async () => {
    const mermaid = (await import('mermaid')).default;
    let cancelled = false;
    const parseSpy = vi.spyOn(mermaid, 'parse').mockImplementation(async () => {
      cancelled = true;
      return { diagramType: 'flowchart', config: {} };
    });

    const fences = [
      { text: 'graph TD\nA-->B', location: { file: 'doc.md', line: 1, column: 1 } },
      { text: 'graph TD\nB-->C', location: { file: 'doc.md', line: 6, column: 1 } },
    ];
    const result = await checkMermaidFences(fences, { isCancelled: () => cancelled });

    expect(parseSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      id: 'mermaid',
      status: 'skipped',
      reason: 'cancelled',
      diagnostics: [],
    });
  });
});
