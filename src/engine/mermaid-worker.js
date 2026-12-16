import { parentPort } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import DOMPurify from 'dompurify';
import { MERMAID_CONFIG, errorMessage, parseFences } from './mermaid-syntax.js';

const NODE_DOM_URL = 'http://localhost/';

let mermaidPromise;

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = (async () => {
      // Worker-local globals only. The main Node process never sees them.
      const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: NODE_DOM_URL });
      globalThis.window = window;
      globalThis.document = window.document;
      globalThis.DOMParser = window.DOMParser;
      const working = DOMPurify(window);
      if (typeof working.addHook === 'function') Object.assign(DOMPurify, working);
      const mermaid = (await import('mermaid')).default;
      mermaid.initialize(MERMAID_CONFIG);
      return mermaid;
    })().catch((error) => {
      mermaidPromise = undefined;
      throw error;
    });
  }
  return mermaidPromise;
}

parentPort.on('message', async ({ id, fences, file }) => {
  try {
    const mermaid = await loadMermaid();
    const diagnostics = await parseFences(mermaid, fences, file);
    parentPort.postMessage({ id, diagnostics });
  } catch (error) {
    parentPort.postMessage({ id, error: errorMessage(error) });
  }
});
