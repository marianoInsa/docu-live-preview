import { lint } from 'markdownlint/sync';

export const DEFAULT_LINT_CONFIG = { default: true };

export function lintMarkdown(markdown, config = DEFAULT_LINT_CONFIG) {
  try {
    const results = lint({
      strings: { content: String(markdown ?? '') },
      config: config ?? DEFAULT_LINT_CONFIG,
    });
    return Array.isArray(results?.content) ? results.content : [];
  } catch {
    return [];
  }
}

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

export function toMonacoMarkers(results, monaco) {
  if (!Array.isArray(results)) {
    return [];
  }
  const markers = [];
  for (const result of results) {
    if (!result || typeof result !== 'object') {
      continue;
    }
    if (!Number.isFinite(result.lineNumber) || result.lineNumber < 1) {
      continue;
    }
    const range = Array.isArray(result.errorRange) ? result.errorRange : null;
    const rawColumn = range?.[0];
    const rawLength = range?.[1];
    const startColumn = Number.isFinite(rawColumn) && rawColumn >= 1 ? Math.floor(rawColumn) : 1;
    const length = Number.isFinite(rawLength) && rawLength >= 1 ? Math.floor(rawLength) : 1;
    markers.push({
      startLineNumber: result.lineNumber,
      endLineNumber: result.lineNumber,
      startColumn,
      endColumn: Math.max(startColumn, startColumn + length),
      message: formatLintMessage(result),
      severity:
        result.severity?.toLowerCase() === 'error'
          ? monaco?.MarkerSeverity?.Error
          : monaco?.MarkerSeverity?.Warning,
      code: result.ruleNames?.[0],
      source: 'markdownlint',
    });
  }
  return markers;
}
