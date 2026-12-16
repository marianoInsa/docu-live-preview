import { compileMarkdown } from './render.js';
import { lintMarkdown } from './lint.js';

function errorPayload(error, fallbackCode = 'WORKER_ERROR') {
    return {
        code: error && typeof error.code === 'string' ? error.code : fallbackCode,
        message: error && typeof error.message === 'string' ? error.message : String(error),
    };
}

/**
 * Handles one worker request and returns the response payload.
 * @param {{ id?: number, type?: string, markdown?: string, options?: any }} request
 */
export function handleWorkerRequest(request) {
    const { id, type, markdown, options = {} } = request || {};
    const text = typeof markdown === 'string' ? markdown : '';
    try {
        if (type === 'compile') {
            return {
                id,
                ok: true,
                result: compileMarkdown(text, {
                    platform: options.platform,
                    file: options.file,
                    collectFences: true,
                    collectBlocks: true,
                }),
            };
        }
        if (type === 'lint') {
            return {
                id,
                ok: true,
                result: lintMarkdown(text, {
                    config: options.config,
                    file: options.file,
                    maxLength: options.maxLength,
                }),
            };
        }
        return {
            id,
            ok: false,
            error: {
                code: 'WORKER_BAD_REQUEST',
                message: `Unknown worker request: ${String(type)}`,
            },
        };
    } catch (error) {
        return { id, ok: false, error: errorPayload(error) };
    }
}
