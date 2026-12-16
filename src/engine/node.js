import { JSDOM } from 'jsdom';
import DOMPurify from 'dompurify';
import { createMarkdownEngine } from './index.js';
import { createMermaidPool } from './mermaid-pool.js';

const NODE_DOM_URL = 'http://localhost/';

function createNodeDomAdapter() {
  const { window } = new JSDOM('<!doctype html><html><body></body></html>', { url: NODE_DOM_URL });
  let purifier;

  return {
    window,
    document: window.document,
    parseHtml(html) {
      return new window.DOMParser().parseFromString(html, 'text/html');
    },
    createPurifier() {
      if (!purifier) purifier = DOMPurify(window);
      return purifier;
    },
  };
}

/**
 * Node engine. Mermaid syntax checks run in an isolated worker pool so the
 * main process never installs browser globals or shares a validation lock.
 * Call `close()` to terminate idle workers early; idle workers are unref'ed
 * and do not keep the process alive.
 * @param {{ platform?: string, lintConfig?: object }} [options]
 */
export function createNodeEngine({ platform, lintConfig } = {}) {
  const pool = createMermaidPool();
  const engine = createMarkdownEngine({
    dom: createNodeDomAdapter(),
    platform,
    lintConfig,
    mermaidParser: (fences, file) => pool.run(fences, file),
  });

  return {
    ...engine,
    close() {
      return pool.close();
    },
  };
}
