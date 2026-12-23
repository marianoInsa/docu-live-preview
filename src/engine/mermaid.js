import { sortDiagnostics } from './diagnostics.js';
import {
  MERMAID_CONFIG, parseFences, runtimeFailure,
} from './mermaid-syntax.js';
import { mapTokenLocations } from './positions.js';
import { lexMarkdown } from './render.js';
import { collectMermaidFences } from './mermaid-fences.js';

let mermaidLoader;

function loadMermaid() {
  if (!mermaidLoader) {
    mermaidLoader = import('mermaid')
      .then((module) => module.default)
      .catch((error) => {
        mermaidLoader = undefined;
        throw error;
      });
  }
  return mermaidLoader;
}

const PARSER_GLOBALS = ['window', 'document', 'DOMParser'];

/**
 * In Node, dompurify evaluates without a window and becomes a no-op factory.
 * Give its cached default export a working sanitizer bound to the current
 * adapter DOM so Mermaid's label sanitization works without browser globals.
 * @param {any} win
 */
async function ensureDomPurify(win) {
  const module = await import('dompurify');
  const purifier = module.default;
  if (typeof purifier !== 'function') return;
  const working = purifier(win);
  if (typeof working.addHook === 'function') {
    // Rebind every run so concurrent engines never reuse another window's sanitizer.
    Object.assign(purifier, working);
  }
}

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

/**
 * Fallback in-process parser DOM setup for adapters that do not provide a
 * worker-backed parser. In Node, temporarily install the adapter DOM and
 * restore the previous globals afterwards.
 * @param {any} dom
 * @param {() => Promise<any>} callback
 */
async function withParserDom(dom, callback) {
  return withMermaidLock(async () => {
    if (
      typeof globalThis.window !== 'undefined'
      && typeof globalThis.document !== 'undefined'
      && typeof globalThis.DOMParser !== 'undefined'
    ) {
      return callback();
    }
    const win = dom?.window;
    if (!win || !win.document) return callback();

    /** @type {Array<{ key: string, descriptor: PropertyDescriptor | undefined }>} */
    const saved = PARSER_GLOBALS.map((key) => ({
      key,
      descriptor: Object.getOwnPropertyDescriptor(globalThis, key),
    }));
    globalThis.window = win;
    globalThis.document = win.document;
    globalThis.DOMParser = win.DOMParser;
    try {
      await ensureDomPurify(win);
      return await callback();
    } finally {
      for (const { key, descriptor } of saved) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
    }
  });
}

/**
 * Validates already-collected Mermaid fences and maps parser offsets to their locations.
 * @param {Array<{ text: string, location: any }>} fences
 * @param {{
 *   file?: string | null,
 *   dom?: any,
 *   parseFences?: (fences: Array<{ text: string, location: any }>, file: string | null) => Promise<any[]>,
 *   isCancelled?: () => boolean,
 * }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaidFences(fences, {
  file = null,
  dom,
  parseFences: parse,
  isCancelled,
} = {}) {
  if (typeof isCancelled === 'function' && isCancelled()) {
    return { id: 'mermaid', status: 'skipped', reason: 'cancelled', diagnostics: [] };
  }
  if (!Array.isArray(fences) || fences.length === 0) {
    return { id: 'mermaid', status: 'passed', diagnostics: [] };
  }

  let diagnostics;
  try {
    if (typeof parse === 'function') {
      diagnostics = await parse(fences, file);
    } else {
      diagnostics = await withParserDom(dom, async () => {
        if (typeof isCancelled === 'function' && isCancelled()) return null;
        const mermaid = await loadMermaid();
        mermaid.initialize(MERMAID_CONFIG);
        const found = await parseFences(mermaid, fences, file, { isCancelled });
        if (typeof isCancelled === 'function' && isCancelled()) return null;
        return found;
      });
    }
  } catch (error) {
    return runtimeFailure(error);
  }

  if (diagnostics === null || (typeof isCancelled === 'function' && isCancelled())) {
    return { id: 'mermaid', status: 'skipped', reason: 'cancelled', diagnostics: [] };
  }

  const sorted = sortDiagnostics(diagnostics);
  return {
    id: 'mermaid',
    status: sorted.length > 0 ? 'findings' : 'passed',
    diagnostics: sorted,
  };
}

/**
 * @param {string} markdown
 * @param {{
 *   file?: string | null,
 *   dom?: any,
 *   parseFences?: (fences: Array<{ text: string, location: any }>, file: string | null) => Promise<any[]>,
 * }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaid(markdown, { file = null, dom, parseFences: parse } = {}) {
  let fences;
  try {
    const { tokens } = lexMarkdown(markdown, { file, mapLocations: false });
    fences = collectMermaidFences(tokens, null, file);
    if (fences.length > 0) {
      const locations = mapTokenLocations(tokens, markdown, file);
      fences = collectMermaidFences(tokens, locations, file);
    }
  } catch (error) {
    return runtimeFailure(error);
  }

  return checkMermaidFences(fences, { file, dom, parseFences: parse });
}
