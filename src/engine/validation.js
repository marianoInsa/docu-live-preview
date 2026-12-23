import { combineChecks, sortDiagnostics } from './diagnostics.js';

function errorMessage(error) {
  return error && typeof error.message === 'string' ? error.message : String(error);
}

function renderFailureCheck(id, error) {
  return {
    id,
    status: 'failed',
    diagnostics: [],
    error: { code: 'RENDER_ERROR', message: errorMessage(error) },
  };
}

/**
 * @param {any[]} diagnostics
 */
export function renderChecksFromDiagnostics(diagnostics) {
  const mathDiagnostics = sortDiagnostics(
    (diagnostics || []).filter((diagnostic) => diagnostic.source === 'katex'),
  );
  const platformDiagnostics = sortDiagnostics(
    (diagnostics || []).filter((diagnostic) => diagnostic.source === 'platform'),
  );
  return {
    math: {
      id: 'math',
      status: mathDiagnostics.length > 0 ? 'findings' : 'passed',
      diagnostics: mathDiagnostics,
    },
    platform: {
      id: 'platform',
      status: platformDiagnostics.length > 0 ? 'findings' : 'passed',
      diagnostics: platformDiagnostics,
    },
  };
}

/**
 * @param {{
 *   lintCheck: import('./diagnostics.js').CheckResult,
 *   compileResult?: { diagnostics: any[] },
 *   renderError?: any,
 *   mermaidCheck: import('./diagnostics.js').CheckResult,
 *   uncheckedFeatures?: string[],
 * }} options
 */
export function composeValidation({
  lintCheck,
  compileResult,
  renderError,
  mermaidCheck,
  uncheckedFeatures = [],
}) {
  let mathCheck;
  let platformCheck;
  if (compileResult && !renderError) {
    const checks = renderChecksFromDiagnostics(compileResult.diagnostics);
    mathCheck = checks.math;
    platformCheck = checks.platform;
  } else {
    mathCheck = renderFailureCheck('math', renderError);
    platformCheck = renderFailureCheck('platform', renderError);
  }
  return combineChecks([lintCheck, mathCheck, mermaidCheck, platformCheck], { uncheckedFeatures });
}
