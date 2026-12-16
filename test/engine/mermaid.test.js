// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMarkdownEngine } from '../../src/engine/index.js';
import { createNodeEngine } from '../../src/engine/node.js';
import { checkMermaid, withMermaidLock } from '../../src/engine/mermaid.js';

const VALID = '```mermaid\ngraph TD\nA-->B\n```\n';
const BROKEN_LINE_1 = '```mermaid\ngraph TD\nA-->\n```\n';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('mermaid syntax check', () => {
  it('returns passed for valid fences and no fences', async () => {
    const valid = await checkMermaid(VALID);
    expect(valid).toEqual({ id: 'mermaid', status: 'passed', diagnostics: [] });

    const none = await checkMermaid('# Title\n\nText only.\n');
    expect(none).toEqual({ id: 'mermaid', status: 'passed', diagnostics: [] });
  });

  it('reports invalid syntax at the document line after the opening fence', async () => {
    const result = await checkMermaid(BROKEN_LINE_1, { file: 'docs/diagram.md' });

    expect(result.id).toBe('mermaid');
    expect(result.status).toBe('findings');
    expect(result.error).toBeUndefined();
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      ruleId: 'mermaid/syntax-error',
      severity: 'error',
      source: 'mermaid',
      location: { file: 'docs/diagram.md', line: 3, column: 1 },
    });
    expect(result.diagnostics[0].message).toMatch(/Parse error|Expecting/);
    expect(result.diagnostics[0].message).not.toContain('\n');
  });

  it('keeps multiple fences independent and sorts diagnostics by location', async () => {
    const markdown = [
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      '',
      '```mermaid',
      'graph TD',
      'A-->',
      '```',
      '',
      '```mermaid',
      'graph TD',
      'B-->',
      '```',
      '',
    ].join('\n');

    const result = await checkMermaid(markdown);

    expect(result.status).toBe('findings');
    expect(result.diagnostics.map((d) => d.location.line)).toEqual([8, 13]);
  });

  it('ignores inline code and common code fences, and accepts extra lang words and case', async () => {
    const markdown = [
      'Inline ` ```mermaid ` stays code.',
      '',
      '```js',
      'graph TD',
      'A-->',
      '```',
      '',
      '```MERMAID extra words',
      'graph TD',
      'A-->B',
      '```',
      '',
    ].join('\n');

    const result = await checkMermaid(markdown);
    expect(result).toEqual({ id: 'mermaid', status: 'passed', diagnostics: [] });
  });

  it('locates mermaid fences nested in lists at the opening fence', async () => {
    const markdown = [
      '- diagram:',
      '',
      '  ```mermaid',
      '  graph TD',
      '  A-->',
      '  ```',
      '',
    ].join('\n');

    const result = await checkMermaid(markdown, { file: 'docs/list.md' });

    expect(result.status).toBe('findings');
    expect(result.diagnostics).toEqual([expect.objectContaining({
      ruleId: 'mermaid/syntax-error',
      location: { file: 'docs/list.md', line: 5, column: 3 },
    })]);
  });

  it('locates mermaid fences nested in blockquotes at the opening fence', async () => {
    const markdown = [
      '> diagram:',
      '>',
      '> ```mermaid',
      '> graph TD',
      '> A-->',
      '> ```',
      '',
    ].join('\n');

    const result = await checkMermaid(markdown, { file: 'docs/quote.md' });

    expect(result.status).toBe('findings');
    expect(result.diagnostics).toEqual([expect.objectContaining({
      ruleId: 'mermaid/syntax-error',
      location: { file: 'docs/quote.md', line: 5, column: 3 },
    })]);
  });

  it('returns a failed check for parser runtime errors instead of clean', async () => {
    const mermaid = (await import('mermaid')).default;
    const parse = vi.spyOn(mermaid, 'parse').mockRejectedValueOnce(new Error('parser crashed'));

    const result = await checkMermaid(VALID, { file: 'a.md' });

    expect(parse).toHaveBeenCalled();
    expect(result).toEqual({
      id: 'mermaid',
      status: 'failed',
      diagnostics: [],
      error: { code: 'MERMAID_RUNTIME_ERROR', message: 'parser crashed' },
    });
  });

  it('keeps runtime errors containing parse error text as runtime failures', async () => {
    const mermaid = (await import('mermaid')).default;
    const parse = vi.spyOn(mermaid, 'parse')
      .mockRejectedValueOnce(new Error('Parse error while loading parser runtime'));

    const result = await checkMermaid(VALID, { file: 'a.md' });

    expect(parse).toHaveBeenCalled();
    expect(result).toEqual({
      id: 'mermaid',
      status: 'failed',
      diagnostics: [],
      error: {
        code: 'MERMAID_RUNTIME_ERROR',
        message: 'Parse error while loading parser runtime',
      },
    });
  });

  it('returns a failed check when parser initialization throws', async () => {
    const mermaid = (await import('mermaid')).default;
    const initialize = vi.spyOn(mermaid, 'initialize').mockImplementationOnce(() => {
      throw new Error('init crashed');
    });

    const result = await checkMermaid(VALID);

    expect(initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
    }));
    expect(result).toEqual({
      id: 'mermaid',
      status: 'failed',
      diagnostics: [],
      error: { code: 'MERMAID_RUNTIME_ERROR', message: 'init crashed' },
    });
  });

  it('parses only and never calls mermaid.render', async () => {
    const mermaid = (await import('mermaid')).default;
    const render = vi.spyOn(mermaid, 'render').mockImplementation(() => {
      throw new Error('render must not be called');
    });

    const result = await checkMermaid(VALID);

    expect(result.status).toBe('passed');
    expect(render).not.toHaveBeenCalled();
  });
});

