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
      'math-context-rendering',
      'alert-context-rendering',
      'mermaid-context-rendering',
    ],
    ruleCertainty: {
      'platform/github/highlight-unsupported': 'exact',
      'platform/github/raw-html-style-stripped': 'exact',
    },
    renderCertainty: {
      'heading-anchors': 'exact',
    },
  },
};

/**
 * Features that local validation cannot confirm for the selected platform.
 * @param {string} platform
 */
export function getUncheckedFeatures(platform) {
  if (platform !== 'github') return [];
  const profile = PLATFORM_PROFILES.github;
  return [...profile.notGuaranteed, 'remote-github-render'];
}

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

  const certaintyOf = (ruleId) => PLATFORM_PROFILES.github.ruleCertainty[ruleId] || 'heuristic';

  visitTokens(tokens, (token) => {
    if (token.type === 'highlight') {
      const ruleId = 'platform/github/highlight-unsupported';
      diagnostics.push({
        ruleId,
        severity: 'warning',
        source: 'platform',
        certainty: certaintyOf(ruleId),
        message: 'GitHub Markdown does not support ==highlight==; markers will render literally.',
        location: locationOf(token),
      });
    } else if (token.type === 'html') {
      const html = typeof token.text === 'string' ? token.text : token.raw;
      if (typeof html === 'string' && hasStyleAttribute(adapter, html)) {
        const ruleId = 'platform/github/raw-html-style-stripped';
        diagnostics.push({
          ruleId,
          severity: 'warning',
          source: 'platform',
          certainty: certaintyOf(ruleId),
          message: 'GitHub Markdown strips style attributes from raw HTML.',
          location: locationOf(token),
        });
      }
    }
  });

  return diagnostics;
}
