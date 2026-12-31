import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function blobToText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
import {
  buildDocHtml,
  buildStandaloneHtml,
  chunkByHeight,
  collectDocumentStyles,
  computePageStarts,
  downloadBlob,
  exportDoc,
  exportHtml,
  getDocumentTitle,
  inlineTableStyles,
  paginateContent,
  sanitizeFilename,
} from '../src/export.js';

describe('getDocumentTitle', () => {
  it('uses first level-1 heading', () => {
    expect(getDocumentTitle('intro\n\n# My Title\n## Sub')).toBe('My Title');
  });

  it('strips trailing hashes and trims', () => {
    expect(getDocumentTitle('  #  Hello World  #  ')).toBe('Hello World');
  });

  it('falls back to first non-empty line with markers stripped', () => {
    expect(getDocumentTitle('- List item title\nmore')).toBe('List item title');
    expect(getDocumentTitle('\n\n> quoted title')).toBe('quoted title');
    expect(getDocumentTitle('1. Ordered title')).toBe('Ordered title');
  });

  it('truncates long titles to 80 chars', () => {
    const long = 'a'.repeat(120);
    expect(getDocumentTitle(long).length).toBe(80);
  });

  it('returns fallback for empty markdown', () => {
    expect(getDocumentTitle('')).toBe('document');
    expect(getDocumentTitle('   \n\n', 'fallback')).toBe('fallback');
  });
});

describe('sanitizeFilename', () => {
  it('replaces forbidden characters and collapses spaces', () => {
    expect(sanitizeFilename('a/b\\c:d*e?f"g<h>i|j\nk\rl\tm')).toBe('a b c d e f g h i j k l m');
  });

  it('trims and falls back when empty', () => {
    expect(sanitizeFilename('  hello   world  ')).toBe('hello world');
    expect(sanitizeFilename('   ')).toBe('document');
    expect(sanitizeFilename('///', 'untitled')).toBe('untitled');
  });
});

describe('buildStandaloneHtml', () => {
  it('builds a full document with escaped title and embedded styles', () => {
    const html = buildStandaloneHtml({
      bodyHtml: '<h1>Hi</h1>',
      title: '<script>&"\'x',
      styles: '.custom { color: red; }',
    });
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('&lt;script&gt;&amp;&quot;&#39;x');
    expect(html).not.toContain('<title><script>');
    expect(html).toContain('.custom { color: red; }');
    expect(html).toContain('max-width: 980px');
    expect(html).toContain('<article class="markdown-body">');
    expect(html).toContain('<h1>Hi</h1>');
    expect(html).toContain('background: #ffffff');
  });
});

