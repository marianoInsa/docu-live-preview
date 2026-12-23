export const DOC_SIZES = [5000, 25000, 125000];
export const DOC_SENTINEL_PREFIX = 'BENCH_DOC_END_';
export const DOC_VARIANTS = ['default', 'raw-html', 'single-block'];

/**
 * @param {number} targetChars
 * @param {{ inlineMath?: boolean, variant?: string }} [options]
 */
export function createLargeDocument(targetChars, { inlineMath = true, variant = 'default' } = {}) {
    if (!Number.isFinite(targetChars) || targetChars < 1) {
        throw new Error('targetChars must be a positive number');
    }
    if (!DOC_VARIANTS.includes(variant)) {
        throw new Error(`Unknown document variant: ${variant}`);
    }
    const sentinel = `${DOC_SENTINEL_PREFIX}${targetChars}`;
    const parts = [`# Large document ${targetChars}\n\n`];
    let length = parts[0].length;
    let index = 0;
    while (length < targetChars) {
        const math = inlineMath
            ? ` Inline math $x_{${index}}^2 + y_{${index}}^2 = z_{${index}}^2$ stays.`
            : '';
        let chunk;
        if (variant === 'raw-html') {
            chunk = `<div class="note-box"><p>Section ${index} content.</p></div>\n\nParagraph ${index} follows raw HTML block.${math}\n\n`;
        } else if (variant === 'single-block') {
            chunk = `Sentence ${index} keeps this single unbroken paragraph growing.${math} `;
        } else {
            chunk = `Paragraph ${index} has enough words to look like documentation.${math}\n\n`;
        }
        parts.push(chunk);
        length += chunk.length;
        index += 1;
    }
    parts.push(`End ${sentinel} \n`);
    return {
        markdown: parts.join(''),
        sentinel,
        variant,
        expectedValidationStatus: targetChars > 100000
            ? 'Validation incomplete: Markdown lint skipped for documents over 100,000 characters.'
            : '1 problem',
    };
}
