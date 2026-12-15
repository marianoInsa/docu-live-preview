import { DEFAULT_LINT_CONFIG, lintMarkdown } from './lint.js';
import { createBrowserDomAdapter } from './dom.js';
import { renderMarkdown } from './render.js';
import { htmlToMarkdown as convertHtmlToMarkdown } from './html-to-markdown.js';

/**
 * @param {{ dom?: any, platform?: string, lintConfig?: any }} [options]
 */
export function createMarkdownEngine({
  dom = createBrowserDomAdapter(),
  platform: defaultPlatform = 'docu',
  lintConfig = DEFAULT_LINT_CONFIG,
} = {}) {
  const adapter = dom;

  return {
    /**
     * @param {string} markdown
     * @param {{ platform?: string, file?: string | null }} [options]
     */
    render(markdown, { platform = defaultPlatform, file = null } = {}) {
      return renderMarkdown(markdown, { adapter, platform, file });
    },
    /**
     * @param {string} markdown
     * @param {{ config?: any, file?: string | null, maxLength?: number }} [options]
     * @returns {import('./diagnostics.js').CheckResult}
     */
    lint(markdown, { config = lintConfig, file = null, maxLength } = {}) {
      try {
        return lintMarkdown(markdown, { config, file, maxLength });
      } catch (error) {
        return {
          id: 'markdownlint',
          status: 'failed',
          diagnostics: [],
          error: {
            code: 'LINT_RUNTIME_ERROR',
            message: error && typeof error.message === 'string' ? error.message : String(error),
          },
        };
      }
    },
    async validate(_markdown, _options = {}) {
      // shortcut: placeholder result, replaced by full checks in later tasks
      return { status: 'complete', diagnostics: [], checks: [] };
    },
    htmlToMarkdown(html) {
      return convertHtmlToMarkdown(html, adapter);
    },
  };
}
