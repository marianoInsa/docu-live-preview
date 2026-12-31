import { afterEach, describe, expect, it, vi } from 'vitest';
import { yieldToMain } from '../src/yield.js';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('yieldToMain', () => {
    it('uses scheduler.yield when available', async () => {
        const yieldFn = vi.fn(() => Promise.resolve());
        vi.stubGlobal('scheduler', { yield: yieldFn });
        await yieldToMain();
        expect(yieldFn).toHaveBeenCalledTimes(1);
    });

    it('falls back to setTimeout when scheduler is absent', async () => {
        vi.stubGlobal('scheduler', undefined);
        vi.useFakeTimers();
        let settled = false;
        const pending = yieldToMain().then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        vi.advanceTimersByTime(0);
        await pending;
        expect(settled).toBe(true);
    });

    it('falls back to setTimeout when scheduler.yield is not a function', async () => {
        vi.stubGlobal('scheduler', { yield: 'nope' });
        vi.useFakeTimers();
        let settled = false;
        const pending = yieldToMain().then(() => {
            settled = true;
        });
        await Promise.resolve();
        expect(settled).toBe(false);
        vi.advanceTimersByTime(0);
        await pending;
        expect(settled).toBe(true);
    });
});
