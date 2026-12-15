import { describe, expect, it } from 'vitest';
import { createMarkdownEngine } from '../../src/engine/index.js';
import { PLATFORM_PROFILES } from '../../src/engine/platform.js';

const engine = createMarkdownEngine();

function render(markdown, options = {}) {
  return engine.render(markdown, options);
}

function toDom(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

describe('platform profiles', () => {
  it('describes docu and github capabilities', () => {
    expect(PLATFORM_PROFILES.docu).toMatchObject({
      id: 'docu',
      unsupported: [],
      notGuaranteed: [],
    });

    const github = PLATFORM_PROFILES.github;
    expect(github.id).toBe('github');
    expect(github.supports).toEqual(expect.arrayContaining([
      'commonmark',
      'gfm',
      'tables',
      'task-lists',
      'alerts',
      'mermaid-fences',
      'math',
    ]));
    expect(github.unsupported).toContain('highlight');
    expect(github.transforms).toContain('raw-html-style-stripped');
    expect(github.renderDifferences).toContain('math');
    expect(github.notGuaranteed).toEqual(expect.arrayContaining([
      'sanitization-parity',
      'emoji-set',
      'heading-slug-parity',
      'math-context-rendering',
      'alert-context-rendering',
      'mermaid-context-rendering',
    ]));
  });
});

describe('github highlight diagnostics', () => {
  it('reports highlight tokens at their exact token start', () => {
    const { html, diagnostics } = render('==highlight==', { platform: 'github' });

    expect(html).toContain('<mark>highlight</mark>');
    expect(diagnostics).toEqual([{
      ruleId: 'platform/github/highlight-unsupported',
      severity: 'warning',
      source: 'platform',
      message: expect.stringContaining('GitHub'),
      location: { file: null, line: 1, column: 1 },
    }]);
  });

  it('maps duplicate highlights in paragraphs, lists, blockquotes and tables', () => {
    const paragraph = render('First\n\n==one== and ==two==', { platform: 'github' });
    expect(paragraph.diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [3, 1],
      [3, 13],
    ]);

    const list = render('- ==a==\n- ==b==', { platform: 'github' });
    expect(list.diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [1, 3],
      [2, 3],
    ]);

    const quote = render('> ==a==\n>\n> ==b==', { platform: 'github' });
    expect(quote.diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [1, 3],
      [3, 3],
    ]);

    const alert = render('> [!NOTE]\n> ==hi==', { platform: 'github' });
    expect(alert.diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([[2, 3]]);

    const table = render('| a | b |\n| - | - |\n| ==x== | ==y== |', { platform: 'github' });
    expect(table.diagnostics.map((d) => [d.location.line, d.location.column])).toEqual([
      [3, 3],
      [3, 11],
    ]);
  });

  it('maps highlight locations with CRLF input and file names', () => {
    const { diagnostics } = render('Line\r\n\r\n==hl== here\r\n', {
      platform: 'github',
      file: 'docs/guide.md',
    });

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].location).toEqual({ file: 'docs/guide.md', line: 3, column: 1 });
  });

  it('ignores highlight markers inside inline code and fenced code', () => {
    const markdown = [
      'Inline `==literal==` stays code.',
      '',
      '```md',
      '==fenced==',
      '```',
    ].join('\n');

    expect(render(markdown, { platform: 'github' }).diagnostics).toEqual([]);
  });
});

describe('github raw HTML style diagnostics', () => {
  it('reports raw HTML with a style attribute at the HTML token start', () => {
    const block = render('Intro\n\n<p style="text-align:center">hi</p>', { platform: 'github' });

    expect(block.diagnostics).toEqual([{
      ruleId: 'platform/github/raw-html-style-stripped',
      severity: 'warning',
      source: 'platform',
      message: expect.stringContaining('style'),
      location: { file: null, line: 3, column: 1 },
    }]);

    const inline = render('Intro <span style="color: red">x</span>', { platform: 'github' });
    expect(inline.diagnostics).toHaveLength(1);
    expect(inline.diagnostics[0]).toMatchObject({
      ruleId: 'platform/github/raw-html-style-stripped',
      severity: 'warning',
      source: 'platform',
      location: { file: null, line: 1, column: 7 },
    });
  });

  it('does not report raw HTML without style attributes', () => {
    const { diagnostics } = render('<p>plain</p>\n\n<span>text</span>', { platform: 'github' });
    expect(diagnostics).toEqual([]);
  });

  it('does not diagnose KaTeX generated styles', () => {
    const markdown = 'Inline $x^2$ math.\n\n$$\n\\frac{1}{2}\n$$';
    const { html, diagnostics } = render(markdown, { platform: 'github' });

    expect(diagnostics).toEqual([]);
    expect(html).toContain('class="katex"');
    expect(html).toContain('style=');
  });

  it('ignores style markup inside inline code and fenced code', () => {
    const markdown = [
      'Inline `<span style="color: red">x</span>` code.',
      '',
      '```html',
      '<p style="text-align:center">hi</p>',
      '```',
    ].join('\n');

    expect(render(markdown, { platform: 'github' }).diagnostics).toEqual([]);
  });
});

describe('github rendering compatibility', () => {
  it('strips raw HTML styles while preserving KaTeX styles', () => {
    const { html } = render('<p style="text-align:center">hi</p>\n\n$x^2$', { platform: 'github' });
    const dom = toDom(html);
    const p = dom.querySelector('p');
    expect(p).not.toBeNull();
    expect(p.textContent).toBe('hi');
    expect(p.hasAttribute('style')).toBe(false);
    expect(dom.querySelector('.katex [style]')).not.toBeNull();
  });

  it('emits no GitHub diagnostics for supported GFM features', () => {
    const markdown = [
      '# Heading',
      '',
      '**bold** ~~strike~~ :smile: https://example.com',
      '',
      '| a | b |',
      '| - | - |',
      '| 1 | 2 |',
      '',
      '- [x] done',
      '- [ ] todo',
      '',
      '> [!NOTE]',
      '> Alert body',
      '',
      '```js',
      'const ok = true;',
      '```',
      '',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
      '',
      'Valid math $E = mc^2$.',
    ].join('\n');

    const { html, diagnostics } = render(markdown, { platform: 'github' });

    expect(diagnostics).toEqual([]);
    expect(html).toContain('<table>');
    expect(html).toContain('task-list-item-checkbox');
    expect(html).toContain('markdown-alert-note');
    expect(html).toContain('class="katex"');
  });

  it('emits no platform diagnostics for the default docu profile', () => {
    const markdown = '==highlight== and <p style="text-align:center">hi</p>';
    const result = render(markdown);

    expect(result.diagnostics).toEqual([]);
    expect(result.html).toContain('<mark>highlight</mark>');
    expect(result.html).toContain('style=');

    const explicitDocu = render(markdown, { platform: 'docu' });
    expect(explicitDocu.diagnostics).toEqual([]);
  });
});
