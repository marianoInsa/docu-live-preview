/**
 * Snapshot Mermaid cache key shared by prerendered DOM capture and runtime reuse.
 * @param {string} theme
 * @param {string} source
 */
export function mermaidSnapshotKey(theme, source) {
  return `${theme}\u0000${source}`;
}

/**
 * Capture SVG markup from prerendered Mermaid blocks in a preview root.
 * @param {Map<string, string>} cache
 * @param {any} root
 * @param {string} theme
 * @returns {Map<string, string>}
 */
export function captureMermaidSnapshots(cache, root, theme) {
  if (!cache || typeof cache.set !== 'function' || !root || typeof root.querySelectorAll !== 'function') {
    return cache;
  }
  for (const node of Array.from(root.querySelectorAll('.mermaid'))) {
    const element = /** @type {any} */ (node);
    const prerendered = element.dataset?.mermaidPrerendered === 'true'
      || element.getAttribute?.('data-mermaid-prerendered') === 'true';
    if (!prerendered) continue;
    const source = element.dataset?.mermaidSource ?? element.getAttribute?.('data-mermaid-source');
    if (typeof source !== 'string' || source.length === 0) continue;
    const renderedTheme = element.dataset?.mermaidRenderedTheme
      || element.getAttribute?.('data-mermaid-rendered-theme')
      || theme;
    if (typeof renderedTheme !== 'string' || renderedTheme.length === 0) continue;
    const svg = element.querySelector?.('svg');
    const markup = svg && typeof svg.outerHTML === 'string' ? svg.outerHTML : element.innerHTML;
    if (typeof markup !== 'string' || !markup.includes('<svg')) continue;
    cache.set(mermaidSnapshotKey(renderedTheme, source), markup);
  }
  return cache;
}

/**
 * @param {Map<string, string> | null | undefined} cache
 * @param {string} source
 * @param {string} theme
 * @returns {string | null}
 */
export function getSnapshotMermaidSvg(cache, source, theme) {
  if (!cache || typeof cache.get !== 'function') return null;
  const svg = cache.get(mermaidSnapshotKey(theme, source));
  return typeof svg === 'string' && svg.length > 0 ? svg : null;
}
