// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { handleCompileRequest } from '../../src/engine/compile-handler.js';
import { handleLintRequest } from '../../src/engine/lint-handler.js';

describe('compile worker handler', () => {
    it('compiles Markdown without a DOM and returns heading ids and Mermaid fences', () => {
        const response = handleCompileRequest({
            id: 7,
            type: 'compile',
            markdown: '# Title\n\n```mermaid\ngraph TD\nA-->B\n```',
            options: { platform: 'github', file: 'doc.md' },
        });

        expect(response).toMatchObject({
            id: 7,
            ok: true,
            result: {
                headingIds: ['title'],
                fences: [expect.objectContaining({
                    text: 'graph TD\nA-->B',
                    location: expect.objectContaining({ file: 'doc.md', column: 1 }),
                })],
            },
        });
        const responseResult = /** @type {any} */ (response.result);
        expect(responseResult.rawHtml).toContain('<h1 id="title">');
        expect(responseResult.blocks.length).toBeGreaterThan(0);
        expect(typeof globalThis.window).toBe('undefined');
    });

    it('accepts requests without an explicit type', () => {
        const response = handleCompileRequest({ id: 8, markdown: '# No Type' });
        expect(response).toMatchObject({ id: 8, ok: true });
        expect(/** @type {any} */ (response.result).rawHtml).toContain('<h1 id="no-type">');
    });

    it('returns structured errors for invalid requests and exceptions', () => {
        const invalid = handleCompileRequest(null);
        expect(invalid).toMatchObject({
            ok: false,
            error: { code: 'WORKER_BAD_REQUEST', message: expect.any(String) },
        });

        const wrongType = handleCompileRequest(/** @type {any} */ ({ id: 9, type: 'lint', markdown: '# A' }));
        expect(wrongType).toMatchObject({
            id: 9,
            ok: false,
            error: { code: 'WORKER_BAD_REQUEST', message: expect.any(String) },
        });

        const exception = handleCompileRequest({
            id: 10,
            markdown: '# A',
            options: {
                get platform() {
                    throw new Error('compile boom');
                },
            },
        });
        expect(exception).toEqual({
            id: 10,
            ok: false,
            error: { code: 'WORKER_ERROR', message: 'compile boom' },
        });
    });

    it('does not import lint code', () => {
        const source = readFileSync(
            new URL('../../src/engine/compile-handler.js', import.meta.url),
            'utf8',
        );
        expect(source).not.toMatch(/lintMarkdown|from ['"]\.\/lint\.js['"]/);
    });
});

describe('lint worker handler', () => {
    it('runs lint and preserves the size-limit skipped result', () => {
        const small = handleLintRequest({
            id: 1,
            type: 'lint',
            markdown: '# A\n\nText ',
            options: { file: 'a.md', maxLength: 100000 },
        });
        expect(small.ok).toBe(true);
        const smallResult = /** @type {any} */ (small.result);
        expect(smallResult.status).toBe('findings');
        expect(smallResult.diagnostics[0].location.file).toBe('a.md');

        const large = handleLintRequest({
            id: 2,
            type: 'lint',
            markdown: 'x'.repeat(100001),
            options: { maxLength: 100000 },
        });
        expect(large.result).toEqual({
            id: 'markdownlint',
            status: 'skipped',
            reason: 'size-limit',
            details: { length: 100001, maxLength: 100000 },
            diagnostics: [],
        });
    });

    it('accepts requests without an explicit type and lint failures', () => {
        const response = handleLintRequest({ id: 3, markdown: '# A' });
        expect(response).toMatchObject({ id: 3, ok: true, result: { id: 'markdownlint' } });

        const badConfig = handleLintRequest({
            id: 4,
            markdown: '# A',
            options: { config: [] },
        });
        expect(badConfig.ok).toBe(true);
        expect(/** @type {any} */ (badConfig.result)).toMatchObject({
            status: 'failed',
            error: { code: 'INVALID_CONFIG' },
        });
    });

    it('returns structured errors for invalid requests and exceptions', () => {
        const invalid = handleLintRequest(null);
        expect(invalid).toMatchObject({
            ok: false,
            error: { code: 'WORKER_BAD_REQUEST', message: expect.any(String) },
        });

        const wrongType = handleLintRequest(/** @type {any} */ ({ id: 5, type: 'compile', markdown: '# A' }));
        expect(wrongType).toMatchObject({
            id: 5,
            ok: false,
            error: { code: 'WORKER_BAD_REQUEST', message: expect.any(String) },
        });

        const exception = handleLintRequest({
            id: 6,
            markdown: '# A',
            options: {
                get config() {
                    throw new Error('lint boom');
                },
            },
        });
        expect(exception).toEqual({
            id: 6,
            ok: false,
            error: { code: 'WORKER_ERROR', message: 'lint boom' },
        });
    });
});
