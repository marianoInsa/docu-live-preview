export const DOC_SIZES = [5000, 25000, 125000];
export const DOC_SENTINEL_PREFIX = 'BENCH_DOC_END_';

export function createLargeDocument(targetChars, { inlineMath = true } = {}) {
    if (!Number.isFinite(targetChars) || targetChars < 1) {
        throw new Error('targetChars must be a positive number');
    }
    const sentinel = `${DOC_SENTINEL_PREFIX}${targetChars}`;
    const parts = [`# Large document ${targetChars}\n\n`];
    let length = parts[0].length;
    let index = 0;
    while (length < targetChars) {
        const math = inlineMath
            ? ` Inline math $x_{${index}}^2 + y_{${index}}^2 = z_{${index}}^2$ stays.`
            : '';
        const paragraph = `Paragraph ${index} has enough words to look like documentation.${math}\n\n`;
        parts.push(paragraph);
        length += paragraph.length;
        index += 1;
    }
    parts.push(`End ${sentinel} \n`);
    return {
        markdown: parts.join(''),
        sentinel,
        expectedValidationStatus: targetChars > 100000
            ? 'Validation incomplete: Markdown lint skipped for documents over 100,000 characters.'
            : '1 problem',
    };
}
