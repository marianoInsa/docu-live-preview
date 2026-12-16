import { describe, expect, it } from 'vitest';
import { composeValidation } from '../../src/engine/validation.js';
import { checkMermaidFences } from '../../src/engine/mermaid.js';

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
});
