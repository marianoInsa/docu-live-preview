import { compileMarkdown } from './render.js';

function errorPayload(error, fallbackCode = 'WORKER_ERROR') {
    return {
        code: error && typeof error.code === 'string' ? error.code : fallbackCode,
        message: error && typeof error.message === 'string' ? error.message : String(error),
    };
}

/**
 * Handles one compile worker request and returns the response payload.
 * @param {{ id?: number, type?: 'compile', markdown?: string, options?: any } | null | undefined} request
 */
export function handleCompileRequest(request) {
    const id = request && typeof request === 'object' ? request.id : undefined;
    try {
        if (!request || typeof request !== 'object') {
            return {
                id,
                ok: false,
                error: { code: 'WORKER_BAD_REQUEST', message: 'Invalid compile request' },
            };
        }
        if (request.type !== undefined && request.type !== 'compile') {
            return {
                id,
                ok: false,
                error: {
                    code: 'WORKER_BAD_REQUEST',
                    message: `Unknown compile request type: ${String(request.type)}`,
                },
            };
        }
        const markdown = request.markdown;
        const options = request.options && typeof request.options === 'object' ? request.options : {};
        const text = typeof markdown === 'string' ? markdown : '';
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
    } catch (error) {
        return { id, ok: false, error: errorPayload(error) };
    }
}
