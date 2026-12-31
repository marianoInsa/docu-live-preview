const PDF_PAGE = {
  width: 794,
  height: 1123,
  padding: 32,
  contentWidth: 730,
  // 1123 - 64 = 1059; keep a little safety room for margins/rounding.
  maxHeight: 1040,
};

const TABLE_STYLE_PROPS = new Set([
  'border-collapse',
  'border-spacing',
  'background-color',
  'color',
  'font-weight',
  'font-family',
  'font-size',
  'line-height',
  'text-align',
  'vertical-align',
  'width',
  'height',
  'box-sizing',
]);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripLinePrefix(line) {
  let text = line.trim();
  text = text.replace(/^(?:>\s*)+/, '');
  text = text.replace(/^#{1,6}\s*/, '');
  text = text.replace(/^(?:[-*+]|\d+[.)])\s+/, '');
  text = text.replace(/^#{1,6}\s*/, '');
  return text.trim();
}

export function getDocumentTitle(markdown, fallback = 'document') {
  const lines = String(markdown ?? '').split(/\r?\n/);
  for (const line of lines) {
    const match = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (match) {
      const title = match[1].trim().slice(0, 80).trim();
      if (title) return title;
    }
  }
  for (const line of lines) {
    if (!line.trim()) continue;
    const title = stripLinePrefix(line).slice(0, 80).trim();
    if (title) return title;
  }
  return fallback;
}

export function sanitizeFilename(name, fallback = 'document') {
  const cleaned = String(name ?? '')
    .replace(/[\\/:*?"<>|\n\r\t]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isAbsoluteUrl(value) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value);
}

function resolveUrl(value, base) {
  if (!value || isAbsoluteUrl(value)) return value;
  try {
    return new URL(value, base).href;
  } catch {
    return value;
  }
}

function rewriteCssUrls(css, base) {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (full, quote, url) => {
    if (!url || isAbsoluteUrl(url)) return full;
    return `url(${quote}${resolveUrl(url, base)}${quote})`;
  });
}

function isActiveStyleMedia(media) {
  const value = String(media || '').trim().toLowerCase();
  return value === '' || value === 'all';
}

function isExportableLinkMedia(media) {
  const value = String(media || '').trim().toLowerCase();
  return value !== 'print' && value !== 'not all';
}

function isEditorStyleNode(node) {
  return Boolean(node && typeof node.hasAttribute === 'function' && node.hasAttribute('data-editor-style'));
}

export function collectDocumentStyles(doc = document) {
  const base = doc.baseURI || doc.location?.href;
  const chunks = [];
  const seen = new Set();
  const pushChunk = (text, sheetBase) => {
    const css = typeof text === 'string' ? text.trim() : '';
    if (!css) return;
    const rewritten = rewriteCssUrls(css, sheetBase);
    if (seen.has(rewritten)) return;
    seen.add(rewritten);
    chunks.push(rewritten);
  };

  const styleTags = doc.querySelectorAll
    ? Array.from(doc.querySelectorAll('style[data-export-style]'))
    : [];
  for (const tag of styleTags) {
    const node = /** @type {any} */ (tag);
    const media = typeof node.getAttribute === 'function' ? node.getAttribute('media') : node.media;
    if (!isActiveStyleMedia(media)) continue;
    pushChunk(node.textContent || '', base);
  }

  const sheets = Array.from(doc.styleSheets || []);
  for (const sheet of sheets) {
    const owner = /** @type {any} */ (sheet.ownerNode);
    if (owner && owner.tagName && owner.tagName.toLowerCase() === 'style') continue;
    if (isEditorStyleNode(owner)) continue;
    const media = owner && typeof owner.getAttribute === 'function'
      ? owner.getAttribute('media')
      : sheet.media?.mediaText;
    if (!isExportableLinkMedia(media)) continue;
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      const sheetBase = sheet.href || base;
      for (const rule of Array.from(rules)) {
        if (rule && typeof rule.cssText === 'string') {
          pushChunk(rule.cssText, sheetBase);
        }
      }
    } catch {
      // Cross-origin or inaccessible stylesheet: skip safely.
    }
  }
  return chunks.join('\n');
}

export function buildStandaloneHtml({ bodyHtml, title, styles = '' }) {
  const safeTitle = escapeHtml(title || 'document');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${safeTitle}</title>
<style>
${styles}
body { margin: 0; padding: 0; background: #ffffff; }
.markdown-body { box-sizing: border-box; max-width: 980px; margin: 0 auto; }
</style>
</head>
<body>
<article class="markdown-body">
${bodyHtml || ''}
</article>
</body>
</html>`;
}

export function exportHtml({ bodyHtml, title, styles = '' }) {
  const html = buildStandaloneHtml({ bodyHtml, title, styles });
  const filename = `${sanitizeFilename(title)}.html`;
  downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), filename);
  return filename;
}

export function buildDocHtml({ bodyHtml, title, styles = '' }) {
  const safeTitle = escapeHtml(title || 'document');
  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
${styles}
body { font-family: Calibri, Arial, sans-serif; color: #24292f; background: #ffffff; }
.markdown-body { font-family: Calibri, Arial, sans-serif; }
h1, h2, h3, h4, h5, h6 { font-family: Calibri, Arial, sans-serif; font-weight: bold; margin: 1em 0 0.5em; }
table { border-collapse: collapse; }
th, td { border: 1px solid #cccccc; padding: 6px 10px; }
th { background-color: #f3f4f6; }
</style>
</head>
<body>
<article class="markdown-body">
${bodyHtml || ''}
</article>
</body>
</html>`;
}

export function exportDoc({ bodyHtml, title, styles = undefined }) {
  const resolvedStyles =
    styles !== undefined
      ? styles
      : typeof document !== 'undefined'
        ? collectDocumentStyles(document)
        : '';
  const html = buildDocHtml({ bodyHtml, title, styles: resolvedStyles });
  const filename = `${sanitizeFilename(title)}.doc`;
  downloadBlob(new Blob([html], { type: 'application/msword' }), filename);
  return filename;
}

function shouldSkipUrl(value) {
  return /^(?:data:|#|mailto:)/i.test(value || '');
}

export function inlineTableStyles(sourceEl) {
  const clone = sourceEl.cloneNode(true);
  const elements = Array.from(
    sourceEl.querySelectorAll('table, thead, tbody, tfoot, tr, th, td')
  );
  const clonedElements = Array.from(
    clone.querySelectorAll('table, thead, tbody, tfoot, tr, th, td')
  );
  const view = sourceEl.ownerDocument?.defaultView || globalThis;
  const getComputedStyle = view.getComputedStyle.bind(view);

  for (let i = 0; i < elements.length && i < clonedElements.length; i += 1) {
    const computed = getComputedStyle(elements[i]);
    const target = clonedElements[i];
    for (let j = 0; j < computed.length; j += 1) {
      const prop = computed[j];
      if (!prop) continue;
      if (!TABLE_STYLE_PROPS.has(prop) && !prop.startsWith('border')) continue;
      const value = computed.getPropertyValue(prop);
      if (value) target.style.setProperty(prop, value);
    }
    const extra = [
      'border',
      'border-top',
      'border-right',
      'border-bottom',
      'border-left',
      'border-width',
      'border-style',
      'border-color',
      'padding',
      'padding-top',
      'padding-right',
      'padding-bottom',
      'padding-left',
    ];
    for (const prop of extra) {
      const value = computed.getPropertyValue(prop);
      if (value) target.style.setProperty(prop, value);
    }
  }

  const base = sourceEl.ownerDocument?.baseURI || globalThis.document?.baseURI;
  for (const img of clone.querySelectorAll('img[src]')) {
    const src = img.getAttribute('src');
    if (!shouldSkipUrl(src)) img.setAttribute('src', resolveUrl(src, base));
  }
  for (const link of clone.querySelectorAll('a[href]')) {
    const href = link.getAttribute('href');
    if (!shouldSkipUrl(href)) link.setAttribute('href', resolveUrl(href, base));
  }
  return clone.innerHTML;
}

export function computePageStarts(blocks, maxHeight) {
  if (!(maxHeight > 0)) throw new Error('maxHeight must be positive');
  const sorted = (blocks || [])
    .map((b) => ({ top: Number(b.top) || 0, bottom: Number(b.bottom) || 0 }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  if (sorted.length === 0) return [0];

  const lastBottom = sorted.reduce((max, b) => Math.max(max, b.bottom), 0);
  const starts = [0];
  let pageStart = 0;
  let guard = 0;

  while (pageStart < lastBottom - 1e-6) {
    if (guard > 100000) break;
    guard += 1;
    const limit = pageStart + maxHeight;
    let nextStart = null;
    for (const block of sorted) {
      if (block.bottom <= limit + 1e-6) continue;
      // Block crosses the page bottom. If it starts on this page, it spans pages.
      nextStart = block.top > pageStart + 1e-6 ? block.top : limit;
      break;
    }
    if (nextStart === null) break;
    if (nextStart <= pageStart + 1e-6) nextStart = pageStart + maxHeight;
    if (nextStart >= lastBottom - 1e-6) break;
    if (nextStart > starts[starts.length - 1] + 1e-6) starts.push(nextStart);
    pageStart = nextStart;
  }
  return starts;
}

function defaultMeasure(el) {
  const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { height: 0 };
  const view = el.ownerDocument?.defaultView || globalThis;
  let style = null;
  try {
    style = view?.getComputedStyle ? view.getComputedStyle(el) : null;
  } catch {
    // keep null when computed style is unavailable
  }
  const marginTop = parseFloat(style?.marginTop) || 0;
  const marginBottom = parseFloat(style?.marginBottom) || 0;
  return (Number(rect.height) || 0) + marginTop + marginBottom;
}

export function chunkByHeight(items, maxHeight, measure = defaultMeasure) {
  if (!(maxHeight > 0)) throw new Error('maxHeight must be positive');
  const chunks = [];
  let current = [];
  let used = 0;
  for (const item of items || []) {
    const height = Math.max(0, Number(measure(item)) || 0);
    if (current.length > 0 && used + height > maxHeight) {
      chunks.push(current);
      current = [];
      used = 0;
    }
    current.push(item);
    used += height;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function tagNameOf(node) {
  return node && node.tagName ? node.tagName.toLowerCase() : '';
}

function getTableRows(table) {
  const children = Array.from(table.children || []);
  const tbodies = children.filter((child) => tagNameOf(child) === 'tbody');
  if (tbodies.length > 0) {
    return tbodies.flatMap((body) =>
      Array.from(body.children || []).filter((child) => tagNameOf(child) === 'tr')
    );
  }
  return children.filter((child) => tagNameOf(child) === 'tr');
}

const UNSPLITTABLE_TAGS = new Set([
  'svg',
  'canvas',
  'img',
  'video',
  'iframe',
  'picture',
  'object',
  'embed',
  'input',
  'textarea',
  'select',
  'button',
]);

function canSplitElement(el) {
  const tag = tagNameOf(el);
  if (UNSPLITTABLE_TAGS.has(tag)) return false;
  if (tag === 'ul' || tag === 'ol') {
    return Array.from(el.children || []).filter((c) => tagNameOf(c) === 'li').length > 1;
  }
  if (tag === 'table') return getTableRows(el).length > 1;
  if (tag === 'pre') return (el.textContent || '').includes('\n');
  return Array.from(el.children || []).some((child) => !UNSPLITTABLE_TAGS.has(tagNameOf(child)));
}

function splitList(list, maxHeight, measure) {
  const tag = tagNameOf(list);
  const items = Array.from(list.children || []).filter((child) => tagNameOf(child) === 'li');
  if (items.length === 0) return null;
  const chunks = chunkByHeight(items, maxHeight, measure);
  const parsedStart = parseInt(list.getAttribute('start') || '1', 10);
  const baseStart = Number.isFinite(parsedStart) ? parsedStart : 1;
  const hasStartAttr = list.hasAttribute('start');
  let offset = 0;
  return chunks.map((chunk) => {
    const clone = list.cloneNode(false);
    if (tag === 'ol' && (hasStartAttr || offset > 0)) {
      clone.setAttribute('start', String(baseStart + offset));
    }
    let height = 0;
    for (const item of chunk) {
      height += Math.max(0, Number(measure(item)) || 0);
      clone.appendChild(item.cloneNode(true));
      offset += 1;
    }
    return { node: clone, height };
  });
}

function splitTable(table, maxHeight, measure) {
  const doc = table.ownerDocument;
  const children = Array.from(table.children || []);
  const headerNodes = children.filter((child) => {
    const tag = tagNameOf(child);
    return tag === 'caption' || tag === 'colgroup' || tag === 'thead';
  });
  const footerNodes = children.filter((child) => tagNameOf(child) === 'tfoot');
  const rows = getTableRows(table);
  if (rows.length === 0) return null;

  const headerHeight = headerNodes.reduce(
    (sum, node) => sum + Math.max(0, Number(measure(node)) || 0),
    0
  );
  const footerHeight = footerNodes.reduce(
    (sum, node) => sum + Math.max(0, Number(measure(node)) || 0),
    0
  );
  const available = Math.max(1, maxHeight - headerHeight - footerHeight);
  const rowChunks = chunkByHeight(rows, available, measure);
  return rowChunks.map((chunk) => {
    const clone = table.cloneNode(false);
    for (const node of headerNodes) clone.appendChild(node.cloneNode(true));
    const tbody = doc.createElement('tbody');
    let height = headerHeight + footerHeight;
    for (const row of chunk) {
      height += Math.max(0, Number(measure(row)) || 0);
      tbody.appendChild(row.cloneNode(true));
    }
    clone.appendChild(tbody);
    for (const node of footerNodes) clone.appendChild(node.cloneNode(true));
    return { node: clone, height };
  });
}

function getLineHeight(el) {
  let lineHeight = 0;
  let fontSize = 0;
  try {
    const view = el.ownerDocument?.defaultView || globalThis;
    const style = view?.getComputedStyle ? view.getComputedStyle(el) : null;
    const lh = parseFloat(style?.lineHeight);
    if (Number.isFinite(lh) && lh > 0) lineHeight = lh;
    const fs = parseFloat(style?.fontSize);
    if (Number.isFinite(fs) && fs > 0) fontSize = fs;
  } catch {
    // Fall back to inline styles / defaults below.
  }
  if (!lineHeight) {
    const inlineLh = parseFloat(el.style?.lineHeight);
    if (Number.isFinite(inlineLh) && inlineLh > 0) lineHeight = inlineLh;
  }
  if (!lineHeight) {
    const inlineFs = parseFloat(el.style?.fontSize);
    const base = Number.isFinite(inlineFs) && inlineFs > 0 ? inlineFs : fontSize || 16;
    lineHeight = base * 1.5;
  }
  return lineHeight;
}

function splitPre(pre, maxHeight, measure) {
  const lines = (pre.textContent || '').split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const lineHeight = getLineHeight(pre);
  const perPage = Math.max(1, Math.floor(maxHeight / lineHeight));
  const codeChild = Array.from(pre.children || []).find((child) => tagNameOf(child) === 'code');
  const chunks = [];
  for (let i = 0; i < lines.length; i += perPage) {
    const slice = lines.slice(i, i + perPage);
    const clone = pre.cloneNode(false);
    if (codeChild) {
      const codeClone = codeChild.cloneNode(false);
      codeClone.textContent = slice.join('\n');
      clone.appendChild(codeClone);
    } else {
      clone.textContent = slice.join('\n');
    }
    chunks.push({ node: clone, height: slice.length * lineHeight });
  }
  if (chunks.length === 0) {
    return [{ node: pre.cloneNode(true), height: Math.max(0, Number(measure(pre)) || 0) }];
  }
  return chunks;
}

function splitTallElement(el, maxHeight, measure, doc) {
  const tag = tagNameOf(el);
  let chunks;
  if (tag === 'ul' || tag === 'ol') chunks = splitList(el, maxHeight, measure);
  else if (tag === 'table') chunks = splitTable(el, maxHeight, measure);
  else if (tag === 'pre') chunks = splitPre(el, maxHeight, measure);
  else {
    const children = Array.from(el.childNodes || []).filter(
      (node) => node.nodeType === 1 || (node.nodeType === 3 && node.textContent.trim())
    );
    if (!children.some((node) => node.nodeType === 1)) {
      chunks = [{ node: el.cloneNode(true), height: Math.max(0, Number(measure(el)) || 0) }];
    } else {
      const childrenHeight = children.reduce(
        (sum, node) =>
          sum + (node.nodeType === 1 ? Math.max(0, Number(measure(node)) || 0) : 0),
        0
      );
      const outerHeight = Math.max(0, Number(measure(el)) || 0);
      const overhead = Math.max(0, outerHeight - childrenHeight);
      const innerMax = maxHeight - overhead;
      if (innerMax < 1) {
        chunks = [{ node: el.cloneNode(true), height: outerHeight }];
      } else {
        const pages = layoutNodes(children, innerMax, measure, doc);
        chunks = pages.length
          ? pages.map((page) => {
              const wrapper = el.cloneNode(false);
              for (const child of page.nodes) wrapper.appendChild(child);
              return { node: wrapper, height: page.height + overhead };
            })
          : [{ node: el.cloneNode(true), height: outerHeight }];
      }
    }
  }
  if (!chunks || chunks.length === 0) {
    return [{ node: el.cloneNode(true), height: Math.max(0, Number(measure(el)) || 0) }];
  }
  return chunks;
}

function layoutNodes(nodes, maxHeight, measure, doc) {
  const pages = [];
  let current = null;
  let used = 0;
  const startPage = () => {
    current = { nodes: [], height: 0 };
    pages.push(current);
    used = 0;
  };
  const flush = () => {
    current = null;
    used = 0;
  };
  const addToPage = (node, height) => {
    if (!current) startPage();
    current.nodes.push(node);
    current.height += height;
    used += height;
  };

  for (const node of nodes) {
    if (!node) continue;
    if (node.nodeType === 3) {
      if (!node.textContent.trim()) continue;
      addToPage(node.cloneNode(true), 0);
      continue;
    }
    if (node.nodeType !== 1) continue;
    const height = Math.max(0, Number(measure(node)) || 0);
    if (height > maxHeight && canSplitElement(node)) {
      const chunks = splitTallElement(node, maxHeight, measure, doc);
      for (const chunk of chunks) {
        const chunkHeight = Math.max(0, Number(chunk.height) || 0);
        if (chunkHeight > maxHeight) {
          if (current && current.nodes.length > 0) flush();
          addToPage(chunk.node, chunkHeight);
          flush();
          continue;
        }
        if (current && current.nodes.length > 0 && used + chunkHeight > maxHeight) flush();
        addToPage(chunk.node, chunkHeight);
        if (chunkHeight >= maxHeight) flush();
      }
      continue;
    }
    if (height > maxHeight) {
      if (current && current.nodes.length > 0) flush();
      addToPage(node.cloneNode(true), height);
      flush();
    } else {
      if (current && current.nodes.length > 0 && used + height > maxHeight) flush();
      addToPage(node.cloneNode(true), height);
    }
  }
  return pages.filter((page) => page.nodes.length > 0);
}

export function paginateContent(container, maxHeight, measure = defaultMeasure) {
  if (!(maxHeight > 0)) throw new Error('maxHeight must be positive');
  const doc = container.ownerDocument;
  const temporary = [];
  const nodes = [];
  for (const child of Array.from(container.childNodes)) {
    if (child.nodeType === 3) {
      if (!child.textContent.trim()) continue;
      const wrap = doc.createElement('div');
      wrap.textContent = child.textContent;
      container.appendChild(wrap);
      temporary.push(wrap);
      nodes.push(wrap);
    } else if (child.nodeType === 1) {
      nodes.push(child);
    }
  }
  try {
    const pages = layoutNodes(nodes, maxHeight, measure, doc);
    return pages.map((page) => {
      const fragment = doc.createDocumentFragment();
      for (const node of page.nodes) fragment.appendChild(node);
      return fragment;
    });
  } finally {
    for (const node of temporary) node.remove();
  }
}

async function waitForFonts(doc) {
  try {
    if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;
  } catch {
    // Font loading is best-effort.
  }
}

function waitForImage(img, timeoutMs = 5000) {
  return /** @type {Promise<void>} */ (new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      img.removeEventListener('load', onLoad);
      img.removeEventListener('error', onError);
      resolve();
    };
    const onLoad = () => {
      if (typeof img.decode === 'function') {
        img.decode().catch(() => {}).finally(finish);
      } else {
        finish();
      }
    };
    const onError = () => finish();
    const timer = setTimeout(finish, timeoutMs);
    if (img.complete && img.naturalWidth > 0) {
      if (typeof img.decode === 'function') img.decode().catch(() => {}).finally(finish);
      else finish();
      return;
    }
    img.addEventListener('load', onLoad);
    img.addEventListener('error', onError);
  }));
}

async function waitForImages(root, _doc) {
  const images = Array.from(root.querySelectorAll('img'));
  await Promise.all(images.map((img) => waitForImage(img, 5000)));
}

function applyLightTheme(el, doc) {
  const s = el.style;
  s.position = 'fixed';
  s.left = '-10000px';
  s.top = '0';
  s.width = `${PDF_PAGE.width}px`;
  s.padding = `${PDF_PAGE.padding}px`;
  s.boxSizing = 'border-box';
  s.background = '#ffffff';
  s.backgroundColor = '#ffffff';
  s.color = '#24292f';
  s.fontFamily = doc.defaultView?.getComputedStyle?.(doc.body)?.fontFamily || 'Arial, sans-serif';
  s.zIndex = '-1';
  s.pointerEvents = 'none';
}

export async function exportPdf({ sourceEl, title, onProgress }) {
  const hasText = sourceEl && sourceEl.textContent && sourceEl.textContent.trim();
  const hasMedia =
    sourceEl && sourceEl.querySelector && sourceEl.querySelector('img,svg,canvas,video,iframe,picture,hr,table');
  if (!sourceEl || (!sourceEl.innerHTML.trim() && !hasText) || (!hasText && !hasMedia)) {
    throw new Error('Nothing to export');
  }

  const doc = sourceEl.ownerDocument || document;
  const win = doc.defaultView || window;
  const [{ jsPDF }, html2canvasModule] = await Promise.all([
    import('jspdf'),
    import('html2canvas'),
  ]);
  const html2canvas = /** @type {(el: HTMLElement, options?: object) => Promise<HTMLCanvasElement>} */ (
    html2canvasModule.default || html2canvasModule
  );

  const measureEl = doc.createElement('div');
  measureEl.className = 'markdown-body';
  applyLightTheme(measureEl, doc);
  measureEl.style.height = 'auto';
  measureEl.style.overflow = 'visible';
  const contentEl = doc.createElement('div');
  contentEl.className = 'pdf-content';
  contentEl.style.width = `${PDF_PAGE.contentWidth}px`;
  contentEl.innerHTML = sourceEl.innerHTML;
  measureEl.appendChild(contentEl);
  doc.body.appendChild(measureEl);

  const pageEls = [];
  try {
    await waitForFonts(doc);
    await waitForImages(measureEl, doc);

    const hasContent = Array.from(contentEl.childNodes).some((node) => {
      if (node.nodeType === 3) return Boolean(node.textContent.trim());
      if (node.nodeType !== 1) return false;
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : { height: 0 };
      return (Number(rect.height) || 0) > 0;
    });
    if (!hasContent) throw new Error('Nothing to export');

    const pages = paginateContent(contentEl, PDF_PAGE.maxHeight);
    const total = pages.length;
    if (!total) throw new Error('Nothing to export');
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });

    measureEl.style.display = 'none';

    for (let i = 0; i < total; i += 1) {
      const pageEl = doc.createElement('div');
      pageEl.className = 'markdown-body';
      applyLightTheme(pageEl, doc);
      pageEl.style.height = `${PDF_PAGE.height}px`;
      pageEl.style.padding = `${PDF_PAGE.padding}px`;
      pageEl.style.overflow = 'hidden';
      pageEl.appendChild(pages[i]);
      doc.body.appendChild(pageEl);
      pageEls.push(pageEl);

      await waitForImages(pageEl, doc);
      const canvas = await html2canvas(pageEl, {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff',
        logging: false,
        width: PDF_PAGE.width,
        height: PDF_PAGE.height,
      });
      const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
      if (i > 0) pdf.addPage();
      pdf.addImage(dataUrl, 'JPEG', 0, 0, 210, 297);
      pageEl.remove();
      onProgress?.(i + 1, total);
      // Yield so progress UI can paint between pages.
      await new Promise((resolve) => win.setTimeout(resolve, 0));
    }

    pdf.setProperties({ title: title || 'document' });
    const filename = `${sanitizeFilename(title)}.pdf`;
    pdf.save(filename);
    return { pages: total };
  } finally {
    measureEl.remove();
    for (const el of pageEls) el.remove();
  }
}
