import { JSDOM } from 'jsdom';
import DOMPurify from 'dompurify';
import { createMarkdownEngine } from './index.js';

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
 * @param {{ platform?: string, lintConfig?: object }} [options]
 */
export function createNodeEngine({ platform, lintConfig } = {}) {
  return createMarkdownEngine({ dom: createNodeDomAdapter(), platform, lintConfig });
}
