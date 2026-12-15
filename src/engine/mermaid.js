import { sortDiagnostics } from './diagnostics.js';
import { lexMarkdown } from './render.js';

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
  return /parse error|lexical error|parsing failed|syntax error|no diagram type detected/i
    .test(errorMessage(error));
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

function isMermaidFence(token) {
  if (token.type !== 'code') return false;
  const firstLangWord = String(token.lang || '').trim().split(/\s+/)[0].toLowerCase();
  return firstLangWord === 'mermaid';
}

function visitTokens(tokens, visit) {
  for (const token of tokens || []) {
    if (!token || typeof token !== 'object') continue;
    visit(token);
    if (Array.isArray(token.tokens)) visitTokens(token.tokens, visit);
    if (Array.isArray(token.items)) visitTokens(token.items, visit);
    if (Array.isArray(token.header)) visitTokens(token.header, visit);
    if (Array.isArray(token.rows)) {
      for (const row of token.rows) {
        if (Array.isArray(row)) visitTokens(row, visit);
      }
    }
  }
}

/**
 * @param {string} markdown
 * @param {{ file?: string | null }} [options]
 * @returns {Promise<import('./diagnostics.js').CheckResult>}
 */
export async function checkMermaid(markdown, { file = null } = {}) {
  let fences;
  try {
    const { tokens, locations } = lexMarkdown(markdown, { file });
    fences = [];
    visitTokens(tokens, (token) => {
      if (!isMermaidFence(token)) return;
      const location = locations.get(token) || { file, line: 1, column: 1 };
      fences.push({ token, location });
    });
  } catch (error) {
    return runtimeFailure(error);
  }

  if (fences.length === 0) {
    return { id: 'mermaid', status: 'passed', diagnostics: [] };
  }

  let mermaid;
  try {
    mermaid = await loadMermaid();
    mermaid.initialize(MERMAID_CONFIG);
  } catch (error) {
    return runtimeFailure(error);
  }

  const diagnostics = [];
  for (const { token, location } of fences) {
    try {
      await mermaid.parse(token.text);
    } catch (error) {
      if (!isSyntaxError(error)) return runtimeFailure(error);
      const message = errorMessage(error).replace(/\s+/g, ' ').trim() || 'Invalid Mermaid syntax';
      diagnostics.push({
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

  const sorted = sortDiagnostics(diagnostics);
  return {
    id: 'mermaid',
    status: sorted.length > 0 ? 'findings' : 'passed',
    diagnostics: sorted,
  };
}
