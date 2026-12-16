import { sortDiagnostics } from './diagnostics.js';
import { mapTokenLocations } from './positions.js';
import { lexMarkdown } from './render.js';
import { collectMermaidFences } from './mermaid-fences.js';

const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,
};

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

function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

/**
 * @param {any} error
 * @returns {import('./diagnostics.js').CheckResult}
 */
function runtimeFailure(error) {
  const message = errorMessage(error).trim();
  return {
    id: 'mermaid',
    status: 'failed',
    diagnostics: [],
    error: {
      code: 'MERMAID_RUNTIME_ERROR',
      message: message || 'Mermaid validation failed',
    },
  };
}

function isSyntaxError(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.hash && typeof error.hash === 'object') return true;
  if (error.name === 'UnknownDiagramError') return true;
  const constructorName = error.constructor?.name;
  return constructorName === 'UnknownDiagramError' || constructorName === 'MermaidParseError';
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
 * globals; in the browser the preview and validation share it so one cannot
 * replace the other's Mermaid configuration while it is rendering or parsing.
 * @param {() => Promise<any>} task
 */
export function withMermaidLock(task) {
  const result = mermaidQueue.then(task, task);
  mermaidQueue = result.then(() => undefined, () => undefined);
  return result;
}

/**
 * Mermaid's parser sanitizes some diagram types with DOMPurify, which needs
 * browser globals. In Node, temporarily install the adapter DOM and restore
 * the previous globals afterwards.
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

function relativeLine(error) {
  const loc = error?.hash?.loc;
  if (loc && Number.isFinite(loc.first_line) && loc.first_line >= 1) {
    return Math.floor(loc.first_line);
  }
  const match = /line\s+(\d+)/i.exec(errorMessage(error));
  if (match && Number(match[1]) >= 1) return Number(match[1]);
  if (Number.isFinite(error?.hash?.line) && error.hash.line >= 1) {
    return Math.floor(error.hash.line);
  }
  return 1;
}

function parserColumn(error) {
  const column = error?.hash?.loc?.first_column;
  return Number.isFinite(column) && column >= 1 ? Math.floor(column) : 1;
}

/**
 * Validates already-collected Mermaid fences and maps parser offsets to their locations.
 * @param {Array<{ text: string, location: any }>} fences
 * @param {{ file?: string | null, dom?: any }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaidFences(fences, { file = null, dom } = {}) {
  if (!Array.isArray(fences) || fences.length === 0) {
    return { id: 'mermaid', status: 'passed', diagnostics: [] };
  }

  let diagnostics;
  try {
    diagnostics = await withParserDom(dom, async () => {
      const mermaid = await loadMermaid();
      mermaid.initialize(MERMAID_CONFIG);
      const found = [];
      for (const { text, location } of fences) {
        try {
          await mermaid.parse(text);
        } catch (error) {
          if (!isSyntaxError(error)) throw error;
          const message = errorMessage(error).replace(/\s+/g, ' ').trim()
            || 'Invalid Mermaid syntax';
          found.push({
            ruleId: 'mermaid/syntax-error',
            severity: 'error',
            source: 'mermaid',
            message,
            location: {
              file: location.file ?? file ?? null,
              line: location.line + relativeLine(error),
              column: location.column + parserColumn(error) - 1,
            },
          });
        }
      }
      return found;
    });
  } catch (error) {
    return runtimeFailure(error);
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
 * @param {{ file?: string | null, dom?: any }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaid(markdown, { file = null, dom } = {}) {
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

  return checkMermaidFences(fences, { file, dom });
}
