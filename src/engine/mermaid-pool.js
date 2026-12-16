import { availableParallelism } from 'node:os';

const WORKER_URL = new URL('./mermaid-worker.js', import.meta.url);
const DEFAULT_MAX_WORKERS = 4;

function defaultPoolSize() {
  try {
    const cpus = availableParallelism();
    return Math.max(1, Math.min(DEFAULT_MAX_WORKERS, cpus));
  } catch {
    return 1;
  }
}

function errorOf(value) {
  return value instanceof Error ? value : new Error(String(value));
}

function loadWorkerThreads() {
  return import('node:worker_threads');
}

/**
 * Pool of Node workers that validate Mermaid syntax.
 * Idle workers are unref'ed so they never keep the process alive; close()
 * terminates them immediately.
 * @param {{ size?: number, loadWorkerThreads?: () => Promise<any> }} [options]
 */
export function createMermaidPool({
  size = defaultPoolSize(),
  loadWorkerThreads: loadThreads = loadWorkerThreads,
} = {}) {
  const maxWorkers = Math.max(1, Math.floor(size));
  /** @type {Set<any>} */
  const workers = new Set();
  /** @type {Set<Promise<any>>} */
  const spawns = new Set();
  const queue = [];
  let starting = 0;
  let nextId = 1;
  let closed = false;
  let closePromise;

  function dispatch() {
    if (closed) return;

    for (const entry of workers) {
      if (queue.length === 0) break;
      if (!entry.task && !entry.disposed) assign(entry, queue.shift());
    }

    while (queue.length > workers.size + starting && workers.size + starting < maxWorkers) {
      starting += 1;
      const spawn = startWorker();
      spawns.add(spawn);
      spawn.then((entry) => {
        spawns.delete(spawn);
        starting -= 1;
        if (closed) return;
        workers.add(entry);
        dispatch();
      }, (error) => {
        spawns.delete(spawn);
        starting -= 1;
        if (closed) return;
        const failure = errorOf(error);
        while (queue.length > 0) queue.shift().reject(failure);
      });
    }
  }

  function assign(entry, task) {
    entry.task = task;
    try {
      if (typeof entry.worker.ref === 'function') entry.worker.ref();
      entry.worker.postMessage({ id: task.id, fences: task.fences, file: task.file });
    } catch (error) {
      disposeEntry(entry, errorOf(error));
    }
  }

  function finishTask(entry, error, diagnostics) {
    const task = entry.task;
    if (!task) return;
    entry.task = null;
    if (typeof entry.worker.unref === 'function') entry.worker.unref();
    if (error !== undefined) task.reject(errorOf(error));
    else task.resolve(Array.isArray(diagnostics) ? diagnostics : []);
    dispatch();
  }

  function terminateEntry(entry) {
    if (entry.terminated) return Promise.resolve();
    entry.terminated = true;
    entry.disposed = true;
    try {
      const result = entry.worker.terminate();
      if (result && typeof result.then === 'function') return result.then(() => {}, () => {});
    } catch {
      // Worker was already terminated or failed to start.
    }
    return Promise.resolve();
  }

  function disposeEntry(entry, error) {
    if (entry.disposed) return;
    entry.disposed = true;
    workers.delete(entry);
    if (typeof entry.cleanup === 'function') entry.cleanup();
    const task = entry.task;
    entry.task = null;
    if (task) task.reject(errorOf(error));
    terminateEntry(entry);
    dispatch();
  }

  function attach(worker) {
    const entry = {
      worker, task: null, disposed: false, terminated: false, cleanup: null,
    };
    const onMessage = (message) => {
      if (!entry.task || !message || message.id !== entry.task.id) return;
      if (message.error !== undefined) finishTask(entry, message.error);
      else finishTask(entry, undefined, message.diagnostics);
    };
    const onError = (error) => disposeEntry(entry, errorOf(error));
    const onExit = (code) => {
      if (!entry.disposed) disposeEntry(entry, new Error(`Mermaid worker exited with code ${code}`));
    };
    worker.on('message', onMessage);
    worker.on('error', onError);
    worker.on('exit', onExit);
    entry.cleanup = () => {
      if (typeof worker.off === 'function') {
        worker.off('message', onMessage);
        worker.off('error', onError);
        worker.off('exit', onExit);
      } else if (typeof worker.removeListener === 'function') {
        worker.removeListener('message', onMessage);
        worker.removeListener('error', onError);
        worker.removeListener('exit', onExit);
      }
    };
    return entry;
  }

  async function startWorker() {
    let threadModule;
    try {
      threadModule = await loadThreads();
    } catch (error) {
      throw new Error(`Mermaid worker startup failed: ${errorOf(error).message}`, { cause: error });
    }
    const Worker = threadModule?.Worker;
    if (typeof Worker !== 'function') {
      throw new Error('Mermaid worker startup failed: worker_threads Worker is unavailable');
    }
    let worker;
    try {
      // Inherited --input-type breaks file-based worker entrypoints.
      worker = new Worker(WORKER_URL, { execArgv: [] });
    } catch (error) {
      throw new Error(`Mermaid worker startup failed: ${errorOf(error).message}`, { cause: error });
    }
    return attach(worker);
  }

  return {
    /**
     * @param {Array<{ text: string, location: any }>} fences
     * @param {string | null} [file]
     * @returns {Promise<any[]>}
     */
    run(fences, file = null) {
      if (closed) return Promise.reject(new Error('Mermaid worker pool is closed'));
      return new Promise((resolve, reject) => {
        queue.push({ id: nextId++, fences, file, resolve, reject });
        dispatch();
      });
    },
    close() {
      if (closed && closePromise) return closePromise;
      closed = true;
      const error = new Error('Mermaid worker pool is closed');
      while (queue.length > 0) queue.shift().reject(error);
      const entries = [...workers];
      workers.clear();
      const terminations = entries.map((entry) => {
        const task = entry.task;
        entry.task = null;
        if (task) task.reject(error);
        if (typeof entry.cleanup === 'function') entry.cleanup();
        if (typeof entry.worker.unref === 'function') entry.worker.unref();
        return terminateEntry(entry);
      });
      const pendingSpawns = [...spawns].map((spawn) => spawn.then((entry) => {
        terminateEntry(entry);
      }, () => {}));
      closePromise = Promise.all([...terminations, ...pendingSpawns]).then(() => undefined);
      return closePromise;
    },
  };
}