describe('buildDocHtml', () => {
  it('builds Word-compatible HTML with namespaces and basic styles', () => {
    const html = buildDocHtml({ bodyHtml: '<table><tr><td>x</td></tr></table>', title: 'A & B' });
    expect(html).toContain('xmlns:o="urn:schemas-microsoft-com:office:office"');
    expect(html).toContain('xmlns:w="urn:schemas-microsoft-com:office:word"');
    expect(html).toContain('xmlns="http://www.w3.org/TR/REC-html40"');
    expect(html).toContain('charset="utf-8"');
    expect(html).toContain('<title>A &amp; B</title>');
    expect(html).toContain('Calibri');
    expect(html).toContain('border-collapse: collapse');
    expect(html).toContain('th, td { border');
    expect(html).toContain('<article class="markdown-body">');
    expect(html).toContain('<table><tr><td>x</td></tr></table>');
    expect(html).not.toMatch(/<link\b|<script\b|\bsrc=|\bhref=|url\(/);
  });

  it('embeds custom styles before base styles and escapes title', () => {
    const html = buildDocHtml({
      bodyHtml: '<p>x</p>',
      title: '<img src=x>&"\'',
      styles: '.katex { font-family: KaTeX_Main; }',
    });
    expect(html).toContain('&lt;img src=x&gt;&amp;&quot;&#39;');
    expect(html).not.toContain('<title><img');
    expect(html).toContain('.katex { font-family: KaTeX_Main; }');
    expect(html.indexOf('.katex { font-family: KaTeX_Main; }')).toBeLessThan(html.indexOf('Calibri'));
  });
});

describe('collectDocumentStyles', () => {
  it('collects rules and style tags, rewrites relative urls, skips inaccessible sheets', () => {
    const fakeDoc = /** @type {any} */ ({
      baseURI: 'https://example.com/app/page.html',
      styleSheets: [
        {
          href: 'https://example.com/app/css/main.css',
          cssRules: [
            { cssText: '.a { background: url("img/bg.png"); }' },
            { cssText: '.b { background: url(data:image/png;base64,AAAA); }' },
            { cssText: '.c { background: url(https://cdn.example.com/x.png); }' },
          ],
        },
        {
          get cssRules() {
            throw new Error('SecurityError');
          },
        },
      ],
      querySelectorAll: () => [{ textContent: '.d { background: url(../d.png); }' }],
    });
    const css = collectDocumentStyles(fakeDoc);
    expect(css).toContain('url("https://example.com/app/css/img/bg.png")');
    expect(css).toContain('url(data:image/png;base64,AAAA)');
    expect(css).toContain('url(https://cdn.example.com/x.png)');
    expect(css).toContain('url(https://example.com/d.png)');
  });

  it('collects a style element from a real document and tolerates missing sheets', () => {
    const style = document.createElement('style');
    style.dataset.exportStyle = '';
    style.textContent = '.from-tag { color: rgb(1, 2, 3); }';
    document.head.appendChild(style);
    try {
      const css = collectDocumentStyles(document);
      expect(css).toContain('.from-tag');
    } finally {
      style.remove();
    }
  });

  it('keeps only active export styles and non-editor linked sheets, without duplicates', () => {
    const app = document.createElement('style');
    app.id = 'app-css';
    app.dataset.exportStyle = '';
    app.textContent = '.app-shell { display: block; }';

    const light = document.createElement('style');
    light.id = 'preview-theme-light';
    light.setAttribute('media', 'all');
    light.dataset.exportStyle = '';
    light.textContent = '.theme-light { color: #111; }';

    const dark = document.createElement('style');
    dark.id = 'preview-theme-dark';
    dark.setAttribute('media', 'not all');
    dark.dataset.exportStyle = '';
    dark.textContent = '.theme-dark { color: #222; }';

    const unmarked = document.createElement('style');
    unmarked.textContent = '.editor-only-style-tag { color: red; }';

    const editorLink = document.createElement('link');
    editorLink.rel = 'stylesheet';
    editorLink.href = 'https://example.com/app/editor.css';
    editorLink.dataset.editorStyle = '';

    const katexLink = document.createElement('link');
    katexLink.rel = 'stylesheet';
    katexLink.href = 'https://example.com/app/katex.css';

    const printLink = document.createElement('link');
    printLink.rel = 'stylesheet';
    printLink.media = 'print';
    printLink.href = 'https://example.com/app/print.css';

    const exportStyles = [app, light, dark, unmarked];
    const fakeDoc = /** @type {any} */ ({
      baseURI: 'https://example.com/app/page.html',
      querySelectorAll(selector) {
        if (selector !== 'style[data-export-style]') return [];
        return exportStyles.filter((el) => el.hasAttribute('data-export-style'));
      },
      styleSheets: [
        { ownerNode: app, href: null, cssRules: [{ cssText: '.app-shell { display: block; }' }] },
        { ownerNode: dark, href: null, cssRules: [{ cssText: '.theme-dark { color: #222; }' }] },
        {
          ownerNode: editorLink,
          href: editorLink.href,
          cssRules: [{ cssText: '.monaco-editor { display: flex; }' }],
        },
        {
          ownerNode: katexLink,
          href: katexLink.href,
          cssRules: [{ cssText: '.katex { font-family: KaTeX_Main; }' }],
        },
        {
          ownerNode: printLink,
          href: printLink.href,
          cssRules: [{ cssText: '.print-only { display: none; }' }],
        },
      ],
    });

    const css = collectDocumentStyles(fakeDoc);
    expect(css).toContain('.app-shell');
    expect(css).toContain('.theme-light');
    expect(css).toContain('.katex');
    expect(css).not.toContain('.theme-dark');
    expect(css).not.toContain('.monaco-editor');
    expect(css).not.toContain('.editor-only-style-tag');
    expect(css).not.toContain('.print-only');
    expect(css.match(/\.app-shell/g)).toHaveLength(1);
    expect(css.match(/\.theme-light/g)).toHaveLength(1);
    expect(css.match(/\.katex/g)).toHaveLength(1);
  });
});

describe('downloadBlob / exportHtml / exportDoc', () => {
  let createObjectURL;
  let revokeObjectURL;
  let clickSpy;

  beforeEach(() => {
    vi.useFakeTimers();
    createObjectURL = vi.fn(() => 'blob:mock-url');
    revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('downloadBlob creates object url, clicks anchor and revokes later', () => {
    downloadBlob(new Blob(['x']), 'file.txt');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    const anchor = clickSpy.mock.instances[0];
    expect(anchor.download).toBe('file.txt');
    expect(anchor.href).toBe('blob:mock-url');
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });

  it('exportHtml builds html blob and returns sanitized filename', async () => {
    const filename = exportHtml({ bodyHtml: '<p>hi</p>', title: 'my/doc', styles: '.x{}' });
    expect(filename).toBe('my doc.html');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe('text/html;charset=utf-8');
    vi.useRealTimers();
    const text = await blobToText(blob);
    expect(text).toContain('<article class="markdown-body">');
    expect(text).toContain('<p>hi</p>');
    expect(clickSpy).toHaveBeenCalled();
  });

  it('exportDoc builds msword blob and returns sanitized .doc filename', async () => {
    const filename = exportDoc({ bodyHtml: '<p>hi</p>', title: 'Report: 1' });
    expect(filename).toBe('Report 1.doc');
    const blob = createObjectURL.mock.calls[0][0];
    expect(blob.type).toBe('application/msword');
    vi.useRealTimers();
    const text = await blobToText(blob);
    expect(text).toContain('xmlns:o=');
    expect(text).toContain('<p>hi</p>');
  });

  it('exportDoc uses provided styles over collected document styles', async () => {
    const style = document.createElement('style');
    style.dataset.exportStyle = '';
    style.textContent = '.from-document { color: blue; }';
    document.head.appendChild(style);
    try {
      const filename = exportDoc({
        bodyHtml: '<p>hi</p>',
        title: 'Styled',
        styles: '.provided { color: red; }',
      });
      expect(filename).toBe('Styled.doc');
      const blob = createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe('application/msword');
      vi.useRealTimers();
      const text = await blobToText(blob);
      expect(text).toContain('.provided { color: red; }');
      expect(text).not.toContain('.from-document');
      expect(text).toContain('border-collapse: collapse');
      expect(clickSpy).toHaveBeenCalled();
    } finally {
      style.remove();
    }
  });

  it('exportDoc defaults to collectDocumentStyles from document', async () => {
    const style = document.createElement('style');
    style.dataset.exportStyle = '';
    style.textContent = '.katex { font-family: KaTeX_Main; } .alert-note { color: blue; }';
    document.head.appendChild(style);
    try {
      const filename = exportDoc({ bodyHtml: '<p>math</p>', title: 'Default' });
      expect(filename).toBe('Default.doc');
      const blob = createObjectURL.mock.calls[0][0];
      expect(blob.type).toBe('application/msword');
      vi.useRealTimers();
      const text = await blobToText(blob);
      expect(text).toContain('.katex');
      expect(text).toContain('.alert-note');
      expect(text).not.toMatch(/<script\b/);
      expect(text).toContain('xmlns:w=');
    } finally {
      style.remove();
    }
  });
});

describe('inlineTableStyles', () => {
  it('inlines table cell styles and absolutizes img/a urls', () => {
    const container = document.createElement('div');
    container.innerHTML = `
      <table>
        <thead><tr><th style="border: 1px solid rgb(10, 20, 30); background-color: rgb(255, 238, 170); padding: 4px; color: rgb(200, 0, 0);">Head</th></tr></thead>
        <tbody><tr><td style="border: 2px solid rgb(1, 2, 3); background-color: rgb(240, 240, 240); padding: 6px; text-align: center;">Cell <img src="images/pic.png"></td></tr></tbody>
      </table>
      <a href="docs/guide.md">Guide</a>
      <a href="#section">Local</a>
      <a href="mailto:a@b.c">Mail</a>
      <img src="data:image/png;base64,AAAA">
      <img src="https://cdn.example.com/x.png">
    `;
    document.body.appendChild(container);
    try {
      const html = inlineTableStyles(container);
      const holder = document.createElement('div');
      holder.innerHTML = html;
      const th = holder.querySelector('th');
      const td = holder.querySelector('td');
      expect(th.style.border).toMatch(/1px solid/);
      expect(th.style.backgroundColor || th.style.background).toBeTruthy();
      expect(th.style.padding).toMatch(/4px/);
      expect(th.style.color).toBeTruthy();
      expect(td.style.border).toMatch(/2px solid/);
      expect(td.style.backgroundColor || td.style.background).toBeTruthy();
      expect(td.style.padding).toMatch(/6px/);
      expect(th.getAttribute('style')).toContain('border');

      const img = td.querySelector('img');
      expect(img.getAttribute('src')).toBe(new URL('images/pic.png', document.baseURI).href);

      const links = holder.querySelectorAll('a');
      expect(links[0].getAttribute('href')).toBe(new URL('docs/guide.md', document.baseURI).href);
      expect(links[1].getAttribute('href')).toBe('#section');
      expect(links[2].getAttribute('href')).toBe('mailto:a@b.c');

      const imgs = holder.querySelectorAll('img');
      expect(imgs[1].getAttribute('src')).toBe('data:image/png;base64,AAAA');
      expect(imgs[2].getAttribute('src')).toBe('https://cdn.example.com/x.png');
    } finally {
      container.remove();
    }
  });

  it('copies computed styles onto cells that had no inline style', () => {
    const style = document.createElement('style');
    style.textContent = '.styled-table td { border: 3px solid rgb(9, 8, 7); background-color: rgb(1, 2, 3); padding: 5px; }';
    document.head.appendChild(style);
    const container = document.createElement('div');
    container.innerHTML = '<table class="styled-table"><tr><td>Cell</td></tr></table>';
    document.body.appendChild(container);
    try {
      const html = inlineTableStyles(container);
      const holder = document.createElement('div');
      holder.innerHTML = html;
      const td = holder.querySelector('td');
      expect(td.getAttribute('style') || '').not.toBe('');
      expect(td.style.border).toMatch(/3px solid/);
      expect(td.style.backgroundColor || td.style.background).toBeTruthy();
      expect(td.style.padding).toMatch(/5px/);
    } finally {
      container.remove();
      style.remove();
    }
  });
});

describe('computePageStarts', () => {
  it('returns [0] for empty blocks', () => {
    expect(computePageStarts([], 1000)).toEqual([0]);
  });

  it('returns [0] when everything fits on one page', () => {
    const blocks = [
      { top: 0, bottom: 100 },
      { top: 120, bottom: 300 },
    ];
    expect(computePageStarts(blocks, 1000)).toEqual([0]);
  });

  it('sorts blocks by top and cuts at block boundaries', () => {
    const blocks = [
      { top: 600, bottom: 700 },
      { top: 0, bottom: 400 },
      { top: 400, bottom: 600 },
      { top: 1100, bottom: 1200 },
    ];
    // maxHeight 800: blocks 0-700 fit; next block starts 1100 > 800, cut at 1100 (gap kept)
    expect(computePageStarts(blocks, 800)).toEqual([0, 1100]);
  });

  it('moves a whole block that does not fit to next page', () => {
    const blocks = [
      { top: 0, bottom: 600 },
      { top: 600, bottom: 1000 },
      { top: 1000, bottom: 1100 },
    ];
    // page 0..800: first fits, second doesn't and starts at 600 (>0) -> cut at 600
    expect(computePageStarts(blocks, 800)).toEqual([0, 600]);
  });

  it('splits a block taller than a page across multiple pages', () => {
    const blocks = [{ top: 0, bottom: 2500 }];
    expect(computePageStarts(blocks, 1000)).toEqual([0, 1000, 2000]);
  });

  it('handles an exact multiple tall block without extra blank page', () => {
    expect(computePageStarts([{ top: 0, bottom: 3000 }], 1000)).toEqual([0, 1000, 2000]);
  });

  it('continues normally after a tall block', () => {
    const blocks = [
      { top: 0, bottom: 1500 },
      { top: 1500, bottom: 1600 },
      { top: 1600, bottom: 2600 },
    ];
    // 0..1000 cuts inside tall block -> 1000; 1000..2000: tall ends 1500, 1500-1600 fits, 1600-2600 doesn't and starts 1600>1000 -> cut 1600; 1600..2600 fits
    expect(computePageStarts(blocks, 1000)).toEqual([0, 1000, 1600]);
  });

  it('never returns duplicate or non-increasing starts', () => {
    const blocks = [
      { top: 0, bottom: 100 },
      { top: 100, bottom: 100 }, // zero-height
      { top: 100, bottom: 900.5 },
    ];
    const starts = computePageStarts(blocks, 800);
    expect(starts[0]).toBe(0);
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i]).toBeGreaterThan(starts[i - 1]);
    }
    // 0..800 cuts before block starting at 100; page at 100 hits 900.5 > 900 and cuts inside at 900.
    expect(starts).toEqual([0, 100, 900]);
  });

  it('throws on non-positive maxHeight', () => {
    expect(() => computePageStarts([], 0)).toThrow();
    expect(() => computePageStarts([], -5)).toThrow();
  });
});