describe('engine validate aggregation', () => {
  it('validates Mermaid under Node without browser globals', async () => {
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    const engine = createNodeEngine();

    const valid = await engine.validate(`# Title\n\n${VALID}`);
    expect(valid.status).toBe('complete');
    expect(valid.diagnostics).toEqual([]);
    expect(valid.checks.map((c) => [c.id, c.status])).toEqual([
      ['markdownlint', 'passed'],
      ['math', 'passed'],
      ['mermaid', 'passed'],
      ['platform', 'passed'],
    ]);

    const broken = await engine.validate(`# Title\n\n${BROKEN_LINE_1}`, { file: 'docs/a.md' });
    expect(broken.status).toBe('complete');
    expect(broken.checks.find((c) => c.id === 'mermaid').status).toBe('findings');
    expect(broken.diagnostics).toEqual([expect.objectContaining({
      ruleId: 'mermaid/syntax-error',
      source: 'mermaid',
      location: { file: 'docs/a.md', line: 5, column: 1 },
    })]);
    expect(JSON.stringify(broken)).not.toContain('<svg');
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
  }, 15000);

  it('validates common Mermaid diagram types under Node without leaking DOM globals', async () => {
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');
    const engine = createNodeEngine();
    const markdown = [
      '# Diagrams',
      '',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      '',
      '```mermaid',
      'classDiagram',
      'class Animal',
      'Animal : +int age',
      '```',
      '',
      '```mermaid',
      'gantt',
      'title Plan',
      'task :a1, 2020-01-01, 30d',
      '```',
      '',
      '```mermaid',
      'mindmap',
      '  root((mindmap))',
      '    Origins',
      '    Research',
      '```',
      '',
    ].join('\n');

    const result = await engine.validate(markdown);

    expect(result.status).toBe('complete');
    expect(result.diagnostics).toEqual([]);
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([
      ['markdownlint', 'passed'],
      ['math', 'passed'],
      ['mermaid', 'passed'],
      ['platform', 'passed'],
    ]);
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');
  }, 20000);

  it('reports broken class diagrams under Node and still restores DOM globals', async () => {
    expect(typeof globalThis.window).toBe('undefined');
    const engine = createNodeEngine();
    const markdown = [
      '# Diagram',
      '',
      '```mermaid',
      'classDiagram',
      'class A {',
      '```',
      '',
    ].join('\n');

    const result = await engine.validate(markdown, { file: 'docs/class.md' });

    expect(result.status).toBe('complete');
    expect(result.checks.find((c) => c.id === 'mermaid').status).toBe('findings');
    expect(result.diagnostics).toEqual([expect.objectContaining({
      ruleId: 'mermaid/syntax-error',
      source: 'mermaid',
      location: expect.objectContaining({ file: 'docs/class.md', line: 5 }),
    })]);
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');
  }, 20000);

  it('aggregates lint, math, mermaid and platform finding checks in fixed order', async () => {
    const engine = createNodeEngine();
    const markdown = [
      'Line ',
      '',
      'Inline $\\frac{$ math.',
      '',
      '==highlight==',
      '',
      '```mermaid',
      'graph TD',
      'A-->',
      '```',
      '',
    ].join('\n');

    const result = await engine.validate(markdown, { platform: 'github', file: 'doc.md' });

    expect(result.status).toBe('complete');
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([
      ['markdownlint', 'findings'],
      ['math', 'findings'],
      ['mermaid', 'findings'],
      ['platform', 'findings'],
    ]);
    expect(result.diagnostics.map((d) => d.ruleId)).toEqual(expect.arrayContaining([
      'MD009',
      'katex/invalid-math',
      'mermaid/syntax-error',
      'platform/github/highlight-unsupported',
    ]));
    expect(result.diagnostics.every((d) => d.location.file === 'doc.md')).toBe(true);
  }, 15000);

  it('returns RENDER_ERROR for math and platform while still running lint and mermaid', async () => {
    const engine = createMarkdownEngine({
      dom: {
        createPurifier() {
          throw new Error('render boom');
        },
      },
    });

    const result = await engine.validate(`# Title\n\n${BROKEN_LINE_1}`);

    expect(result.status).toBe('error');
    expect(result.checks.map((c) => [c.id, c.status])).toEqual([
      ['markdownlint', 'passed'],
      ['math', 'failed'],
      ['mermaid', 'findings'],
      ['platform', 'failed'],
    ]);
    for (const id of ['math', 'platform']) {
      const check = result.checks.find((c) => c.id === id);
      expect(check).toEqual({
        id,
        status: 'failed',
        diagnostics: [],
        error: { code: 'RENDER_ERROR', message: 'render boom' },
      });
    }
    expect(result.diagnostics).toEqual([expect.objectContaining({ ruleId: 'mermaid/syntax-error' })]);
  });

  it('passes lint config, file and maxLength through validate without a default length limit', async () => {
    const engine = createNodeEngine();
    const markdown = `# Title\n\nLine \n\n${BROKEN_LINE_1}`;

    const configured = await engine.validate(markdown, {
      config: { default: true, MD009: false },
      file: 'docs/guide.md',
    });
    expect(configured.checks.find((c) => c.id === 'markdownlint').status).toBe('passed');
    expect(configured.diagnostics[0].location.file).toBe('docs/guide.md');

    const limited = await engine.validate(markdown, { maxLength: 5 });
    expect(limited.status).toBe('incomplete');
    expect(limited.checks.find((c) => c.id === 'markdownlint')).toMatchObject({
      status: 'skipped',
      reason: 'size-limit',
    });
    expect(limited.checks.find((c) => c.id === 'mermaid').status).toBe('findings');

    const longMarkdown = `# Title\n\n${'word '.repeat(20001)}`;
    const unlimited = await engine.validate(longMarkdown);
    expect(unlimited.checks.find((c) => c.id === 'markdownlint').status).not.toBe('skipped');
  }, 15000);
});

