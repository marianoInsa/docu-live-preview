let mathStylesPromise = null;

/**
 * Load the KaTeX stylesheet once, resetting on failure so later calls can retry.
 * @returns {Promise<void>}
 */
export function ensureMathStyles() {
  if (!mathStylesPromise) {
    mathStylesPromise = import('katex/dist/katex.min.css').then(
      () => undefined,
      (error) => {
        mathStylesPromise = null;
        throw error;
      },
    );
  }
  return mathStylesPromise;
}
