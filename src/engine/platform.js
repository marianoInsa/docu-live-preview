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
      if (typeof html === 'string' && htmlHasStyleAttribute(html)) {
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