describe('mermaid worker isolation', () => {
  it('validates concurrent diagrams across engines without main-process globals', async () => {
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');
    const engines = [createNodeEngine(), createNodeEngine(), createNodeEngine()];
    const markdowns = [
      `# Flow\n\n${VALID}`,
      '# Class\n\n```mermaid\nclassDiagram\nclass Animal\nAnimal : +int age\n```\n',
      '# Gantt\n\n```mermaid\ngantt\ntitle Plan\ntask :a1, 2020-01-01, 30d\n```\n',
      '# Mindmap\n\n```mermaid\nmindmap\n  root((root))\n    Child\n```\n',
    ];
    try {
      const results = await Promise.all(markdowns.map((markdown, index) => (
        engines[index % engines.length].validate(markdown, { file: `doc-${index}.md` })
      )));
      for (const result of results) {
        expect(result.status).toBe('complete');
        expect(result.diagnostics).toEqual([]);
      }
      expect(typeof globalThis.window).toBe('undefined');
      expect(typeof globalThis.document).toBe('undefined');
      expect(typeof globalThis.DOMParser).toBe('undefined');
    } finally {
      await Promise.all(engines.map((engine) => engine.close()));
    }
  }, 30000);

  it('reports invalid diagrams from concurrent engines and recovers after failures', async () => {
    const engineA = createNodeEngine();
    const engineB = createNodeEngine();
    try {
      const [a, b, c] = await Promise.all([
        engineA.validate(`# A\n\n${BROKEN_LINE_1}`),
        engineB.validate(`# B\n\n${VALID}`),
        engineA.validate('# C\n\n```mermaid\nclassDiagram\nclass A {\n```\n'),
      ]);
      expect(a.checks.find((check) => check.id === 'mermaid').status).toBe('findings');
      expect(b.status).toBe('complete');
      expect(b.diagnostics).toEqual([]);
      expect(c.checks.find((check) => check.id === 'mermaid').status).toBe('findings');
      expect(typeof globalThis.window).toBe('undefined');
    } finally {
      await Promise.all([engineA.close(), engineB.close()]);
    }
  }, 30000);

  it('reports failed checks when the parser runtime fails and still validates later work', async () => {
    let shouldFail = true;
    const engine = createMarkdownEngine({
      dom: { createPurifier: () => ({ sanitize: (html) => html, addHook() {} }) },
      mermaidParser: async () => {
        if (shouldFail) throw new Error('pool crashed');
        return [];
      },
    });

    const failed = await engine.validate(VALID);
    expect(failed.checks.find((check) => check.id === 'mermaid')).toMatchObject({
      status: 'failed',
      error: { code: 'MERMAID_RUNTIME_ERROR', message: 'pool crashed' },
    });

    shouldFail = false;
    const recovered = await engine.validate(VALID);
    expect(recovered.checks.find((check) => check.id === 'mermaid').status).toBe('passed');
  });

  it('returns failed mermaid checks when worker threads are unavailable', async () => {
    const { createMermaidPool } = await import('../../src/engine/mermaid-pool.js');
    const pool = createMermaidPool({
      loadWorkerThreads: async () => {
        throw new Error('worker_threads restricted');
      },
    });
    const engine = createMarkdownEngine({
      dom: { createPurifier: () => ({ sanitize: (html) => html, addHook() {} }) },
      mermaidParser: (fences, file) => pool.run(fences, file),
    });

    const result = await engine.validate(VALID);
    const check = result.checks.find((item) => item.id === 'mermaid');
    expect(check.status).toBe('failed');
    expect(check.error.code).toBe('MERMAID_RUNTIME_ERROR');
    expect(check.error.message).toContain('worker startup failed');
    await pool.close();
  });

  it('serializes shared lock tasks and recovers after a failure', async () => {
    const events = [];
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const first = withMermaidLock(async () => {
      events.push('first:start');
      await firstGate;
      events.push('first:end');
      throw new Error('boom');
    });
    const second = withMermaidLock(async () => {
      events.push('second:start');
      events.push('second:end');
      return 'ok';
    });
    const firstResult = expect(first).rejects.toThrow('boom');

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(['first:start']);

    releaseFirst();
    await firstResult;
    await expect(second).resolves.toBe('ok');
    expect(events).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
  });
});