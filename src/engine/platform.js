export const PLATFORM_PROFILES = {
  docu: {
    id: 'docu',
    supports: [
      'commonmark',
      'gfm',
      'tables',
      'task-lists',
      'alerts',
      'mermaid-fences',
      'math',
      'highlight',
      'raw-html-styles',
      'emoji',
    ],
    unsupported: [],
    transforms: [],
    renderDifferences: [],
    notGuaranteed: [],
  },
  github: {
    id: 'github',
    supports: [
      'commonmark',
      'gfm',
      'tables',
      'task-lists',
      'alerts',
      'mermaid-fences',
      'math',
    ],
    unsupported: ['highlight'],
    transforms: ['raw-html-style-stripped'],
    renderDifferences: ['math'],
    notGuaranteed: [
      'sanitization-parity',
      'emoji-set',
      'heading-slug-parity',
      'math-context-rendering',
      'alert-context-rendering',
      'mermaid-context-rendering',
    ],
  },
};

function fallbackLocation(file) {
  return { file, line: 1, column: 1 };
}

/**
 * Detects style attributes on parsed tags, ignoring style text inside comments,
 * quoted attribute values, text nodes, and script/style bodies.
 * @param {any} adapter
 * @param {string} html
 */
function hasStyleAttribute(adapter, html) {
  const template = adapter.document.createElement('template');
  template.innerHTML = html;
  return Boolean(template.content?.querySelector?.('[style]'));
}

function visitTokens(tokens, visit) {
  for (const token of tokens || []) {
    if (!token || typeof token !== 'object') continue;
    visit(token);
    if (Array.isArray(token.tokens)) visitTokens(token.tokens, visit);
    if (Array.isArray(token.items)) visitTokens(token.items, visit);
    if (Array.isArray(token.header)) visitTokens(token.header, visit);
    if (Array.isArray(token.rows)) {
      for (const row of token.rows) {
        if (Array.isArray(row)) visitTokens(row, visit);
      }
    }
  }
}

/**
 * Collects platform-specific diagnostics for a token tree.
 * @param {any[]} tokens
 * @param {{ platform?: string, locations?: WeakMap<object, any>, file?: string | null, adapter?: any }} [options]
 */
export function checkPlatform(tokens, {
  platform = 'docu', locations, file = null, adapter,
} = {}) {
  if (platform !== 'github') return [];

  const diagnostics = [];
  const locationOf = (token) => locations?.get(token) || fallbackLocation(file);

  visitTokens(tokens, (token) => {
    if (token.type === 'highlight') {
      diagnostics.push({
        ruleId: 'platform/github/highlight-unsupported',
        severity: 'warning',
        source: 'platform',
        message: 'GitHub Markdown does not support ==highlight==; markers will render literally.',
        location: locationOf(token),
      });
    } else if (token.type === 'html') {
      const html = typeof token.text === 'string' ? token.text : token.raw;
      if (typeof html === 'string' && hasStyleAttribute(adapter, html)) {
        diagnostics.push({
          ruleId: 'platform/github/raw-html-style-stripped',
          severity: 'warning',
          source: 'platform',
          message: 'GitHub Markdown strips style attributes from raw HTML.',
          location: locationOf(token),
        });
      }
    }
  });

  return diagnostics;
}
