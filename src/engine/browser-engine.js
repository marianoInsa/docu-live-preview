/**
 * Validates Markdown with lazily loaded browser modules.
 * @param {string} markdown
 * @param {{
 *   platform?: string,
 *   file?: string | null,
 *   maxLength?: number,
 *   config?: any,
 * }} [options]
 * @returns {Promise<import('./diagnostics.js').ValidationResult>}
 */
export async function validateMarkdown(markdown, {
    platform = 'docu',
    file = null,
    maxLength,
    config,
} = {}) {
    const [
        { lintMarkdown, DEFAULT_LINT_CONFIG },
        { compileMarkdown },
        { checkMermaid },
        { createBrowserDomAdapter },
        { composeValidation },
        { getUncheckedFeatures },
    ] = await Promise.all([
        import('./lint.js'),
        import('./render.js'),
        import('./mermaid.js'),
        import('./dom.js'),
        import('./validation.js'),
        import('./platform.js'),
    ]);
    const text = typeof markdown === 'string' ? markdown : '';
    const adapter = createBrowserDomAdapter();
    const lintCheck = lintMarkdown(text, {
        config: config ?? DEFAULT_LINT_CONFIG,
        file,
        maxLength,
    });

    let compileResult = null;
    let renderError = null;
    try {
        compileResult = { diagnostics: compileMarkdown(text, { platform, file }).diagnostics };
    } catch (error) {
        renderError = error;
    }

    const mermaidCheck = await checkMermaid(text, { file, dom: adapter });
    return composeValidation({
        lintCheck,
        compileResult,
        renderError,
        mermaidCheck,
        uncheckedFeatures: getUncheckedFeatures(platform),
    });
}

/**
 * Converts HTML to Markdown with a lazily loaded browser DOM adapter.
 * @param {string} html
 * @returns {Promise<string>}
 */
export async function convertHtmlToMarkdown(html) {
    const [{ htmlToMarkdown }, { createBrowserDomAdapter }] = await Promise.all([
        import('./html-to-markdown.js'),
        import('./dom.js'),
    ]);
    return htmlToMarkdown(html, createBrowserDomAdapter());
}

/**
 * Validates Mermaid fences with lazily loaded browser modules.
 * @param {Array<{ text: string, location: any }>} fences
 * @param {{
 *   file?: string | null,
 *   dom?: any,
 *   parseFences?: (fences: Array<{ text: string, location: any }>, file: string | null) => Promise<any[]>,
 *   isCancelled?: () => boolean,
 * }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaidFences(fences, options) {
    const { checkMermaidFences: run } = await import('./mermaid.js');
    return run(fences, options);
}
