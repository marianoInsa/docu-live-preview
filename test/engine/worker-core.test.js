// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { handleWorkerRequest } from '../../src/engine/worker-core.js';

describe('engine worker protocol', () => {
    it('compiles Markdown without a DOM and returns heading ids and Mermaid fences', () => {
        const response = handleWorkerRequest({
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

    it('runs lint and preserves the size-limit skipped result', () => {
        const small = handleWorkerRequest({
            id: 1,
            type: 'lint',
            markdown: '# A\n\nText ',
            options: { file: 'a.md', maxLength: 100000 },
        });
        expect(small.ok).toBe(true);
        const smallResult = /** @type {any} */ (small.result);
        expect(smallResult.status).toBe('findings');
        expect(smallResult.diagnostics[0].location.file).toBe('a.md');

        const large = handleWorkerRequest({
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

    it('returns structured errors for unknown requests and runtime failures', () => {
        const unknown = handleWorkerRequest({ id: 3, type: 'nope' });
        expect(unknown).toMatchObject({ id: 3, ok: false, error: { code: 'WORKER_BAD_REQUEST' } });

        const badConfig = handleWorkerRequest({
            id: 4,
            type: 'lint',
            markdown: '# A',
            options: { config: [] },
        });
        expect(badConfig.ok).toBe(true);
        expect(/** @type {any} */ (badConfig.result)).toMatchObject({
            status: 'failed',
            error: { code: 'INVALID_CONFIG' },
        });
    });
});
