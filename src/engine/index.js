import { DEFAULT_LINT_CONFIG, lintMarkdown } from '../linter.js';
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
    render(markdown, { platform = defaultPlatform } = {}) {
      return renderMarkdown(markdown, { adapter, platform });
    },
    lint(markdown, { config = lintConfig } = {}) {
      return lintMarkdown(markdown, config);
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
