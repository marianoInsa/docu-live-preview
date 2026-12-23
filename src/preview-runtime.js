function makeError(message, code) {
    const error = /** @type {Error & { code?: string }} */ (new Error(message || 'Worker task failed'));
    if (code) error.code = code;
    return error;
}

/**
 * Cache key for a sanitized preview block. Heading context only matters when
 * the block itself contains that generated heading id.
 * @param {string} rawHtml
 * @param {string[]} [headingIds]
 */
export function blockCacheKey(rawHtml, headingIds = []) {
    const context = Array.isArray(headingIds)
        ? headingIds.filter((id) => rawHtml.includes(`id="${id}"`)).join('\u0001')
        : '';
    return `${rawHtml}\u0000${context}`;
}

/**
 * Runs one latest-wins task on a dedicated worker. A new task terminates a busy
 * worker so superseded synchronous work stops immediately.
 * @param {() => any} createWorker
 */
export function createLatestWorkerTask(createWorker) {
    let worker = null;
    let active = null;
    let sequence = 0;
    let disposed = false;

    const terminateWorker = () => {
        if (!worker) return;
        const current = worker;
        worker = null;
        current.onmessage = null;
        current.onerror = null;
        current.onmessageerror = null;
        try {
            current.terminate();
        } catch {
            // terminate is best effort
        }
    };

    const cancelActive = (code = 'WORKER_CANCELLED', message = 'Worker task was cancelled') => {
        if (!active) return;
        const current = active;
        active = null;
        current.reject(makeError(message, code));
    };

    const failActive = (error) => {
        const current = active;
        active = null;
        terminateWorker();
        if (current) current.reject(error);
    };

    const attachWorker = () => {
        if (worker) return worker;
        let created;
        try {
            created = createWorker();
        } catch (error) {
            throw makeError(error && error.message ? error.message : 'Worker failed to start', 'WORKER_FAILED');
        }
        worker = created;
        created.onmessage = (event) => {
            const data = event && event.data;
            if (!active || !data || data.id !== active.id) return;
            const current = active;
            active = null;
            if (data.ok) {
                current.resolve(data.result);
            } else {
                const payload = data.error || {};
                current.reject(makeError(payload.message, payload.code));
            }
        };
        created.onerror = (event) => {
            failActive(makeError(event && event.message ? event.message : 'Worker failed', 'WORKER_FAILED'));
        };
        created.onmessageerror = () => {
            failActive(makeError('Worker message could not be deserialized', 'WORKER_FAILED'));
        };
        return created;
    };

    return {
        /**
         * @param {Record<string, any>} request
         * @returns {Promise<any>}
         */
        run(request) {
            if (disposed) {
                return Promise.reject(makeError('Worker task is disposed', 'WORKER_DISPOSED'));
            }
            if (active) {
                cancelActive();
                terminateWorker();
            }
            let target;
            try {
                target = attachWorker();
            } catch (error) {
                return Promise.reject(error);
            }
            const id = ++sequence;
            return new Promise((resolve, reject) => {
                active = { id, resolve, reject };
                try {
                    target.postMessage({ ...request, id });
                } catch (error) {
                    active = null;
                    terminateWorker();
                    reject(error);
                }
            });
        },
        cancel() {
            if (!active) return;
            cancelActive();
            terminateWorker();
        },
        dispose() {
            disposed = true;
            cancelActive();
            terminateWorker();
        },
    };
}
