import { describe, expect, it, vi } from 'vitest';
import { blockCacheKey, createLatestWorkerTask } from '../src/preview-runtime.js';

function createFakeWorker() {
    return {
        messages: [],
        terminated: false,
        onmessage: null,
        onerror: null,
        onmessageerror: null,
        postMessage(message) {
            this.messages.push(message);
        },
        terminate() {
            this.terminated = true;
        },
        emit(data) {
            this.onmessage?.({ data });
        },
        fail(message) {
            this.onerror?.({ message });
        },
    };
}

describe('block cache key', () => {
    it('separates identical raw HTML with and without generated heading ids', () => {
        const rawHtml = '<h1 id="title">Title</h1>\n';
        expect(blockCacheKey(rawHtml, ['title'])).not.toBe(blockCacheKey(rawHtml, []));
        expect(blockCacheKey(rawHtml, ['title'])).toBe(blockCacheKey(rawHtml, ['title', 'other']));
    });

    it('keeps the same key when unrelated heading ids are present elsewhere', () => {
        const rawHtml = '<p>plain paragraph</p>\n';
        expect(blockCacheKey(rawHtml, ['title'])).toBe(blockCacheKey(rawHtml, []));
    });
});

describe('latest worker task', () => {
    it('cancels the previous task and terminates its worker when superseded', async () => {
        const workers = [];
        const task = createLatestWorkerTask(() => {
            const worker = createFakeWorker();
            workers.push(worker);
            return worker;
        });

        const first = task.run({ type: 'compile', markdown: 'one' });
        const firstRejection = expect(first).rejects.toMatchObject({ code: 'WORKER_CANCELLED' });
        const second = task.run({ type: 'compile', markdown: 'two' });

        await firstRejection;
        expect(workers[0].terminated).toBe(true);
        expect(workers).toHaveLength(2);
        expect(workers[1].messages[0]).toMatchObject({ type: 'compile', markdown: 'two' });

        workers[1].emit({ id: workers[1].messages[0].id, ok: true, result: { rawHtml: '<p>two</p>' } });
        await expect(second).resolves.toEqual({ rawHtml: '<p>two</p>' });
    });

    it('ignores stale worker messages and resolves only the active id', async () => {
        const workers = [];
        const task = createLatestWorkerTask(() => {
            const worker = createFakeWorker();
            workers.push(worker);
            return worker;
        });
        const pending = task.run({ type: 'lint', markdown: '# A' });
        const firstWorker = workers[0];
        const request = firstWorker.messages[0];

        firstWorker.emit({ id: request.id + 99, ok: true, result: { stale: true } });
        firstWorker.emit({ id: request.id, ok: true, result: { fresh: true } });

        await expect(pending).resolves.toEqual({ fresh: true });
    });

    it('rejects worker error responses and worker failures with fallback-friendly errors', async () => {
        const workers = [];
        const task = createLatestWorkerTask(() => {
            const worker = createFakeWorker();
            workers.push(worker);
            return worker;
        });

        const responseError = task.run({ type: 'compile', markdown: 'x' });
        const request = workers[0].messages[0];
        workers[0].emit({ id: request.id, ok: false, error: { code: 'BOOM', message: 'worker boom' } });
        await expect(responseError).rejects.toMatchObject({ code: 'BOOM', message: 'worker boom' });

        const crashed = task.run({ type: 'compile', markdown: 'y' });
        workers[0].fail('worker crashed');
        await expect(crashed).rejects.toThrow('worker crashed');
        expect(workers[0].terminated).toBe(true);
    });

    it('rejects active and future tasks after dispose', async () => {
        const workers = [];
        const task = createLatestWorkerTask(() => {
            const worker = createFakeWorker();
            workers.push(worker);
            return worker;
        });

        const first = task.run({ type: 'compile', markdown: 'a' });
        task.dispose();
        await expect(first).rejects.toMatchObject({ code: 'WORKER_CANCELLED' });
        expect(workers[0].terminated).toBe(true);
        await expect(task.run({ type: 'compile', markdown: 'b' })).rejects.toMatchObject({
            code: 'WORKER_DISPOSED',
        });
    });

    it('rejects with WORKER_FAILED when worker construction throws', async () => {
        const task = createLatestWorkerTask(() => {
            throw new Error('CSP blocked worker');
        });

        await expect(task.run({ type: 'compile', markdown: 'x' })).rejects.toMatchObject({
            code: 'WORKER_FAILED',
            message: 'CSP blocked worker',
        });
        await expect(task.run({ type: 'compile', markdown: 'y' })).rejects.toMatchObject({
            code: 'WORKER_FAILED',
        });
    });

    it('propagates synchronous postMessage errors without leaving an active task', async () => {
        const worker = createFakeWorker();
        const postMessage = vi.spyOn(worker, 'postMessage').mockImplementationOnce(() => {
            throw new Error('post failed');
        });
        const task = createLatestWorkerTask(() => worker);

        await expect(task.run({ type: 'compile', markdown: 'x' })).rejects.toThrow('post failed');
        expect(worker.terminated).toBe(true);
        postMessage.mockRestore();

        const next = task.run({ type: 'compile', markdown: 'y' });
        expect(worker.messages).toHaveLength(1);
        worker.emit({ id: worker.messages[0].id, ok: true, result: { ok: true } });
        await expect(next).resolves.toEqual({ ok: true });
    });

    it('cancels and terminates an active worker, but keeps an idle warm worker alive', async () => {
        const workers = [];
        const task = createLatestWorkerTask(() => {
            const worker = createFakeWorker();
            workers.push(worker);
            return worker;
        });

        const first = task.run({ type: 'compile', markdown: 'idle test' });
        const request = workers[0].messages[0];
        workers[0].emit({ id: request.id, ok: true, result: { ok: true } });
        await expect(first).resolves.toEqual({ ok: true });

        // Idle cancel should not terminate the warm worker
        task.cancel();
        expect(workers[0].terminated).toBe(false);

        // Active cancel should reject and terminate the busy worker
        const second = task.run({ type: 'compile', markdown: 'active cancel' });
        task.cancel();
        await expect(second).rejects.toMatchObject({ code: 'WORKER_CANCELLED' });
        expect(workers[0].terminated).toBe(true);
    });
});
