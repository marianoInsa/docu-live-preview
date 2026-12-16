import { describe, it, expect } from 'vitest';
import { createMarkdownEngine } from '../src/engine/index.js';
import { slugifyHeading } from '../src/engine/render.js';

const engine = createMarkdownEngine();
const renderMarkdown = (markdown, options = {}) => engine.render(markdown, options).html;

function toDom(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

describe('mermaid code fences', () => {
  it('renders mermaid fences as pre.mermaid with escaped source', () => {
    const html = renderMarkdown('```mermaid\ngraph TD\n  A[Start] --> B{<tag> & "x"}\n```');
    const dom = toDom(html);
    const pre = dom.querySelector('pre.mermaid');
    expect(pre).not.toBeNull();
    expect(pre.querySelector('code')).toBeNull();
    expect(pre.textContent).toContain('graph TD');
    expect(pre.textContent).toContain('A[Start] --> B{<tag> & "x"}');
    expect(html).toContain('&lt;tag&gt;');
  });

  it('matches the language first word case-insensitively', () => {
    const html = renderMarkdown('```MERMAID extra\ngraph LR\n  X --> Y\n```');
    const dom = toDom(html);
    expect(dom.querySelector('pre.mermaid')).not.toBeNull();
    expect(dom.querySelector('pre code')).toBeNull();
  });

  it('keeps default rendering for other languages', () => {
    const html = renderMarkdown('```js\nconst x = 1;\n```');
    const dom = toDom(html);
    expect(dom.querySelector('pre.mermaid')).toBeNull();
    const code = dom.querySelector('pre code.language-js');
    expect(code).not.toBeNull();
    expect(code.textContent).toContain('const x = 1;');
  });
});

describe('heading ids and internal links', () => {
  it('adds GitHub-style ids to h1-h6', () => {
    const html = renderMarkdown('# Link Section\n\n## Another Heading\n\n### Third');
    const dom = toDom(html);
    expect(dom.querySelector('h1#link-section')).not.toBeNull();
    expect(dom.querySelector('h2#another-heading')).not.toBeNull();
    expect(dom.querySelector('h3#third')).not.toBeNull();
  });

  it('makes duplicate ids unique with -1, -2 suffixes', () => {
    const html = renderMarkdown('# Hello\n\n## Hello\n\n### Hello');
    const dom = toDom(html);
    const ids = [...dom.querySelectorAll('h1,h2,h3')].map((el) => el.id);
    expect(ids).toEqual(['hello', 'hello-1', 'hello-2']);
  });

  it('does not leak slug state between render calls', () => {
    const first = toDom(renderMarkdown('# Hello'));
    const second = toDom(renderMarkdown('# Hello'));
    expect(first.querySelector('h1').id).toBe('hello');
    expect(second.querySelector('h1').id).toBe('hello');
  });

  it('strips markdown/inline HTML, punctuation and handles unicode and empty slugs', () => {
    const html = renderMarkdown('# **Bold** &amp; _Italic_!\n\n## A <span>B</span> C\n\n### !!!\n\n#### Año Nuevo');
    const dom = toDom(html);
    const ids = [...dom.querySelectorAll('h1,h2,h3,h4')].map((el) => el.id);
    expect(ids[0]).toBe('bold-italic');
    expect(ids[1]).toBe('a-b-c');
    expect(ids[2]).toBe('section');
    expect(ids[3]).toBe('año-nuevo');
    expect(slugifyHeading('Hello, World!')).toBe('hello-world');
  });

  it('keeps heading ids that collide with document properties', () => {
    const html = renderMarkdown('# Title\n\n## Body\n\n[go](#title)');
    const dom = toDom(html);
    expect(dom.querySelector('h1#title')).not.toBeNull();
    expect(dom.querySelector('h2#body')).not.toBeNull();
    expect(dom.querySelector('a').getAttribute('href')).toBe('#title');
  });

  it('keeps internal links pointing to heading ids', () => {
    const html = renderMarkdown('[Go to section](#link-section)\n\n# Link Section');
    const dom = toDom(html);
    const link = dom.querySelector('a');
    expect(link.getAttribute('href')).toBe('#link-section');
    expect(link.textContent).toBe('Go to section');
  });
});

describe('KaTeX math', () => {
  it('renders inline math $E = mc^2$', () => {
    const html = renderMarkdown('Energy is $E = mc^2$ today.');
    const dom = toDom(html);
    expect(dom.querySelector('.katex')).not.toBeNull();
    expect(html).toContain('class="katex"');
    expect(html).not.toContain('$E');
    expect(dom.textContent).toContain('Energy is');
    expect(dom.textContent).toContain('today.');
  });

  it('renders inline math at any position: parentheses and sentence punctuation', () => {
    const parens = renderMarkdown('See ($Q$).');
    const parensDom = toDom(parens);
    expect(parensDom.querySelector('.katex')).not.toBeNull();
    expect(parensDom.textContent.startsWith('See (')).toBe(true);
    expect(parensDom.textContent.trim().endsWith(').')).toBe(true);
    expect(parens).not.toContain('$Q$');

    const queries = renderMarkdown('Try queries ($Q$).');
    const queriesDom = toDom(queries);
    expect(queriesDom.querySelector('.katex')).not.toBeNull();
    expect(queriesDom.textContent).toContain('Try queries (');
    expect(queries).not.toContain('$Q$');
  });

  it('renders display math $$...$$ on one line', () => {
    const html = renderMarkdown('$$Recall@K = \\frac{A}{B}$$');
    const dom = toDom(html);
    expect(dom.querySelector('.katex-display')).not.toBeNull();
    expect(dom.querySelector('.katex')).not.toBeNull();
    expect(html).not.toContain('$$');
    expect(dom.querySelector('p')).toBeNull();
  });

  it('renders multiline display math blocks', () => {
    const html = renderMarkdown('Before\n\n$$\na^2 + b^2 = c^2\n$$\n\nAfter');
    const dom = toDom(html);
    expect(dom.querySelector('.katex-display')).not.toBeNull();
    expect(dom.querySelectorAll('p').length).toBe(2);
    expect(dom.textContent).toContain('Before');
    expect(dom.textContent).toContain('After');
    expect(html).not.toContain('$$');
  });

  it('keeps escaped dollars literal', () => {
    const html = renderMarkdown('Price is \\$5 and \\$x$ here.');
    const dom = toDom(html);
    expect(dom.querySelector('.katex')).toBeNull();
    expect(dom.textContent).toContain('Price is $5 and $x$ here.');
  });

  it('keeps currency literal', () => {
    for (const input of ['$5 and $10', '$5-$10', 'Costs $5-$10 total']) {
      const html = renderMarkdown(input);
      const dom = toDom(html);
      expect(dom.querySelector('.katex')).toBeNull();
      expect(dom.textContent).toContain(input);
    }
  });

  it('keeps math literal inside inline code and fenced code', () => {
    const inline = renderMarkdown('Use `$x^2$` here.');
    const inlineDom = toDom(inline);
    expect(inlineDom.querySelector('.katex')).toBeNull();
    expect(inlineDom.querySelector('code').textContent).toBe('$x^2$');

    const fenced = renderMarkdown('```\n$$\nx^2\n$$\n```');
    const fencedDom = toDom(fenced);
    expect(fencedDom.querySelector('.katex')).toBeNull();
    expect(fencedDom.querySelector('pre code').textContent).toContain('x^2');
  });

  it('does not throw on invalid or malformed LaTeX', () => {
    expect(() => renderMarkdown('Inline $\\frac{$ math')).not.toThrow();
    expect(() => renderMarkdown('$$\\frac{$$')).not.toThrow();
    expect(() => renderMarkdown('Unclosed $x + y')).not.toThrow();
    expect(() => renderMarkdown('$$\nnever closed')).not.toThrow();
    const malformed = renderMarkdown('Inline $\\frac{$ math');
    expect(typeof malformed).toBe('string');
    expect(malformed).toContain('math');
  });

  it('returns render diagnostics for malformed math through the engine', () => {
    const malformed = engine.render('Inline $\\frac{$ math', { file: 'note.md' });
    expect(malformed.html).toContain('math');
    expect(malformed.diagnostics).toHaveLength(1);
    expect(malformed.diagnostics[0]).toMatchObject({
      ruleId: 'katex/invalid-math',
      severity: 'error',
      source: 'katex',
      location: { file: 'note.md', line: 1, column: 8 },
    });

    const valid = engine.render('$x^2$');
    expect(valid.diagnostics).toEqual([]);
  });

  it('retains KaTeX spans and MathML after DOMPurify', () => {
    const html = renderMarkdown('$a^2 + b^2 = c^2$');
    expect(html).toContain('class="katex"');
    expect(html).toContain('katex-mathml');
    expect(html).toContain('<math');
  });

  it('does not break normal paragraphs', () => {
    const html = renderMarkdown('First paragraph.\n\nSecond **paragraph** with $x$ math.\n\nThird.');
    const dom = toDom(html);
    expect(dom.querySelectorAll('p').length).toBe(3);
    expect(dom.querySelectorAll('.katex').length).toBe(1);
    expect(dom.querySelector('strong').textContent).toBe('paragraph');
  });
});

describe('emoji shortcodes', () => {
  it('renders known shortcodes as span.emoji with role and aria-label', () => {
    const html = renderMarkdown('Hi :smile: and :x:!');
    const dom = toDom(html);
    const spans = [...dom.querySelectorAll('span.emoji')];
    expect(spans.length).toBe(2);
    expect(spans[0].getAttribute('role')).toBe('img');
    expect(spans[0].getAttribute('aria-label')).toBe(':smile:');
    expect(spans[0].textContent).toBe('😄');
    expect(spans[1].getAttribute('aria-label')).toBe(':x:');
    expect(spans[1].textContent).toBe('❌');
  });

  it('supports shortcode characters plus and minus', () => {
    const html = renderMarkdown(':smile: :+1: :non-existent-emoji:');
    const dom = toDom(html);
    const spans = dom.querySelectorAll('span.emoji');
    expect(spans.length).toBe(2);
    expect(dom.textContent).toContain(':non-existent-emoji:');
  });

  it('leaves unknown shortcodes unchanged', () => {
    const html = renderMarkdown('Unknown :not_an_emoji_xyz: stays.');
    const dom = toDom(html);
    expect(dom.querySelector('span.emoji')).toBeNull();
    expect(dom.querySelector('p').textContent).toBe('Unknown :not_an_emoji_xyz: stays.');
  });

  it('does not transform shortcodes in inline code or fenced code', () => {
    const inline = renderMarkdown('Use `:smile:` literally');
    const inlineDom = toDom(inline);
    expect(inlineDom.querySelector('span.emoji')).toBeNull();
    expect(inlineDom.querySelector('code').textContent).toBe(':smile:');

    const fenced = renderMarkdown('```\n:x: :smile:\n```');
    const fencedDom = toDom(fenced);
    expect(fencedDom.querySelector('span.emoji')).toBeNull();
    expect(fencedDom.querySelector('pre code').textContent).toContain(':x: :smile:');
  });
});

describe('highlight ==text==', () => {
  it('renders ==text== as mark', () => {
    const html = renderMarkdown('This is ==very important== text.');
    const dom = toDom(html);
    const mark = dom.querySelector('mark');
    expect(mark).not.toBeNull();
    expect(mark.textContent).toBe('very important');
    expect(dom.querySelector('p').textContent).toBe('This is very important text.');
  });

  it('supports multiple highlights and inline markup inside', () => {
    const html = renderMarkdown('==one== and ==**two**==');
    const dom = toDom(html);
    const marks = [...dom.querySelectorAll('mark')];
    expect(marks.length).toBe(2);
    expect(marks[0].textContent).toBe('one');
    expect(marks[1].querySelector('strong').textContent).toBe('two');
  });

  it('does not corrupt === or transform inside code', () => {
    const triple = renderMarkdown('a === b');
    const tripleDom = toDom(triple);
    expect(tripleDom.querySelector('mark')).toBeNull();
    expect(tripleDom.querySelector('p').textContent).toBe('a === b');

    const inline = renderMarkdown('Use `==x==` here');
    const inlineDom = toDom(inline);
    expect(inlineDom.querySelector('mark')).toBeNull();
    expect(inlineDom.querySelector('code').textContent).toBe('==x==');

    const fenced = renderMarkdown('```\n==not mark==\n```');
    const fencedDom = toDom(fenced);
    expect(fencedDom.querySelector('mark')).toBeNull();
    expect(fencedDom.querySelector('pre code').textContent).toContain('==not mark==');
  });
});

describe('GFM alerts', () => {
  for (const [marker, type, title] of [
    ['NOTE', 'note', 'Note'],
    ['TIP', 'tip', 'Tip'],
    ['IMPORTANT', 'important', 'Important'],
    ['WARNING', 'warning', 'Warning'],
    ['CAUTION', 'caution', 'Caution'],
  ]) {
    it(`renders > [!${marker}] as markdown-alert-${type}`, () => {
      const html = renderMarkdown(`> [!${marker}]\n> Useful **info**`);
      const dom = toDom(html);
      const alert = dom.querySelector(`div.markdown-alert.markdown-alert-${type}`);
      expect(alert).not.toBeNull();
      expect(alert.querySelector('.markdown-alert-title').textContent).toBe(title);
      expect(alert.querySelector('strong').textContent).toBe('info');
      expect(alert.textContent).not.toContain(`[!${marker}]`);
      expect(dom.querySelector('blockquote')).toBeNull();
    });
  }

  it('renders paragraph, list and nested blockquote body content', () => {
    const html = renderMarkdown('> [!NOTE]\n> Useful **info**\n>\n> - item one\n> - item two\n>\n> > nested quote');
    const dom = toDom(html);
    const alert = dom.querySelector('.markdown-alert-note');
    expect(alert).not.toBeNull();
    expect(alert.querySelector('p strong').textContent).toBe('info');
    expect(alert.querySelectorAll('ul li').length).toBe(2);
    expect(alert.querySelector('blockquote').textContent).toContain('nested quote');
    expect(alert.textContent).not.toContain('[!NOTE]');
  });

  it('is case-insensitive and supports marker-only first line', () => {
    const lower = toDom(renderMarkdown('> [!warning]\n> Be careful'));
    expect(lower.querySelector('.markdown-alert-warning .markdown-alert-title').textContent).toBe('Warning');

    const separate = toDom(renderMarkdown('> [!NOTE]\n>\n> Body paragraph'));
    const alert = separate.querySelector('.markdown-alert-note');
    expect(alert).not.toBeNull();
    expect(alert.querySelector('.markdown-alert-title').textContent).toBe('Note');
    expect(alert.textContent).toContain('Body paragraph');
    expect(alert.querySelectorAll(':scope > p').length).toBe(2); // title + body
  });

  it('supports body text on the same line after marker', () => {
    const dom = toDom(renderMarkdown('> [!TIP] Same line **body**'));
    const alert = dom.querySelector('.markdown-alert-tip');
    expect(alert).not.toBeNull();
    expect(alert.querySelector('strong').textContent).toBe('body');
    expect(alert.textContent).not.toContain('[!TIP]');
  });

  it('leaves normal blockquotes as blockquote', () => {
    const html = renderMarkdown('> Just a **normal** quote\n> second line');
    const dom = toDom(html);
    expect(dom.querySelector('.markdown-alert')).toBeNull();
    const quote = dom.querySelector('blockquote');
    expect(quote).not.toBeNull();
    expect(quote.querySelector('strong').textContent).toBe('normal');
  });
});

describe('task lists', () => {
  it('adds task list classes to unordered lists and checkboxes', () => {
    const html = renderMarkdown('- [ ] todo\n- [x] done');
    const dom = toDom(html);
    const ul = dom.querySelector('ul.contains-task-list');
    expect(ul).not.toBeNull();
    const items = [...ul.querySelectorAll('li.task-list-item')];
    expect(items.length).toBe(2);
    const inputs = /** @type {HTMLInputElement[]} */ ([...ul.querySelectorAll('input.task-list-item-checkbox')]);
    expect(inputs.length).toBe(2);
    for (const input of inputs) {
      expect(input.type).toBe('checkbox');
      expect(input.disabled).toBe(true);
    }
    expect(inputs[0].checked).toBe(false);
    expect(inputs[1].checked).toBe(true);
    expect(items[0].textContent).toContain('todo');
    expect(items[1].textContent).toContain('done');
  });

  it('adds contains-task-list to ordered task lists', () => {
    const dom = toDom(renderMarkdown('1. [ ] first\n2. [x] second'));
    const ol = dom.querySelector('ol.contains-task-list');
    expect(ol).not.toBeNull();
    expect(ol.querySelectorAll('li.task-list-item').length).toBe(2);
    expect(ol.querySelectorAll('input.task-list-item-checkbox').length).toBe(2);
  });

  it('leaves normal lists unaffected', () => {
    const dom = toDom(renderMarkdown('- one\n- two'));
    const ul = dom.querySelector('ul');
    expect(ul).not.toBeNull();
    expect(ul.classList.contains('contains-task-list')).toBe(false);
    expect(dom.querySelector('li.task-list-item')).toBeNull();
    expect(dom.querySelector('input')).toBeNull();
    expect(dom.querySelectorAll('li').length).toBe(2);
  });
});

describe('githubMode raw HTML handling', () => {
  const htmlInput = '<p style="text-align:center">hi</p>';

  it('regular mode preserves inline HTML styles', () => {
    const html = renderMarkdown(htmlInput);
    const p = toDom(html).querySelector('p');
    expect(p).not.toBeNull();
    expect(p.textContent).toBe('hi');
    expect(p.getAttribute('style')).toContain('text-align');
    expect(p.getAttribute('style')).toContain('center');
  });

  it('github mode strips style attributes', () => {
    const html = renderMarkdown(htmlInput, { platform: 'github' });
    const p = toDom(html).querySelector('p');
    expect(p).not.toBeNull();
    expect(p.textContent).toBe('hi');
    expect(p.hasAttribute('style')).toBe(false);
    expect(html).not.toContain('text-align');
  });

  it('strips scripts, event handlers and javascript: links in both modes', () => {
    const attack = [
      '<script>window.pwned = true</script>',
      '<img src="x" onerror="window.pwned = true" alt="img">',
      '<div onclick="window.pwned = true">click</div>',
      '[bad link](javascript:alert(1))',
    ].join('\n\n');

    for (const platform of ['docu', 'github']) {
      const html = renderMarkdown(attack, { platform });
      const dom = toDom(html);
      expect(dom.querySelector('script')).toBeNull();
      expect(html).not.toContain('onerror');
      expect(html).not.toContain('onclick');
      expect(html).not.toContain('javascript:');
      expect(dom.querySelector('img').getAttribute('onerror')).toBeNull();
      expect(dom.querySelector('div').getAttribute('onclick')).toBeNull();
      const anchor = dom.querySelector('a');
      expect(anchor.getAttribute('href')).toBeNull();
    }
  });

  it('github mode keeps KaTeX styles while stripping raw HTML styles', () => {
    const html = renderMarkdown('$x^2$', { platform: 'github' });
    const dom = toDom(html);
    const katex = dom.querySelector('.katex');
    expect(katex).not.toBeNull();
    expect(html).toContain('style=');
    expect(katex.querySelector('[style]')).not.toBeNull();
  });

  it('regular mode still keeps safe inline styles alongside sanitization', () => {
    const html = renderMarkdown('<span style="color: red" onclick="evil()">text</span>');
    const dom = toDom(html);
    const span = dom.querySelector('span');
    expect(span.getAttribute('style')).toContain('color');
    expect(span.hasAttribute('onclick')).toBe(false);
  });
});

describe('default markdown features', () => {
  it('preserves tables, images, links, code, blockquotes, strong and em', () => {
    const markdown = [
      '# Title',
      '',
      '| Left | Center | Right |',
      '| :--- | :---: | ---: |',
      '| a | b | c |',
      '',
      '![alt text](/img.png "title")',
      '',
      '[Example](https://example.com)',
      '',
      'Inline `code` and **strong** and *em*.',
      '',
      '> quote',
      '',
      '```js',
      'const y = 2;',
      '```',
    ].join('\n');
    const html = renderMarkdown(markdown);
    const dom = toDom(html);
    expect(dom.querySelector('h1#title')).not.toBeNull();
    expect(dom.querySelectorAll('table th').length).toBe(3);
    expect(dom.querySelectorAll('table td').length).toBe(3);
    expect(dom.querySelector('table th:nth-child(2)').getAttribute('align')).toBe('center');
    const img = dom.querySelector('img');
    expect(img.getAttribute('src')).toBe('/img.png');
    expect(img.getAttribute('alt')).toBe('alt text');
    expect(dom.querySelector('a').getAttribute('href')).toBe('https://example.com');
    expect(dom.querySelector('p code').textContent).toBe('code');
    expect(dom.querySelector('strong').textContent).toBe('strong');
    expect(dom.querySelector('em').textContent).toBe('em');
    expect(dom.querySelector('blockquote').textContent).toContain('quote');
    expect(dom.querySelector('pre code.language-js').textContent).toContain('const y = 2;');
  });
});
