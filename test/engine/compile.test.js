import { describe, expect, it } from 'vitest';
import { createBrowserDomAdapter } from '../../src/engine/dom.js';
import { createMarkdownEngine } from '../../src/engine/index.js';
import { compileMarkdown, sanitizeCompiledHtml } from '../../src/engine/render.js';

const CORPUS = [
  [
    '# Duplicate',
    '',
    '# Duplicate',
    '',
    '[reference][ref] and [missing][nope]',
    '',
    '[ref]: https://example.com "Example"',
    '',
    '- one',
    '  - nested',
    '    - deep',
    '',
    '> outer',
    '> > inner',
    '',
    '> [!WARNING]',
    '> alert body',
    '',
    '| a | b |',
    '| - | - |',
    '| 1 | 2 |',
    '',
    '```js',
    'const x = "<script>";',
    '```',
    '',
    '```mermaid',
    'graph TD',
    'A-->B',
    '```',
    '',
    'Inline $x^2$ and',
    '',
    '$$',
    '\\int_0^1 x dx',
    '$$',
    '',
    '<p style="color:red">raw</p>',
    '',
    '<img src=x onerror="alert(1)">',
    '',
    '<script>alert(1)</script>',
  ].join('\n'),
];

describe('compile and sanitize split', () => {
  it('matches render output and diagnostics on the edge-case corpus', () => {
    const engine = createMarkdownEngine();
    const adapter = createBrowserDomAdapter();

    for (const platform of ['docu', 'github']) {
      const markdown = CORPUS[0];
      const expected = engine.render(markdown, { platform, file: 'docs/corpus.md' });
      const compiled = compileMarkdown(markdown, {
        platform,
        file: 'docs/corpus.md',
        collectFences: true,
      });
      const html = sanitizeCompiledHtml(compiled, { adapter });

      expect(html).toBe(expected.html);
      expect(compiled.diagnostics).toEqual(expected.diagnostics);
      expect(Array.isArray(compiled.headingIds)).toBe(true);
      expect(compiled.headingIds).toContain('duplicate-1');
      expect(compiled.fences).toEqual([expect.objectContaining({
        text: 'graph TD\nA-->B',
        location: expect.objectContaining({ line: expect.any(Number), column: 1 }),
      })]);
    }
  });

  it('emits per-block raw HTML for documents without raw HTML tokens', () => {
    const markdown = [
      '# One',
      '',
      '# One',
      '',
      'Paragraph with $x^2$ and [ref][r].',
      '',
      '[r]: https://example.com',
      '',
      '- one',
      '  - two',
      '',
      '> [!NOTE]',
      '> note body',
      '',
      '```js',
      'const x = 1;',
      '```',
      '',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
    ].join('\n');
    const engine = createMarkdownEngine();
    const adapter = createBrowserDomAdapter();
    const expected = engine.render(markdown, { platform: 'github' });
    const compiled = compileMarkdown(markdown, { platform: 'github', collectBlocks: true });

    expect(Array.isArray(compiled.blocks)).toBe(true);
    expect(compiled.blocks.length).toBeGreaterThan(2);
    expect(compiled.blocks.map((block) => block.rawHtml).join('')).toBe(compiled.rawHtml);
    const sanitizedByBlock = compiled.blocks
      .map((block) => sanitizeCompiledHtml(
        { rawHtml: block.rawHtml, headingIds: compiled.headingIds },
        { adapter },
      ))
      .join('');
    expect(sanitizedByBlock).toBe(expected.html);
  });

  it('falls back to one block when the document contains raw HTML tokens', () => {
    const markdown = '<div style="color:red">\n\nhello\n\n</div>\n\n<span>inline</span>';
    const compiled = compileMarkdown(markdown, { platform: 'github', collectBlocks: true });

    expect(compiled.blocks).toHaveLength(1);
    expect(compiled.blocks[0].rawHtml).toBe(compiled.rawHtml);
  });

  it('collects no fences or blocks unless requested', () => {
    const compiled = compileMarkdown('```mermaid\ngraph TD\nA-->B\n```');
    expect(compiled.fences).toBeUndefined();
    expect(compiled.blocks).toBeUndefined();
  });

  it('keeps sanitization tied to the compiled heading ids', () => {
    const adapter = createBrowserDomAdapter();
    const first = sanitizeCompiledHtml(compileMarkdown('# Title'), { adapter });
    const second = sanitizeCompiledHtml(compileMarkdown('# Other'), { adapter });

    expect(first).toContain('id="title"');
    expect(second).toContain('id="other"');
  });
});
