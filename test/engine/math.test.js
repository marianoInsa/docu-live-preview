import { describe, expect, it } from 'vitest';
import { createMarkdownEngine } from '../../src/engine/index.js';

const engine = createMarkdownEngine();

function render(markdown, options = {}) {
  return engine.render(markdown, options);
}

describe('math diagnostics', () => {
  it('reports malformed inline math at the token location and keeps fallback HTML', () => {
    const { html, diagnostics } = render('Inline $\\frac{$ math');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: 'katex/invalid-math',
      severity: 'error',
      source: 'katex',
      location: { file: null, line: 1, column: 8 },
    });
    expect(typeof diagnostics[0].message).toBe('string');
    expect(diagnostics[0].message).toContain('KaTeX');
    expect(diagnostics[0].message).not.toMatch(/<[^>]+>/);
    expect(diagnostics[0].message).not.toContain('\n');
    expect(html).toContain('Inline');
    expect(html).toContain('math');
  });

  it('reports malformed display math and keeps fallback HTML', () => {
    const { html, diagnostics } = render('$$\\frac{$$');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toMatchObject({
      ruleId: 'katex/invalid-math',
      severity: 'error',
      source: 'katex',
      location: { file: null, line: 1, column: 1 },
    });
    expect(html).toContain('math-block');
    expect(() => render('$$\\frac{$$')).not.toThrow();
  });

  it('reports multiline display math at the block start', () => {
    const { diagnostics } = render('Before\n\n$$\n\\frac{\n$$\n\nAfter');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location).toEqual({ file: null, line: 3, column: 1 });
  });

  it('does not report valid, currency, escaped, inline code or fenced code math', () => {
    const markdown = [
      'Valid $E = mc^2$ and $$a^2 + b^2 = c^2$$.',
      'Currency $5 and $10 or $5-$10.',
      'Escaped \\$5 and \\$x$ here.',
      'Inline code `$\\frac{$` stays literal.',
      '```js',
      'const bad = "$\\frac{$";',
      '```',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
    ].join('\n\n');

    const { html, diagnostics } = render(markdown);

    expect(diagnostics).toEqual([]);
    expect(html).toContain('class="katex"');
    expect(html).toContain('$\\frac{$');
  });

  it('maps duplicate malformed expressions on different lines accurately', () => {
    const { diagnostics } = render('$\\frac{$\n$\\frac{$');

    expect(diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [1, 1],
      [2, 1],
    ]);
  });

  it('maps duplicate expressions in separate paragraphs accurately', () => {
    const { diagnostics } = render('First\n\n$\\frac{$ then\n\n$\\frac{$ again');

    expect(diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [3, 1],
      [5, 1],
    ]);
  });

  it('maps CRLF input locations accurately', () => {
    const { diagnostics } = render('Line\r\n\r\n$\\frac{$ here\r\n');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location).toEqual({ file: null, line: 3, column: 1 });
  });

  it('maps list item locations accurately', () => {
    const { diagnostics } = render('- item $\\frac{$ one\n- item $$\\frac{$$ two');

    expect(diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [1, 8],
      [2, 8],
    ]);
  });

  it('maps blockquote and alert locations accurately', () => {
    const quote = render('> Quote $\\frac{$ end');
    expect(quote.diagnostics).toHaveLength(1);
    expect(quote.diagnostics[0].location).toEqual({ file: null, line: 1, column: 9 });

    const alert = render('> [!NOTE]\n> Hi $\\frac{$ there');
    expect(alert.diagnostics).toHaveLength(1);
    expect(alert.diagnostics[0].location).toEqual({ file: null, line: 2, column: 6 });
  });

  it('maps duplicate expressions in separate blockquote paragraphs accurately', () => {
    const { diagnostics } = render('> text\n> $\\frac{$\n>\n> $\\frac{$');

    expect(diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [2, 3],
      [4, 3],
    ]);
  });

  it('maps duplicate expressions in table cells accurately', () => {
    const { diagnostics } = render('| a | b |\n| - | - |\n| $\\frac{$ | $\\frac{$ |');

    expect(diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [3, 3],
      [3, 14],
    ]);
  });

  it('ignores malformed math inside fenced code and reports only real math after it', () => {
    const { diagnostics } = render('```\n$\\frac{$\n```\n\n$\\frac{$');

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location).toEqual({ file: null, line: 5, column: 1 });
  });

  it('passes the file through to diagnostic locations', () => {
    const { diagnostics } = render('$\\frac{$', { file: 'docs/guide.md' });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location.file).toBe('docs/guide.md');
  });

  it('returns independent diagnostics per render call', () => {
    const first = render('$\\frac{$');
    const second = render('$\\frac{$');
    const clean = render('$x$');

    expect(first.diagnostics).toHaveLength(1);
    expect(second.diagnostics).toHaveLength(1);
    expect(clean.diagnostics).toEqual([]);
  });
});
