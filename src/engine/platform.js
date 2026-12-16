import { htmlHasStyleAttribute } from './html-styles.js';
import { visitTokens } from './mermaid-fences.js';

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
 * Collects platform-specific diagnostics for a token tree.
 * @param {any[]} tokens
 * @param {{ platform?: string, locations?: WeakMap<object, any>, file?: string | null }} [options]
 */
export function checkPlatform(tokens, {
  platform = 'docu', locations, file = null,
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
      if (typeof html === 'string' && htmlHasStyleAttribute(html)) {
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
