/**
 * Maps the app's normalized {@link import('./engine/diagnostics.js').Diagnostic}
 * shape to CodeMirror lint diagnostics.
 *
 * @typedef {{ from: number, to: number, severity: 'error' | 'warning' | 'info', message: string }} CodeMirrorDiagnostic
 */

/** @param {{ lines: number, length: number, line(n: number): { from: number, to: number, length: number } }} doc @param {number} line */
function clampLine(doc, line) {
  return Math.min(Math.max(1, line), doc.lines);
}

/** @param {{ from: number, length: number }} line @param {number} column */
function offsetInLine(line, column) {
  const clamped = Math.min(Math.max(1, column), line.length + 1);
  return line.from + (clamped - 1);
}

/**
 * @param {Array<any> | null | undefined} diagnostics
 * @param {{ doc: { lines: number, length: number, line(n: number): { from: number, to: number, length: number } } } | null | undefined} state
 * @returns {CodeMirrorDiagnostic[]}
 */
export function toCodeMirrorDiagnostics(diagnostics, state) {
  if (!Array.isArray(diagnostics) || !state || !state.doc) {
    return [];
  }
  const markers = [];
  const doc = state.doc;

  for (const diagnostic of diagnostics) {
    if (!diagnostic || typeof diagnostic !== 'object') continue;
    const location = diagnostic.location;
    if (!location || typeof location !== 'object') continue;
    if (!Number.isFinite(location.line) || location.line < 1) continue;
    if (!Number.isFinite(location.column) || location.column < 1) continue;

    const startLineNumber = clampLine(doc, Math.floor(location.line));
    const startColumn = Math.floor(location.column);
    const endLineNumber = Number.isFinite(location.endLine) && location.endLine >= Math.floor(location.line)
      ? clampLine(doc, Math.floor(location.endLine))
      : startLineNumber;
    let endColumn = Number.isFinite(location.endColumn) && location.endColumn > 0
      ? Math.floor(location.endColumn)
      : startColumn + 1;
    if (endLineNumber === startLineNumber && endColumn <= startColumn) {
      endColumn = startColumn + 1;
    }

    const from = offsetInLine(doc.line(startLineNumber), startColumn);
    let to = Math.min(offsetInLine(doc.line(endLineNumber), endColumn), doc.length);
    if (to <= from) {
      to = Math.min(doc.length, from + 1);
    }

    const severity = diagnostic.severity === 'error'
      ? 'error'
      : diagnostic.severity === 'info'
        ? 'info'
        : 'warning';

    markers.push({
      from,
      to,
      severity,
      message: typeof diagnostic.message === 'string' ? diagnostic.message : '',
    });
  }

  return markers;
}
