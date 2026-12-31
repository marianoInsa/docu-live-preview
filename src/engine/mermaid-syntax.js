/** @type {{ startOnLoad: boolean, securityLevel: 'strict', suppressErrorRendering: boolean, layout: 'dagre' }} */
export const MERMAID_CONFIG = {
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,
  layout: 'dagre',
};

export function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

/**
 * @param {any} error
 * @returns {import('./diagnostics.js').CheckResult}
 */
export function runtimeFailure(error) {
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

export function isSyntaxError(error) {
  if (!error || typeof error !== 'object') return false;
  if (error.hash && typeof error.hash === 'object') return true;
  if (error.name === 'UnknownDiagramError') return true;
  const constructorName = error.constructor?.name;
  return constructorName === 'UnknownDiagramError' || constructorName === 'MermaidParseError';
}

export function relativeLine(error) {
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

export function parserColumn(error) {
  const column = error?.hash?.loc?.first_column;
  return Number.isFinite(column) && column >= 1 ? Math.floor(column) : 1;
}

/**
 * Parses each Mermaid fence with an initialized Mermaid instance.
 * Syntax errors become diagnostics; unexpected parser errors are thrown.
 * @param {any} mermaid
 * @param {Array<{ text: string, location: { file?: string | null, line: number, column: number } }>} fences
 * @param {string | null} file
 * @param {{ isCancelled?: () => boolean }} [options]
 * @returns {Promise<import('./diagnostics.js').Diagnostic[]>}
 */
export async function parseFences(mermaid, fences, file, { isCancelled } = {}) {
  /** @type {import('./diagnostics.js').Diagnostic[]} */
  const found = [];
  for (const { text, location } of fences) {
    if (typeof isCancelled === 'function' && isCancelled()) return found;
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
        certainty: 'exact',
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
}
