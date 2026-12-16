/**
 * @typedef {'markdownlint' | 'math' | 'mermaid' | 'platform'} CheckId
 * @typedef {'passed' | 'findings' | 'skipped' | 'failed'} CheckStatus
 * @typedef {'error' | 'warning' | 'info'} DiagnosticSeverity
 * @typedef {'markdownlint' | 'katex' | 'mermaid' | 'platform' | 'github-remote'} DiagnosticSource
 * @typedef {'exact' | 'heuristic'} DiagnosticCertainty
 * @typedef {{ file: string | null, line: number, column: number, endLine?: number, endColumn?: number }} DiagnosticLocation
 * @typedef {{
 *   ruleId: string,
 *   severity: DiagnosticSeverity,
 *   source: DiagnosticSource,
 *   message: string,
 *   location: DiagnosticLocation,
 *   certainty?: DiagnosticCertainty,
 * }} Diagnostic
 * @typedef {{
 *   id: CheckId,
 *   status: CheckStatus,
 *   diagnostics: Diagnostic[],
 *   reason?: string,
 *   details?: { length: number, maxLength: number },
 *   error?: { code: string, message: string, details?: any },
 * }} CheckResult
 * @typedef {{
 *   schemaVersion: number,
 *   status: 'complete' | 'incomplete' | 'error',
 *   diagnostics: Diagnostic[],
 *   checks: CheckResult[],
 *   coverage: {
 *     performedChecks: string[],
 *     skippedChecks: string[],
 *     failedChecks: string[],
 *     uncheckedFeatures: string[],
 *   },
 * }} ValidationResult
 */

export const CHECK_ORDER = /** @type {CheckId[]} */ (['markdownlint', 'math', 'mermaid', 'platform']);
export const VALIDATION_SCHEMA_VERSION = 1;

/** @param {any} a @param {any} b */
function compareStrings(a, b) {
  const left = a === null || a === undefined ? '' : String(a);
  const right = b === null || b === undefined ? '' : String(b);
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

/** @param {any} value */
function numberOrZero(value) {
  return Number.isFinite(value) ? value : 0;
}

/** @param {Diagnostic} a @param {Diagnostic} b */
function compareDiagnostics(a, b) {
  const left = /** @type {any} */ (a.location) || {};
  const right = /** @type {any} */ (b.location) || {};
  return (
    compareStrings(left.file, right.file)
    || numberOrZero(left.line) - numberOrZero(right.line)
    || numberOrZero(left.column) - numberOrZero(right.column)
    || numberOrZero(left.endLine) - numberOrZero(right.endLine)
    || numberOrZero(left.endColumn) - numberOrZero(right.endColumn)
    || compareStrings(a.source, b.source)
    || compareStrings(a.ruleId, b.ruleId)
    || compareStrings(a.message, b.message)
  );
}

/**
 * @param {Diagnostic[]} diagnostics
 * @returns {Diagnostic[]}
 */
export function sortDiagnostics(diagnostics) {
  if (!Array.isArray(diagnostics)) return [];
  return diagnostics
    .filter((diagnostic) => diagnostic && typeof diagnostic === 'object')
    .slice()
    .sort(compareDiagnostics);
}

/**
 * Combines check results in fixed order. Any failed check makes the result an
 * error; otherwise any skipped check makes it incomplete.
 * @param {CheckResult[]} checks
 * @param {{ uncheckedFeatures?: string[] }} [options]
 * @returns {ValidationResult}
 */
export function combineChecks(checks, { uncheckedFeatures = [] } = {}) {
  const list = (Array.isArray(checks) ? checks : [])
    .filter((check) => check && typeof check === 'object')
    .slice()
    .sort((a, b) => {
      const left = CHECK_ORDER.indexOf(a.id);
      const right = CHECK_ORDER.indexOf(b.id);
      const leftRank = left === -1 ? CHECK_ORDER.length : left;
      const rightRank = right === -1 ? CHECK_ORDER.length : right;
      return leftRank - rightRank;
    });

  const diagnostics = sortDiagnostics(
    list.flatMap((check) => (Array.isArray(check.diagnostics) ? check.diagnostics : [])),
  );

  /** @type {'complete' | 'incomplete' | 'error'} */
  let status = 'complete';
  if (list.some((check) => check.status === 'failed')) {
    status = 'error';
  } else if (list.some((check) => check.status === 'skipped')) {
    status = 'incomplete';
  }

  const idsWithStatus = (statuses) => list
    .filter((check) => statuses.includes(check.status))
    .map((check) => check.id);
  const coverage = {
    performedChecks: list
      .filter((check) => check.status === 'passed' || check.status === 'findings')
      .map((check) => check.id),
    skippedChecks: idsWithStatus(['skipped']),
    failedChecks: idsWithStatus(['failed']),
    uncheckedFeatures: (Array.isArray(uncheckedFeatures) ? uncheckedFeatures : []).slice(),
  };

  return {
    schemaVersion: VALIDATION_SCHEMA_VERSION,
    status,
    diagnostics,
    checks: list,
    coverage,
  };
}

/**
 * @param {Diagnostic[]} diagnostics
 * @param {any} monaco
 */
export function toMonacoMarkers(diagnostics, monaco) {
  if (!Array.isArray(diagnostics)) {
    return [];
  }
  const markers = [];
  for (const diagnostic of diagnostics) {
    if (!diagnostic || typeof diagnostic !== 'object') continue;
    const location = diagnostic.location;
    if (!location || typeof location !== 'object') continue;
    if (!Number.isFinite(location.line) || location.line < 1) continue;
    if (!Number.isFinite(location.column) || location.column < 1) continue;

    const startLineNumber = Math.floor(location.line);
    const startColumn = Math.floor(location.column);
    const endLineNumber = Number.isFinite(location.endLine) && location.endLine >= startLineNumber
      ? Math.floor(location.endLine)
      : startLineNumber;
    let endColumn = Number.isFinite(location.endColumn) && location.endColumn > 0
      ? Math.floor(location.endColumn)
      : startColumn + 1;
    if (endLineNumber === startLineNumber && endColumn <= startColumn) {
      endColumn = startColumn + 1;
    }

    let severity = monaco?.MarkerSeverity?.Warning;
    if (diagnostic.severity === 'error') {
      severity = monaco?.MarkerSeverity?.Error;
    } else if (diagnostic.severity === 'info') {
      severity = monaco?.MarkerSeverity?.Info;
    }

    markers.push({
      startLineNumber,
      endLineNumber,
      startColumn,
      endColumn,
      message: typeof diagnostic.message === 'string' ? diagnostic.message : '',
      severity,
      code: diagnostic.ruleId,
      source: diagnostic.source,
    });
  }
  return markers;
}
