/**
 * Toggle the inline preview theme stylesheets without waiting for network loads.
 * @param {boolean} useDark
 * @param {Document} [doc]
 */
export function setPreviewTheme(useDark, doc = document) {
  const light = doc.querySelector?.('#preview-theme-light');
  const dark = doc.querySelector?.('#preview-theme-dark');
  if (light) light.setAttribute('media', useDark ? 'not all' : 'all');
  if (dark) dark.setAttribute('media', useDark ? 'all' : 'not all');
}

/**
 * Apply the app theme to the root attribute and the inline preview styles.
 * @param {boolean} useDark
 * @param {Document} [doc]
 */
export function applyTheme(useDark, doc = document) {
  const root = doc.documentElement;
  if (root) root.setAttribute('data-theme', useDark ? 'dark' : 'light');
  setPreviewTheme(useDark, doc);
}

/**
 * @param {Document} [doc]
 * @returns {boolean}
 */
export function isPreviewDark(doc = document) {
  const dark = doc.querySelector?.('#preview-theme-dark');
  if (dark) return dark.getAttribute('media') === 'all';
  return doc.documentElement?.getAttribute('data-theme') === 'dark';
}
