import { lintMarkdown } from './lint.js';

function errorPayload(error, fallbackCode = 'WORKER_ERROR') {
    return {
        code: error && typeof error.code === 'string' ? error.code : fallbackCode,
        message: error && typeof error.message === 'string' ? error.message : String(error),
    };
}

/**
 * Handles one lint worker request and returns the response payload.
 * @param {{ id?: number, type?: 'lint', markdown?: string, options?: any } | null | undefined} request
 */
export function handleLintRequest(request) {
    const id = request && typeof request === 'object' ? request.id : undefined;
    try {
        if (!request || typeof request !== 'object') {
            return {
                id,
                ok: false,
                error: { code: 'WORKER_BAD_REQUEST', message: 'Invalid lint request' },
            };
        }
        if (request.type !== undefined && request.type !== 'lint') {
            return {
                id,
                ok: false,
                error: {
                    code: 'WORKER_BAD_REQUEST',
                    message: `Unknown lint request type: ${String(request.type)}`,
                },
            };
        }
        const markdown = request.markdown;
        const options = request.options && typeof request.options === 'object' ? request.options : {};
        const text = typeof markdown === 'string' ? markdown : '';
        return {
            id,
            ok: true,
            result: lintMarkdown(text, {
                config: options.config,
                file: options.file,
                maxLength: options.maxLength,
            }),
        };
    } catch (error) {
        return { id, ok: false, error: errorPayload(error) };
    }
}
