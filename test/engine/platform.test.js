import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createMarkdownEngine } from '../../src/engine/index.js';
import { PLATFORM_PROFILES } from '../../src/engine/platform.js';
import { sortDiagnostics } from '../../src/engine/diagnostics.js';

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
      'math-context-rendering',
      'alert-context-rendering',
      'mermaid-context-rendering',
    ]));
    expect(github.notGuaranteed).not.toContain('heading-slug-parity');
    expect(github.ruleCertainty).toMatchObject({
      'platform/github/highlight-unsupported': 'exact',
      'platform/github/raw-html-style-stripped': 'exact',
    });
    expect(github.renderCertainty).toEqual({ 'heading-anchors': 'exact' });
  });

  it('uses GitHub-compatible heading anchors in github mode', () => {
    const github = render('# Hello, World!\n\n## C++ & C#\n\n## Hello, World!', { platform: 'github' });
    const html = toDom(github.html);
    const ids = [...html.querySelectorAll('h1, h2')].map((node) => node.id);
    expect(ids[0]).toBe('hello-world');
    expect(ids[1]).toBe('c--c');
    expect(ids[2]).toBe('hello-world-1');
    expect(ids.every((id) => id.length > 0)).toBe(true);
  });

  it('keeps docu heading anchors unchanged', () => {
    const docu = render('# Hello, World!\n\n## Hello, World!');
    expect(docu.html).toContain('id="hello-world"');
    expect(docu.html).toContain('id="hello-world-1"');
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
      certainty: 'exact',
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
      certainty: 'exact',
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

  it('ignores style text that is not a style attribute and leaves output unchanged', () => {
    const samples = [
      '<p title="uses style=x here">hi</p>',
      '<div>\nstyle="color:red"\n</div>',
      '<!-- <p style="x"> -->',
      'Some text with style="color:red" only.',
      '<script>"<p style=x>"</script>',
      '<style>.a{content:"style=x"}</style>',
    ];

    for (const markdown of samples) {
      const github = render(markdown, { platform: 'github' });
      const docu = render(markdown);
      expect(github.diagnostics, markdown).toEqual([]);
      expect(github.html, markdown).toBe(docu.html);
    }
  });

  it('strips style attributes from parsed raw HTML tags only', () => {
    const markdown = [
      '<!-- <p style="x"> -->',
      '',
      '<div title="style=x" style="color:red"><span style="font-weight:bold">x</span></div>',
    ].join('\n');
    const { html, diagnostics } = render(markdown, { platform: 'github' });

    expect(diagnostics).toEqual([{
      ruleId: 'platform/github/raw-html-style-stripped',
      severity: 'warning',
      source: 'platform',
      certainty: 'exact',
      message: expect.stringContaining('style'),
      location: { file: null, line: 3, column: 1 },
    }]);
    const dom = toDom(html);
    expect(dom.querySelector('[style]')).toBeNull();
    expect(dom.querySelector('div')?.getAttribute('title')).toBe('style=x');
    expect(dom.querySelector('span')?.textContent).toBe('x');
  });

  it('keeps block raw HTML structure aligned with docu except styles', () => {
    const markdown = [
      '<table style="color:red">',
      '<tr style="font-weight:bold"><td>x</td></tr>',
      '</table>',
    ].join('\n');
    const docu = render(markdown);
    const github = render(markdown, { platform: 'github' });

    expect(github.html).toBe(docu.html.replace(/\sstyle="[^"]*"/g, ''));
    expect(toDom(github.html).querySelector('td')?.textContent).toBe('x');
  });

  it('strips real style attributes from multiple inline tags', () => {
    const { html, diagnostics } = render(
      '<span style="color:red">x</span> <span style="color:blue">y</span>',
      { platform: 'github' },
    );

    expect(diagnostics).toHaveLength(2);
    const dom = toDom(html);
    expect(dom.querySelector('[style]')).toBeNull();
    expect(dom.querySelector('span')?.textContent).toBe('x');
    expect(dom.querySelectorAll('span')[1]?.textContent).toBe('y');
    expect(dom.textContent).toContain('x');
    expect(dom.textContent).toContain('y');
  });

  it('strips styles when malformed unquoted values contain equals and quotes', () => {
    const { html, diagnostics } = render(
      '<p x=a="b style=color:red>x</p>',
      { platform: 'github' },
    );

    expect(diagnostics.length).toBeGreaterThan(0);
    const p = toDom(html).querySelector('p');
    expect(p?.hasAttribute('style')).toBe(false);
    expect(p?.textContent).toBe('x');
  });

  it('strips styles from tags with apostrophes in unquoted attributes', () => {
    const { html, diagnostics } = render(
      '<p title=it\'s style="color:red">x</p>',
      { platform: 'github' },
    );

    expect(diagnostics).toHaveLength(1);
    const p = toDom(html).querySelector('p');
    expect(p?.hasAttribute('style')).toBe(false);
    expect(p?.getAttribute('title')).toBe("it's");
  });

  it('strips styles after short and bang comment terminators', () => {
    const { html, diagnostics } = render(
      '<!-- --!><p style="color:red">x</p>\n\n<!--><p style="color:blue">y</p>\n\n<!---><p style="color:green">z</p>',
      { platform: 'github' },
    );

    expect(diagnostics.length).toBeGreaterThan(0);
    const dom = toDom(html);
    expect(dom.querySelector('[style]')).toBeNull();
    expect(dom.querySelectorAll('p')[0]?.textContent).toBe('x');
    expect(dom.querySelectorAll('p')[1]?.textContent).toBe('y');
    expect(dom.querySelectorAll('p')[2]?.textContent).toBe('z');
  });

  it('handles unquoted apostrophes without hanging the renderer', () => {
    const entry = pathToFileURL(join(process.cwd(), 'src', 'engine', 'node.js')).href;
    const script = [
      `import { createNodeEngine } from ${JSON.stringify(entry)};`,
      "const { html } = createNodeEngine().render(\"<p title=it's style='color:red'>a</p>\\n<p>bob's</p>\", { platform: 'github' });",
      "if (html.includes('style=')) process.exit(2);",
      "console.log('ok');",
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      encoding: 'utf8',
      timeout: 10000,
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('ok');
  });

  it('keeps split block raw HTML wrappers open around their body', () => {
    const { html, diagnostics } = render(
      '<div style="color:red">\n\nhello\n\n</div>',
      { platform: 'github' },
    );

    expect(diagnostics).toHaveLength(1);
    const dom = toDom(html);
    const div = dom.querySelector('div');
    expect(div).not.toBeNull();
    expect(div?.hasAttribute('style')).toBe(false);
    expect(div?.querySelector('p')?.textContent).toBe('hello');
  });

  it('keeps inline raw HTML elements wrapping their content when stripping styles', () => {
    const { html } = render('Hello <span style="color:red">raw</span> world', { platform: 'github' });
    const dom = toDom(html);
    const span = dom.querySelector('span');

    expect(span).not.toBeNull();
    expect(span?.hasAttribute('style')).toBe(false);
    expect(span?.textContent).toBe('raw');
    expect(dom.querySelector('p')?.textContent).toBe('Hello raw world');
  });

  it('does not diagnose KaTeX generated styles', () => {
    const markdown = 'Inline $x^2$ math.\n\n$$\n\\frac{1}{2}\n$$';
    const { html, diagnostics } = render(markdown, { platform: 'github' });

    expect(diagnostics).toEqual([]);
    expect(html).toContain('class="katex"');
    expect(html).toContain('style=');
  });

  it('strips raw HTML styles even when the markup uses a katex class', () => {
    const { html, diagnostics } = render(
      '<span class="katex"><b style="color:red">raw</b></span>',
      { platform: 'github' },
    );

    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].ruleId).toBe('platform/github/raw-html-style-stripped');
    const dom = toDom(html);
    expect(dom.querySelector('[style]')).toBeNull();
    expect(dom.querySelector('b')?.textContent).toBe('raw');
    expect(dom.textContent.trim()).toBe('raw');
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

  it('returns render diagnostics sorted by location', () => {
    const markdown = [
      'Inline $\\frac{$ math',
      '',
      '==highlight==',
      '',
      '<p style="color:red">x</p>',
    ].join('\n');
    const { diagnostics } = render(markdown, { platform: 'github' });

    expect(diagnostics.map((diagnostic) => diagnostic.ruleId)).toEqual([
      'katex/invalid-math',
      'platform/github/highlight-unsupported',
      'platform/github/raw-html-style-stripped',
    ]);
    expect(diagnostics).toEqual(sortDiagnostics(diagnostics));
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
