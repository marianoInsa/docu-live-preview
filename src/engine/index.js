import { DEFAULT_LINT_CONFIG, lintMarkdown } from './lint.js';
import { createBrowserDomAdapter } from './dom.js';
import { renderMarkdown } from './render.js';
import { htmlToMarkdown as convertHtmlToMarkdown } from './html-to-markdown.js';
import { checkMermaid } from './mermaid.js';
import { getUncheckedFeatures } from './platform.js';
import { composeValidation } from './validation.js';
export { verifyGitHubRemote } from './github-remote.js';

function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

/**
 * @param {{
 *   dom?: any,
 *   platform?: string,
 *   lintConfig?: any,
 *   mermaidParser?: (fences: Array<{ text: string, location: any }>, file: string | null) => Promise<any[]>,
 * }} [options]
 */
export function createMarkdownEngine({
  dom = createBrowserDomAdapter(),
  platform: defaultPlatform = 'docu',
  lintConfig = DEFAULT_LINT_CONFIG,
  mermaidParser,
} = {}) {
  const adapter = dom;

  /**
   * @param {string} markdown
   * @param {{ config?: any, file?: string | null, maxLength?: number }} [options]
   * @returns {import('./diagnostics.js').CheckResult}
   */
  function runLint(markdown, { config = lintConfig, file = null, maxLength } = {}) {
    try {
      return lintMarkdown(markdown, { config, file, maxLength });
    } catch (error) {
      return {
        id: 'markdownlint',
        status: 'failed',
        diagnostics: [],
        error: {
          code: 'LINT_RUNTIME_ERROR',
          message: errorMessage(error),
        },
      };
    }
  }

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
      return runLint(markdown, { config, file, maxLength });
    },
    /**
     * @param {string} markdown
     * @param {{ config?: any, file?: string | null, maxLength?: number, platform?: string }} [options]
     * @returns {Promise<import('./diagnostics.js').ValidationResult>}
     */
    async validate(markdown, {
      config = lintConfig,
      file = null,
      maxLength,
      platform = defaultPlatform,
    } = {}) {
      const text = typeof markdown === 'string' ? markdown : '';
      const lintCheck = runLint(text, { config, file, maxLength });

      let compileResult = null;
      let renderError = null;
      try {
        compileResult = { diagnostics: renderMarkdown(text, { adapter, platform, file }).diagnostics };
      } catch (error) {
        renderError = error;
      }

      const mermaidCheck = await checkMermaid(text, {
        file,
        dom: adapter,
        parseFences: mermaidParser,
      });
      return composeValidation({
        lintCheck,
        compileResult,
        renderError,
        mermaidCheck,
        uncheckedFeatures: getUncheckedFeatures(platform),
      });
    },
    htmlToMarkdown(html) {
      return convertHtmlToMarkdown(html, adapter);
    },
  };
}
