import katex from 'katex';

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);
}

/**
 * @param {any} error
 * @returns {string}
 */
export function formatMathError(error) {
  const message = error && typeof error.message === 'string' ? error.message : '';
  const clean = message.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
  return clean || 'Invalid math expression';
}

/**
 * @param {string} tex
 * @param {boolean} displayMode
 * @param {(error: unknown) => void} [onError]
 * @returns {string}
 */
export function renderMath(tex, displayMode, onError) {
  try {
    return katex.renderToString(tex, {
      throwOnError: true,
      strict: 'ignore',
      displayMode,
    });
  } catch (error) {
    if (typeof onError === 'function') onError(error);
    try {
      return katex.renderToString(tex, {
        throwOnError: false,
        strict: 'ignore',
        displayMode,
      });
    } catch {
      return escapeHtml(tex);
    }
  }
}
