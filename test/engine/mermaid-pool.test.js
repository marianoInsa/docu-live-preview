// @vitest-environment node
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { createMermaidPool } from '../../src/engine/mermaid-pool.js';

class FakeWorker extends EventEmitter {
  static instances = [];

  constructor(url) {
    super();
    this.url = url;
    this.messages = [];
    this.refCount = 0;
    this.unrefCount = 0;
    this.terminated = false;
    FakeWorker.instances.push(this);
  }

  postMessage(message) {
    this.messages.push(message);
  }

  ref() {
    this.refCount += 1;
  }

  unref() {
    this.unrefCount += 1;
  }

  terminate() {
    this.terminated = true;
    return Promise.resolve();
  }
}

function fakeThreads() {
  FakeWorker.instances = [];
  return async () => ({ Worker: FakeWorker });
}

async function waitFor(check) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condition not met');
}

describe('mermaid worker pool', () => {
  it('runs up to the pool size tasks concurrently and maps out-of-order responses', async () => {
    const pool = createMermaidPool({ size: 2, loadWorkerThreads: fakeThreads() });
    const first = pool.run([{ text: 'a', location: { line: 1, column: 1 } }], 'a.md');
    const second = pool.run([{ text: 'b', location: { line: 1, column: 1 } }], 'b.md');
    const third = pool.run([{ text: 'c', location: { line: 1, column: 1 } }], 'c.md');

    await waitFor(() => FakeWorker.instances.length === 2);
    expect(FakeWorker.instances[0].messages).toHaveLength(1);
    expect(FakeWorker.instances[1].messages).toHaveLength(1);

    const firstId = FakeWorker.instances[0].messages[0].id;
    const secondId = FakeWorker.instances[1].messages[0].id;
    FakeWorker.instances[1].emit('message', { id: secondId, diagnostics: [{ ruleId: 'b' }] });
    await waitFor(() => FakeWorker.instances[1].messages.length === 2);
    const thirdId = FakeWorker.instances[1].messages[1].id;
    FakeWorker.instances[1].emit('message', { id: thirdId, diagnostics: [] });
    FakeWorker.instances[0].emit('message', { id: firstId, diagnostics: [] });

    await expect(first).resolves.toEqual([]);
    await expect(second).resolves.toEqual([{ ruleId: 'b' }]);
    await expect(third).resolves.toEqual([]);
    await pool.close();
  });

  it('rejects only the failed task and replaces a crashed worker', async () => {
    const pool = createMermaidPool({ size: 1, loadWorkerThreads: fakeThreads() });
    const failed = pool.run([{ text: 'a', location: {} }]);
    await waitFor(() => FakeWorker.instances.length === 1);
    const crashed = FakeWorker.instances[0];
    crashed.emit('error', new Error('worker crashed'));

    await expect(failed).rejects.toThrow('worker crashed');

    const next = pool.run([{ text: 'b', location: {} }]);
    await waitFor(() => FakeWorker.instances.length === 2);
    const replacement = FakeWorker.instances[1];
    replacement.emit('message', {
      id: replacement.messages[0].id,
      diagnostics: [],
    });
    await expect(next).resolves.toEqual([]);
    expect(crashed.terminated).toBe(true);
    await pool.close();
  });

  it('unrefs idle workers and terminate them on close', async () => {
    const pool = createMermaidPool({ size: 1, loadWorkerThreads: fakeThreads() });
    const result = pool.run([{ text: 'a', location: {} }]);
    await waitFor(() => FakeWorker.instances.length === 1);
    const worker = FakeWorker.instances[0];
    worker.emit('message', { id: worker.messages[0].id, diagnostics: [] });
    await result;
    expect(worker.refCount).toBe(1);
    expect(worker.unrefCount).toBe(1);

    await pool.close();
    expect(worker.terminated).toBe(true);
    await expect(pool.run([{ text: 'b', location: {} }])).rejects.toThrow('closed');
  });

  it('rejects queued work when startup fails and stays closed', async () => {
    const pool = createMermaidPool({
      size: 1,
      loadWorkerThreads: async () => {
        throw new Error('restricted');
      },
    });
    const first = pool.run([{ text: 'a', location: {} }]);
    const second = pool.run([{ text: 'b', location: {} }]);
    await expect(first).rejects.toThrow('worker startup failed');
    await expect(second).rejects.toThrow('worker startup failed');
    await pool.close();
  });
});
