import { describe, expect, it, vi } from 'vitest';
import { createMarkdownEngine } from '../src/engine/index.js';

const engine = createMarkdownEngine();
const htmlToMarkdown = (html) => engine.htmlToMarkdown(html);

describe('htmlToMarkdown', () => {
  it('returns empty string for empty or blank input', () => {
    expect(htmlToMarkdown('')).toBe('');
    expect(htmlToMarkdown('   \n\t ')).toBe('');
    expect(htmlToMarkdown('<p></p>')).toBe('');
    expect(htmlToMarkdown(null)).toBe('');
    expect(htmlToMarkdown(undefined)).toBe('');
  });

  it('converts headings h1-h6 with blank lines', () => {
    const html = '<h1>One</h1><h2>Two</h2><h3>Three</h3><h4>Four</h4><h5>Five</h5><h6>Six</h6>';
    expect(htmlToMarkdown(html)).toBe(
      '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n',
    );
  });

  it('converts paragraphs, blocks, br and hr', () => {
    const html = '<div><p>First</p><section><p>Second</p></section><article>Third</article></div>'
      + '<p>Line 1<br>Line 2</p><hr><p>After</p>';
    expect(htmlToMarkdown(html)).toBe(
      'First\n\nSecond\n\nThird\n\nLine 1\nLine 2\n\n---\n\nAfter\n',
    );
  });

  it('converts emphasis and inline semantic tags', () => {
    const html = '<p><strong>bold</strong> <b>bold2</b> <em>em</em> <i>i</i> '
      + '<del>del</del> <s>s</s> <strike>strike</strike> <mark>mark</mark> <u>under</u></p>';
    expect(htmlToMarkdown(html)).toBe(
      '**bold** **bold2** *em* *i* ~~del~~ ~~s~~ ~~strike~~ ==mark== <u>under</u>\n',
    );
  });

  it('converts links and images including titles', () => {
    const html = '<p>See <a href="https://example.com">Example</a> and '
      + '<a href="https://example.com/a b" title="A title">space</a>.</p>'
      + '<p><img src="image/sample.webp" alt="This is an alt text." title="This is a sample image."></p>'
      + '<p><img src="x.png" alt="plain"></p>';
    expect(htmlToMarkdown(html)).toBe(
      'See [Example](https://example.com) and [space](<https://example.com/a b> "A title").\n\n'
      + '![This is an alt text.](image/sample.webp "This is a sample image.")\n\n'
      + '![plain](x.png)\n',
    );
  });

  it('converts inline code choosing a longer backtick fence', () => {
    const html = '<p>Use <code>marked</code>, <code>a`b</code>, and <code>``x``</code>.</p>';
    expect(htmlToMarkdown(html)).toBe('Use `marked`, ``a`b``, and ``` ``x`` ```.\n');
  });

  it('converts fenced code blocks preserving content and language', () => {
    const html = '<pre><code class="language-js">const a = 1;\n  if (a) {}\n</code></pre>'
      + '<pre><code class="lang-py">print("hi")</code></pre>'
      + '<pre><code>plain *not* escaped</code></pre>';
    expect(htmlToMarkdown(html)).toBe(
      '```js\nconst a = 1;\n  if (a) {}\n```\n\n'
      + '```py\nprint("hi")\n```\n\n'
      + '```\nplain *not* escaped\n```\n',
    );
  });

  it('converts nested blockquotes including inner blocks', () => {
    const html = '<blockquote><p>Outer</p><blockquote><p>Inner</p></blockquote></blockquote>';
    expect(htmlToMarkdown(html)).toBe('> Outer\n>\n> > Inner\n');
  });

  it('converts nested unordered and ordered lists with 4-space indentation', () => {
    const html = '<ul><li>Item 1</li><li>Item 2<ul><li>Nested A</li>'
      + '<li>Nested B<ol><li>Deep 1</li><li>Deep 2</li></ol></li></ul></li></ul>'
      + '<ol><li>First</li><li>Second<ol><li>Sub 1</li></ol></li></ol>';
    expect(htmlToMarkdown(html)).toBe(
      '- Item 1\n- Item 2\n    - Nested A\n    - Nested B\n        1. Deep 1\n        2. Deep 2\n\n'
      + '1. First\n2. Second\n    1. Sub 1\n',
    );
  });

  it('converts task list items for unordered and ordered lists', () => {
    const html = '<ul class="contains-task-list">'
      + '<li class="task-list-item"><input type="checkbox" checked disabled> Done</li>'
      + '<li class="task-list-item"><input type="checkbox" disabled> Todo</li></ul>'
      + '<ol><li><input type="checkbox"> First</li>'
      + '<li><input type="checkbox" checked> Second</li></ol>';
    expect(htmlToMarkdown(html)).toBe('- [x] Done\n- [ ] Todo\n\n1. [ ] First\n2. [x] Second\n');
  });

  it('converts tables with alignment, pipe escaping, and preserved column count', () => {
    const html = `<table>
      <thead>
        <tr>
          <th align="left">Left</th>
          <th align="center">Center</th>
          <th style="text-align: right">Right</th>
          <th>Plain</th>
        </tr>
      </thead>
      <tbody>
        <tr><td><strong>a</strong></td><td>p | q</td><td>r</td><td>d</td></tr>
        <tr><td>x</td><td>y</td></tr>
      </tbody>
    </table>`;
    expect(htmlToMarkdown(html)).toBe(
      '| Left | Center | Right | Plain |\n'
      + '| :--- | :---: | ---: | --- |\n'
      + '| **a** | p \\| q | r | d |\n'
      + '| x | y |  |  |\n',
    );
  });

  it('uses first row as header when no thead is present', () => {
    const html = '<table><tr><td>H1</td><td>H2</td></tr>'
      + '<tr><td>c1</td><td>c2</td></tr></table>';
    expect(htmlToMarkdown(html)).toBe('| H1 | H2 |\n| --- | --- |\n| c1 | c2 |\n');
  });

  it('falls back to inline styles for bold and underline', () => {
    const html = '<p><span style="font-weight: bold;">bold</span> '
      + '<span style="text-decoration: underline;">under</span> '
      + '<span style="font-weight: 700; text-decoration-line: underline;">both</span> '
      + '<strong style="font-weight: bold">no double</strong></p>';
    expect(htmlToMarkdown(html)).toBe('**bold** <u>under</u> **<u>both</u>** **no double**\n');
  });

  it('ignores script/style/head content and decodes entities', () => {
    const html = '<head><title>No title</title></head>'
      + '<style>.x{color:red}</style><script>alert(1)</script>'
      + '<p>Tom &amp; Jerry &lt;3 &quot;quoted&quot;</p>';
    expect(htmlToMarkdown(html)).toBe('Tom & Jerry <3 "quoted"\n');
  });

  it('parses untrusted HTML inertly via DOMParser without leaking handlers or scripts', () => {
    const spy = vi.spyOn(DOMParser.prototype, 'parseFromString');
    /** @type {any} */ (window).__xssFired = false;
    try {
      const html = '<p onclick="window.__xssFired = true">Safe</p>'
        + '<img src="x.png" onerror="window.__xssFired = true">'
        + '<script>window.__xssFired = true; alert(1)</script>'
        + '<svg onload="window.__xssFired = true"></svg>';
      const md = htmlToMarkdown(html);
      expect(md).toBe('Safe\n\n![](x.png)\n');
      expect(md).not.toMatch(/onerror|onclick|onload|alert|script/i);
      expect(/** @type {any} */ (window).__xssFired).toBe(false);
      expect(spy).toHaveBeenCalledWith(html, 'text/html');
    } finally {
      spy.mockRestore();
      delete /** @type {any} */ (window).__xssFired;
    }
  });

  it('handles malformed HTML safely', () => {
    expect(htmlToMarkdown('<p>broken <strong>bold <a href="x">link</p>')).toBe('broken **bold [link](x)**\n');
    expect(htmlToMarkdown('<div><span style="text-decoration: underline"><u>dup</span>')).toContain('<u>');
  });

  it('collapses excessive blank lines but preserves blank lines inside fenced code', () => {
    const html = '<p>a</p><div><br><br></div><p>b</p>'
      + '<pre><code>line1\n\n\nline2</code></pre>';
    expect(htmlToMarkdown(html)).toBe('a\n\nb\n\n```\nline1\n\n\nline2\n```\n');
  });

  it('converts a default preview sample to markdown shape', () => {
    const html = `<div>
      <h1>Markdown syntax guide</h1>
      <h2>Headers</h2>
      <h1>This is a Heading h1</h1>
      <h2>Emphasis</h2>
      <p><em>This text will be italic</em><br><em>This will also be italic</em></p>
      <p><strong>This text will be bold</strong><br><strong>This will also be bold</strong></p>
      <p><em>You <strong>can</strong> combine them</em></p>
      <h2>Lists</h2>
      <h3>Unordered</h3>
      <ul><li>Item 1</li><li>Item 2</li><li>Item 2a</li><li>Item 2b</li></ul>
      <h3>Ordered</h3>
      <ol><li>Item 1</li><li>Item 2</li><li>Item 3<ol><li>Item 3a</li><li>Item 3b</li></ol></li></ol>
      <h2>Images</h2>
      <p><img title="This is a sample image." alt="This is an alt text." src="image/sample.webp"></p>
      <h2>Links</h2>
      <p>You may be using <a href="https://docu-live-preview.marianoinsaurralde5.workers.dev/">Docu Live Preview</a>.</p>
      <h2>Blockquotes</h2>
      <blockquote>
        <p>Markdown is a lightweight markup language.</p>
        <blockquote><p>Markdown is often used to format readme files.</p></blockquote>
      </blockquote>
      <h2>Tables</h2>
      <table>
        <thead><tr><th>Left columns</th><th align="center">Right columns</th></tr></thead>
        <tbody>
          <tr><td>left foo</td><td align="center">right foo</td></tr>
        </tbody>
      </table>
      <h2>Blocks of code</h2>
      <pre><code>let message = 'Hello world';\nalert(message);</code></pre>
      <h2>Inline code</h2>
      <p>This web site is using <code>markedjs/marked</code>.</p>
    </div>`;

    const md = htmlToMarkdown(html);
    expect(md.startsWith('# Markdown syntax guide\n\n## Headers\n\n# This is a Heading h1\n\n')).toBe(true);
    expect(md).toContain('*This text will be italic*\n*This will also be italic*');
    expect(md).toContain('**This text will be bold**\n**This will also be bold**');
    expect(md).toContain('*You **can** combine them*');
    expect(md).toContain('- Item 1\n- Item 2\n- Item 2a\n- Item 2b');
    expect(md).toContain('1. Item 1\n2. Item 2\n3. Item 3\n    1. Item 3a\n    2. Item 3b');
    expect(md).toContain('![This is an alt text.](image/sample.webp "This is a sample image.")');
    expect(md).toContain('[Docu Live Preview](https://docu-live-preview.marianoinsaurralde5.workers.dev/)');
    expect(md).toContain(
      '> Markdown is a lightweight markup language.\n>\n> > Markdown is often used to format readme files.',
    );
    expect(md).toContain('| Left columns | Right columns |\n| --- | :---: |\n| left foo | right foo |');
    expect(md).toContain("```\nlet message = 'Hello world';\nalert(message);\n```");
    expect(md).toContain('This web site is using `markedjs/marked`.');
    expect(md.endsWith('\n')).toBe(true);
    expect(md.endsWith('\n\n')).toBe(false);
    expect(md).not.toMatch(/\n{3,}/);
  });
});
