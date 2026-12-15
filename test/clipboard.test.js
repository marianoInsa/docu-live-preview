import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

function blobToText(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}
import { buildPreviewClipboardHtml, copyPreviewToClipboard } from '../src/clipboard.js';

function makeOutput() {
  const el = document.createElement('div');
  el.innerHTML = '<table><tr><td style="border: 1px solid rgb(1, 2, 3); padding: 4px; background-color: rgb(255, 0, 0);">Hello <img src="img/pic.png"></td></tr></table><p>World</p>';
  return el;
}

describe('buildPreviewClipboardHtml', () => {
  it('inlines table styles and absolute image urls', () => {
    const output = makeOutput();
    document.body.appendChild(output);
    try {
      const html = buildPreviewClipboardHtml(output);
      const holder = document.createElement('div');
      holder.innerHTML = html;
      const td = holder.querySelector('td');
      expect(td).toBeTruthy();
      expect(td.getAttribute('style')).toContain('border');
      expect(td.getAttribute('style')).toContain('padding');
      expect(td.style.backgroundColor || td.style.background).toBeTruthy();
      expect(holder.querySelector('img').getAttribute('src')).toBe(
        new URL('img/pic.png', document.baseURI).href
      );
    } finally {
      output.remove();
    }
  });
});

describe('copyPreviewToClipboard', () => {
  let output;
  let originalClipboardItem;

  beforeEach(() => {
    output = makeOutput();
    document.body.appendChild(output);
    originalClipboardItem = globalThis.ClipboardItem;
  });

  afterEach(() => {
    output.remove();
    globalThis.ClipboardItem = originalClipboardItem;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('writes text/html and text/plain blobs through clipboard.write', async () => {
    const captured = [];
    class FakeClipboardItem {
      constructor(items) {
        this.items = items;
      }
    }
    globalThis.ClipboardItem = /** @type {any} */ (FakeClipboardItem);
    const write = vi.fn(async (items) => {
      captured.push(...items);
    });
    vi.stubGlobal('navigator', {
      clipboard: { write, writeText: vi.fn() },
    });

    const result = await copyPreviewToClipboard(output);
    expect(result).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(captured).toHaveLength(1);
    const item = captured[0];
    expect(Object.keys(item.items).sort()).toEqual(['text/html', 'text/plain']);
    expect(item.items['text/html']).toBeInstanceOf(Blob);
    expect(item.items['text/html'].type).toBe('text/html');
    expect(item.items['text/plain'].type).toBe('text/plain');
    const html = await blobToText(item.items['text/html']);
    expect(html).toContain('border');
    expect(html).toContain('World');
    const plain = await blobToText(item.items['text/plain']);
    expect(plain).toContain('World');
  });

  it('falls back to writeText when clipboard.write fails', async () => {
    class FakeClipboardItem {
      constructor(items) {
        this.items = items;
      }
    }
    globalThis.ClipboardItem = /** @type {any} */ (FakeClipboardItem);
    const write = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });
    const writeText = vi.fn(async (_text) => {});
    vi.stubGlobal('navigator', { clipboard: { write, writeText } });

    expect(await copyPreviewToClipboard(output)).toBe(true);
    expect(write).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText.mock.calls[0][0]).toContain('World');
  });

  it('falls back to writeText when ClipboardItem is unavailable', async () => {
    globalThis.ClipboardItem = undefined;
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });

    expect(await copyPreviewToClipboard(output)).toBe(true);
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it('rejects when all clipboard methods fail', async () => {
    class FakeClipboardItem {
      constructor(items) {
        this.items = items;
      }
    }
    globalThis.ClipboardItem = /** @type {any} */ (FakeClipboardItem);
    const write = vi.fn(async () => {
      throw new Error('write failed');
    });
    const writeText = vi.fn(async () => {
      throw new Error('writeText failed');
    });
    vi.stubGlobal('navigator', { clipboard: { write, writeText } });

    await expect(copyPreviewToClipboard(output)).rejects.toThrow(/Clipboard write failed/);
  });

  it('rejects when clipboard API is unavailable', async () => {
    vi.stubGlobal('navigator', {});
    await expect(copyPreviewToClipboard(output)).rejects.toThrow(/Clipboard/);
  });
});
