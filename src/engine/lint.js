import { lint as markdownlintSyncLint } from 'markdownlint/sync';
import rawLintConfig from '../../markdownlint.config.json' with { type: 'json' };
import { sortDiagnostics } from './diagnostics.js';

// Canonical defaults shared with markdownlint-cli2 via .markdownlint-cli2.jsonc.
// Per-call config overrides are shallow-merged over these defaults without mutating either.
// shortcut: shallow freeze covers current primitive rule values; deep-freeze if config gains object rules.
export const DEFAULT_LINT_CONFIG = Object.freeze({ ...rawLintConfig });

const VALID_SEVERITIES = ['error', 'warning', 'info'];

/**
 * @param {string} markdown
 * @param {any} [config]
 */
function runMarkdownlint(markdown, config = DEFAULT_LINT_CONFIG) {
  return markdownlintSyncLint({
    strings: { content: String(markdown ?? '') },
    config: config ?? DEFAULT_LINT_CONFIG,
  });
}

/**
 * @param {any} result
 */
export function formatLintMessage(result) {
  const ruleNames = (Array.isArray(result?.ruleNames) ? result.ruleNames : []).filter(
    (name) => typeof name === 'string' && name,
  );
  const ruleName = ruleNames[0] || 'markdownlint';
  const alias = ruleNames[1] ? `/${ruleNames[1]}` : '';
  const description = result?.ruleDescription || '';
  const detail = result?.errorDetail ? ` [${result.errorDetail}]` : '';
  return `${ruleName}${alias}: ${description}${detail}`;
}

/** @param {any} severity */
function normalizeSeverity(severity) {
  const value = typeof severity === 'string' ? severity.toLowerCase() : '';
  return VALID_SEVERITIES.includes(value) ? value : 'error';
}

/**
 * @param {any} results Raw markdownlint results (array or `{ content }`).
 * @param {string | null} [file]
 */
export function normalizeMarkdownlintResult(results, file = null) {
  const list = Array.isArray(results)
    ? results
    : Array.isArray(results?.content)
      ? results.content
      : [];
  const diagnostics = [];
  for (const result of list) {
    if (!result || typeof result !== 'object') continue;
    if (!Number.isFinite(result.lineNumber) || result.lineNumber < 1) continue;
    const line = Math.floor(result.lineNumber);
    const range = Array.isArray(result.errorRange) ? result.errorRange : null;
    const rawColumn = range?.[0];
    const rawLength = range?.[1];
    const column = Number.isFinite(rawColumn) && rawColumn >= 1 ? Math.floor(rawColumn) : 1;
    /** @type {import('./diagnostics.js').DiagnosticLocation} */
    const location = { file: file ?? null, line, column };
    if (range && Number.isFinite(rawLength) && rawLength >= 1) {
      location.endColumn = column + Math.floor(rawLength);
    }
    const ruleNames = Array.isArray(result.ruleNames) ? result.ruleNames : [];
    diagnostics.push({
      ruleId: typeof ruleNames[0] === 'string' && ruleNames[0] ? ruleNames[0] : 'markdownlint',
      severity: normalizeSeverity(result.severity),
      source: 'markdownlint',
      certainty: 'exact',
      message: formatLintMessage(result),
      location,
    });
  }
  return diagnostics;
}

/**
 * @param {any} config
 * @returns {{ key: string, value: any } | null}
 */
function findInvalidConfig(config) {
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    return { key: 'config', value: config };
  }
  for (const [key, value] of Object.entries(config)) {
    if (key === 'default') {
      if (typeof value !== 'boolean') return { key, value };
      continue;
    }
    if (typeof value === 'boolean') continue;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { key, value };
    }
    if (Object.prototype.hasOwnProperty.call(value, 'severity')
      && !VALID_SEVERITIES.includes(value.severity)) {
      return { key: `${key}.severity`, value: value.severity };
    }
  }
  return null;
}

/**
 * Clones an invalid config value into a JSON-safe form for the error message
 * and details, so circular objects and BigInt never mask INVALID_CONFIG.
 * @param {any} value
 */
function sanitizeConfigValue(value) {
  const seen = new WeakSet();
  try {
    const json = JSON.stringify(value, (_key, item) => {
      if (typeof item === 'bigint') return `${item}n`;
      if (item && typeof item === 'object') {
        if (seen.has(item)) return '[Circular]';
        seen.add(item);
      }
      return item;
    });
    return json === undefined ? String(value) : JSON.parse(json);
  } catch {
    return String(value);
  }
}

/**
 * @param {string} markdown
 * @param {{
 *   config?: any,
 *   file?: string | null,
 *   maxLength?: number,
 *   lintFn?: (markdown: string, config?: any) => any,
 * }} [options]
 * @returns {import('./diagnostics.js').CheckResult}
 */
export function lintMarkdown(markdown, {
  config = DEFAULT_LINT_CONFIG,
  file = null,
  maxLength,
  lintFn = runMarkdownlint,
} = {}) {
  let effectiveConfig = DEFAULT_LINT_CONFIG;
  let invalid = null;
  if (config !== DEFAULT_LINT_CONFIG && config !== undefined && config !== null) {
    invalid = findInvalidConfig(config);
    if (!invalid) effectiveConfig = { ...DEFAULT_LINT_CONFIG, ...config };
  }
  if (invalid) {
    const value = sanitizeConfigValue(invalid.value);
    return {
      id: 'markdownlint',
      status: 'failed',
      diagnostics: [],
      error: {
        code: 'INVALID_CONFIG',
        message: `Invalid lint config for "${invalid.key}": ${JSON.stringify(value)}`,
        details: { key: invalid.key, value },
      },
    };
  }

  const text = String(markdown ?? '');
  if (Number.isFinite(maxLength) && text.length > maxLength) {
    return {
      id: 'markdownlint',
      status: 'skipped',
      reason: 'size-limit',
      details: { length: text.length, maxLength },
      diagnostics: [],
    };
  }

  try {
    const rawResults = lintFn(text, effectiveConfig);
    const diagnostics = sortDiagnostics(normalizeMarkdownlintResult(rawResults, file));
    return {
      id: 'markdownlint',
      status: diagnostics.length > 0 ? 'findings' : 'passed',
      diagnostics,
    };
  } catch (error) {
    return {
      id: 'markdownlint',
      status: 'failed',
      diagnostics: [],
      error: {
        code: 'LINT_RUNTIME_ERROR',
        message: error && typeof error.message === 'string'
          ? error.message
          : String(error),
      },
    };
  }
}
