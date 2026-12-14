import { inlineTableStyles } from './export.js';

export function buildPreviewClipboardHtml(outputEl) {
  return inlineTableStyles(outputEl);
}

export async function copyPreviewToClipboard(outputEl) {
  const html = buildPreviewClipboardHtml(outputEl);
  const plain = outputEl.innerText ?? outputEl.textContent ?? '';
  const clipboard = globalThis.navigator?.clipboard;
  const ClipboardItemCtor = globalThis.ClipboardItem;

  let htmlError = null;
  if (clipboard && typeof clipboard.write === 'function' && ClipboardItemCtor) {
    try {
      const item = new ClipboardItemCtor({
        'text/html': new Blob([html], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }),
      });
      await clipboard.write([item]);
      return true;
    } catch (error) {
      htmlError = error;
    }
  }

  if (clipboard && typeof clipboard.writeText === 'function') {
    try {
      await clipboard.writeText(plain);
      return true;
    } catch (textError) {
      const err = new Error(`Clipboard write failed: ${textError?.message || textError}`);
      err.cause = textError;
      throw err;
    }
  }

  if (htmlError) {
    throw new Error(`Clipboard write failed: ${htmlError?.message || htmlError}`);
  }
  throw new Error('Clipboard API unavailable');
}
