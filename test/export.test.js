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
  collectDocumentStyles,
  computePageStarts,
  downloadBlob,
  exportDoc,
  exportHtml,
  getDocumentTitle,
  inlineTableStyles,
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
});

describe('collectDocumentStyles', () => {
  it('collects rules and style tags, rewrites relative urls, skips inaccessible sheets', () => {
    const fakeDoc = {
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
    };
    const css = collectDocumentStyles(fakeDoc);
    expect(css).toContain('url("https://example.com/app/css/img/bg.png")');
    expect(css).toContain('url(data:image/png;base64,AAAA)');
    expect(css).toContain('url(https://cdn.example.com/x.png)');
    expect(css).toContain('url(https://example.com/d.png)');
  });

  it('collects a style element from a real document and tolerates missing sheets', () => {
    const style = document.createElement('style');
    style.textContent = '.from-tag { color: rgb(1, 2, 3); }';
    document.head.appendChild(style);
    try {
      const css = collectDocumentStyles(document);
      expect(css).toContain('.from-tag');
    } finally {
      style.remove();
    }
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
