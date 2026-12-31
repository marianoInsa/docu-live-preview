export const SNAPSHOT_TEMPLATE_IDS = {
  light: 'default-preview-light',
  dark: 'default-preview-dark',
};

/**
 * Resolve the snapshot `<template>` for a theme.
 * @param {'light' | 'dark' | string} theme
 * @param {Document} [doc]
 * @returns {HTMLTemplateElement | null}
 */
export function getDefaultSnapshotTemplate(theme, doc = document) {
  if (!doc || typeof doc.getElementById !== 'function') return null;
  const id = theme === 'dark' ? SNAPSHOT_TEMPLATE_IDS.dark : SNAPSHOT_TEMPLATE_IDS.light;
  const template = /** @type {HTMLElement | null} */ (doc.getElementById(id));
  if (!template || template.tagName !== 'TEMPLATE') return null;
  return /** @type {HTMLTemplateElement} */ (template);
}

/**
 * Replace the preview output with the cloned snapshot template for a theme.
 * @param {any} output
 * @param {'light' | 'dark' | string} theme
 * @param {Document} [doc]
 * @returns {boolean} false when the template is missing or empty
 */
export function activateDefaultSnapshot(output, theme, doc = document) {
  if (!output || typeof output.replaceChildren !== 'function') return false;
  const template = getDefaultSnapshotTemplate(theme, doc);
  if (!template || template.content.childNodes.length === 0) return false;
  output.replaceChildren(template.content.cloneNode(true));
  output.dataset.snapshot = 'default';
  return true;
}

/**
 * Ensure the output shows the snapshot template for `theme`, reusing an
 * already active matching snapshot without touching the DOM.
 * @param {any} output
 * @param {'light' | 'dark' | string} theme
 * @param {'light' | 'dark' | null} [activeTheme]
 * @param {Document} [doc]
 * @returns {boolean} false when activation is needed but the template is missing or empty
 */
export function ensureDefaultSnapshot(output, theme, activeTheme = null, doc = document) {
  if (!output) return false;
  if (isDefaultSnapshotActive(output) && activeTheme === theme) return true;
  return activateDefaultSnapshot(output, theme, doc);
}

/**
 * Remove the snapshot marker without touching the output children.
 * @param {any} output
 * @returns {void}
 */
export function clearDefaultSnapshot(output) {
  if (output && typeof output.removeAttribute === 'function') {
    output.removeAttribute('data-snapshot');
  }
}

/**
 * @param {any} output
 * @returns {boolean}
 */
export function isDefaultSnapshotActive(output) {
  return Boolean(output && output.dataset && output.dataset.snapshot === 'default');
}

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
