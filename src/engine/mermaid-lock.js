let mermaidQueue = Promise.resolve();

/**
 * Serializes Mermaid critical sections. In Node this protects temporary DOM
 * globals used by the fallback parser; node.js uses an isolated worker pool
 * instead. In the browser the preview and validation share it so one cannot
 * replace the other's Mermaid configuration while it is rendering or parsing.
 * @param {() => Promise<any>} task
 */
export function withMermaidLock(task) {
  const result = mermaidQueue.then(task, task);
  mermaidQueue = result.then(() => undefined, () => undefined);
  return result;
}
