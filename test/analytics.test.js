import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const GA_SRC = 'https://www.googletagmanager.com/gtag/js?id=G-77C1GEG9C8';

const createFakeWindow = () => {
    /** @type {Array<() => void>} */
    const loadHandlers = [];
    const win = {
        dataLayer: /** @type {unknown[] | undefined} */ (undefined),
        gtag: /** @type {((...args: unknown[]) => void) | undefined} */ (undefined),
        requestIdleCallback: /** @type {((cb: () => void, opts?: { timeout?: number }) => void) | undefined} */ (undefined),
        setTimeout: (cb, ms) => setTimeout(cb, ms),
        addEventListener: (event, cb) => {
            if (event === 'load') loadHandlers.push(cb);
        },
        dispatchLoad: () => {
            for (const cb of loadHandlers.splice(0)) cb();
        },
    };
    return win;
};

const createFakeDocument = () => {
    const appended = [];
    const doc = {
        readyState: 'loading',
        head: {
            appendChild: (node) => {
                appended.push(node);
                return node;
            },
        },
        createElement: (tag) => ({ tagName: tag.toUpperCase(), async: false, src: '' }),
        appended,
    };
    return doc;
};

const gtagCalls = (win) => (win.dataLayer || []).map((entry) => Array.from(entry));

const loadAnalyticsModule = async () => {
    vi.resetModules();
    return import('../src/analytics.js');
};

describe('scheduleAnalytics', () => {
    beforeEach(() => {
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('does not touch GA or inject a script before load and idle delay', async () => {
        const { scheduleAnalytics } = await loadAnalyticsModule();
        const win = createFakeWindow();
        const doc = createFakeDocument();

        scheduleAnalytics({ win, doc, delayMs: 2500 });

        expect(doc.appended).toHaveLength(0);
        expect(win.dataLayer).toBeUndefined();
        expect(win.gtag).toBeUndefined();

        win.dispatchLoad();
        vi.advanceTimersByTime(2499);
        expect(doc.appended).toHaveLength(0);

        vi.advanceTimersByTime(1);
        expect(doc.appended).toHaveLength(1);
    });

    it('injects one async gtag script and initializes dataLayer and config', async () => {
        const { scheduleAnalytics } = await loadAnalyticsModule();
        const win = createFakeWindow();
        const doc = createFakeDocument();

        scheduleAnalytics({ win, doc, delayMs: 2500 });
        win.dispatchLoad();
        vi.advanceTimersByTime(2500);

        expect(doc.appended).toHaveLength(1);
        const script = doc.appended[0];
        expect(script.tagName).toBe('SCRIPT');
        expect(script.async).toBe(true);
        expect(script.src).toBe(GA_SRC);

        const calls = gtagCalls(win);
        expect(calls).toHaveLength(2);
        expect(calls[0][0]).toBe('js');
        expect(calls[0][1]).toBeInstanceOf(Date);
        expect(calls[1][0]).toBe('config');
        expect(calls[1][1]).toBe('G-77C1GEG9C8');
    });

    it('uses requestIdleCallback when available', async () => {
        const { scheduleAnalytics } = await loadAnalyticsModule();
        const win = createFakeWindow();
        const idleCallbacks = [];
        win.requestIdleCallback = (cb, opts) => {
            idleCallbacks.push({ cb, opts });
        };
        const doc = createFakeDocument();

        scheduleAnalytics({ win, doc, delayMs: 2500 });
        win.dispatchLoad();

        expect(idleCallbacks).toHaveLength(1);
        expect(idleCallbacks[0].opts).toEqual({ timeout: 2500 });
        expect(doc.appended).toHaveLength(0);

        idleCallbacks[0].cb();
        expect(doc.appended).toHaveLength(1);
    });

    it('injects immediately after load when readyState is already complete', async () => {
        const { scheduleAnalytics } = await loadAnalyticsModule();
        const win = createFakeWindow();
        const doc = createFakeDocument();
        doc.readyState = 'complete';

        scheduleAnalytics({ win, doc, delayMs: 2500 });
        vi.advanceTimersByTime(2500);

        expect(doc.appended).toHaveLength(1);
    });

    it('is idempotent across duplicate calls', async () => {
        const { scheduleAnalytics } = await loadAnalyticsModule();
        const win = createFakeWindow();
        const doc = createFakeDocument();

        scheduleAnalytics({ win, doc, delayMs: 2500 });
        scheduleAnalytics({ win, doc, delayMs: 2500 });
        win.dispatchLoad();
        vi.advanceTimersByTime(2500);
        scheduleAnalytics({ win, doc, delayMs: 2500 });
        vi.advanceTimersByTime(2500);

        expect(doc.appended).toHaveLength(1);
        expect(gtagCalls(win)).toHaveLength(2);
    });
});
