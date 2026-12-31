/**
 * Yield to the browser scheduler when available, otherwise a macrotask.
 * @returns {Promise<void>}
 */
export function yieldToMain() {
    const scheduler = /** @type {{ yield?: () => unknown } | undefined} */ (
        /** @type {any} */ (globalThis).scheduler
    );
    if (scheduler && typeof scheduler.yield === 'function') {
        return Promise.resolve(scheduler.yield()).then(() => undefined);
    }
    return new Promise((resolve) => setTimeout(resolve, 0));
}