function makeContainer(html) {
  const container = document.createElement('div');
  container.innerHTML = html;
  return container;
}

function attrMeasure(el) {
  return Number(el.getAttribute?.('data-h') || 0);
}

function makeListItems(count, height = 30) {
  return Array.from({ length: count }, (_, i) => `<li data-h="${height}">item ${i + 1}</li>`).join('');
}

describe('chunkByHeight', () => {
  it('groups items up to maxHeight and starts a new chunk after overflow', () => {
    expect(chunkByHeight([10, 20, 15], 30, (n) => n)).toEqual([[10, 20], [15]]);
  });

  it('puts an oversized item in its own chunk', () => {
    expect(chunkByHeight([100, 10, 20], 50, (n) => n)).toEqual([[100], [10, 20]]);
  });

  it('throws on non-positive maxHeight', () => {
    expect(() => chunkByHeight([], 0, (n) => n)).toThrow();
    expect(() => chunkByHeight([], -5, (n) => n)).toThrow();
  });
});

describe('paginateContent', () => {
  it('paginates short blocks by measured height without moving originals', () => {
    const container = makeContainer(
      '<p data-h="60">a</p><p data-h="60">b</p><p data-h="30">c</p>'
    );
    const pages = paginateContent(container, 100, attrMeasure);
    expect(pages).toHaveLength(2);
    expect(Array.from(pages[0].children).map((n) => n.textContent)).toEqual(['a']);
    expect(Array.from(pages[1].children).map((n) => n.textContent)).toEqual(['b', 'c']);
    expect(pages[0].children[0]).not.toBe(container.children[0]);
  });

  it('does not add an empty page when blocks fit exactly', () => {
    const container = makeContainer('<p data-h="50">a</p><p data-h="50">b</p>');
    const pages = paginateContent(container, 100, attrMeasure);
    expect(pages).toHaveLength(1);
    expect(pages[0].children).toHaveLength(2);
  });

  it('skips whitespace text nodes and wraps meaningful text', () => {
    const container = makeContainer('  <p data-h="10">a</p>  hello  ');
    const pages = paginateContent(container, 100, (el) =>
      el.hasAttribute('data-h') ? 10 : 20
    );
    expect(pages).toHaveLength(1);
    expect(pages[0].children).toHaveLength(2);
    expect(pages[0].textContent.replace(/\s+/g, ' ').trim()).toBe('a hello');
  });

  it('splits a tall list into per-page shallow clones and preserves id/class', () => {
    const container = makeContainer(
      `<ul id="big" class="list">${makeListItems(5)}</ul>`
    );
    const measure = (el) => {
      if (el.tagName === 'UL') {
        return Array.from(el.children).reduce((sum, li) => sum + Number(li.getAttribute('data-h')), 0);
      }
      return attrMeasure(el);
    };
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(2);
    const first = pages[0].querySelector('ul');
    const second = pages[1].querySelector('ul');
    expect(first.id).toBe('big');
    expect(first.className).toBe('list');
    expect(second.className).toBe('list');
    expect(first.querySelectorAll('li')).toHaveLength(3);
    expect(second.querySelectorAll('li')).toHaveLength(2);
  });

  it('keeps ordered list numbering with start on split chunks', () => {
    const container = makeContainer(`<ol start="5">${makeListItems(4)}</ol>`);
    const measure = (el) => {
      if (el.tagName === 'OL') {
        return Array.from(el.children).reduce((sum, li) => sum + Number(li.getAttribute('data-h')), 0);
      }
      return attrMeasure(el);
    };
    const pages = paginateContent(container, 60, measure);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelector('ol').getAttribute('start')).toBe('5');
    expect(pages[1].querySelector('ol').getAttribute('start')).toBe('7');
  });

  it('clips an oversized list item on its own page', () => {
    const container = makeContainer(
      '<ul><li data-h="30">a</li><li data-h="150">big</li><li data-h="30">c</li></ul>'
    );
    const measure = (el) => {
      if (el.tagName === 'UL') {
        return Array.from(el.children).reduce((sum, li) => sum + Number(li.getAttribute('data-h')), 0);
      }
      return attrMeasure(el);
    };
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(3);
    expect(pages[1].querySelector('li').textContent).toBe('big');
  });

  it('splits table rows and repeats thead on each page', () => {
    const container = makeContainer(`
      <table id="t">
        <thead><tr><th>Head</th></tr></thead>
        <tbody>
          <tr><td>r1</td></tr>
          <tr><td>r2</td></tr>
          <tr><td>r3</td></tr>
        </tbody>
      </table>`);
    const measure = (el) => {
      if (el.tagName === 'TABLE') return 200;
      if (el.tagName === 'THEAD') return 20;
      if (el.tagName === 'TR') return el.closest('thead') ? 20 : 40;
      return 0;
    };
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelector('table').id).toBe('t');
    expect(pages[0].querySelector('thead').textContent).toBe('Head');
    expect(pages[1].querySelector('thead').textContent).toBe('Head');
    expect(pages[0].querySelectorAll('tbody tr')).toHaveLength(2);
    expect(pages[1].querySelectorAll('tbody tr')).toHaveLength(1);
  });

  it('splits direct tr rows when a table has no tbody/thead', () => {
    const container = document.createElement('div');
    const table = document.createElement('table');
    for (let i = 0; i < 3; i += 1) {
      const tr = document.createElement('tr');
      tr.setAttribute('data-h', '40');
      const td = document.createElement('td');
      td.textContent = `row ${i + 1}`;
      tr.appendChild(td);
      table.appendChild(tr);
    }
    container.appendChild(table);
    const measure = (el) => {
      if (el.tagName === 'TABLE') return 200;
      if (el.tagName === 'TR') return 40;
      return 0;
    };
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelectorAll('tbody tr')).toHaveLength(2);
    expect(pages[1].querySelectorAll('tbody tr')).toHaveLength(1);
    expect(pages[0].querySelector('thead')).toBeNull();
  });

  it('splits pre text by line height and preserves wrapper/code attributes', () => {
    const container = makeContainer(
      '<pre id="p" class="lang-js"><code>l1\nl2\nl3\nl4</code></pre>'
    );
    const pre = container.querySelector('pre');
    pre.style.lineHeight = '20px';
    pre.style.fontSize = '16px';
    const measure = (el) => (el.tagName === 'PRE' ? 80 : 0);
    const pages = paginateContent(container, 50, measure);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelector('pre').id).toBe('p');
    expect(pages[0].querySelector('pre').className).toBe('lang-js');
    expect(pages[0].querySelector('code').textContent).toBe('l1\nl2');
    expect(pages[1].querySelector('code').textContent).toBe('l3\nl4');
  });

  it('recursively splits a tall wrapper block', () => {
    const container = makeContainer(
      `<blockquote id="q" class="note"><ul id="inner">${makeListItems(4)}</ul></blockquote>`
    );
    const measure = (el) => {
      if (el.tagName === 'UL' || el.tagName === 'BLOCKQUOTE') {
        return Array.from(el.querySelectorAll('li')).reduce(
          (sum, li) => sum + Number(li.getAttribute('data-h')),
          0
        );
      }
      return attrMeasure(el);
    };
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(2);
    expect(pages[0].querySelector('blockquote').id).toBe('q');
    expect(pages[1].querySelector('blockquote').className).toBe('note');
    expect(pages[0].querySelectorAll('li')).toHaveLength(3);
    expect(pages[1].querySelectorAll('li')).toHaveLength(1);
  });

  it('keeps an unsplittable tall block (svg) whole on one page', () => {
    const container = makeContainer('<div id="wrap"><svg data-h="150"></svg></div>');
    const measure = (el) => (el.tagName === 'DIV' ? 150 : attrMeasure(el));
    const pages = paginateContent(container, 100, measure);
    expect(pages).toHaveLength(1);
    expect(pages[0].querySelector('svg')).toBeTruthy();
    expect(pages[0].querySelector('div').id).toBe('wrap');
  });

  it('throws on non-positive maxHeight', () => {
    const container = makeContainer('');
    expect(() => paginateContent(container, 0, attrMeasure)).toThrow();
  });
});
