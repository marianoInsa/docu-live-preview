const PDF_PAGE = {
  width: 794,
  height: 1123,
  padding: 32,
  contentWidth: 730,
  maxHeight: 1059,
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

export function collectDocumentStyles(doc = document) {
  const base = doc.baseURI || doc.location?.href;
  const chunks = [];
  const sheets = Array.from(doc.styleSheets || []);
  for (const sheet of sheets) {
    try {
      const rules = sheet.cssRules;
      if (!rules) continue;
      const sheetBase = sheet.href || base;
      for (const rule of Array.from(rules)) {
        if (rule && typeof rule.cssText === 'string') {
          chunks.push(rewriteCssUrls(rule.cssText, sheetBase));
        }
      }
    } catch {
      // Cross-origin or inaccessible stylesheet: skip safely.
    }
  }
  const styleTags = doc.querySelectorAll ? Array.from(doc.querySelectorAll('style')) : [];
  for (const tag of styleTags) {
    const css = tag.textContent || '';
    if (css.trim()) chunks.push(rewriteCssUrls(css, base));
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

export function buildDocHtml({ bodyHtml, title }) {
  const safeTitle = escapeHtml(title || 'document');
  return `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40">
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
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

export function exportDoc({ bodyHtml, title }) {
  const html = buildDocHtml({ bodyHtml, title });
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

async function waitForFonts(doc) {
  try {
    if (doc.fonts && doc.fonts.ready) await doc.fonts.ready;
  } catch {
    // Font loading is best-effort.
  }
}

function waitForImage(img, timeoutMs = 5000) {
  return new Promise((resolve) => {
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
  });
}

async function waitForImages(root, doc) {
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
  const html2canvas = html2canvasModule.default || html2canvasModule;

  const measureEl = doc.createElement('div');
  measureEl.className = 'markdown-body';
  applyLightTheme(measureEl, doc);
  measureEl.style.height = 'auto';
  measureEl.style.overflow = 'visible';
  measureEl.innerHTML = sourceEl.innerHTML;
  doc.body.appendChild(measureEl);

  const pageEls = [];
  try {
    await waitForFonts(doc);
    await waitForImages(measureEl, doc);

    const measureRect = measureEl.getBoundingClientRect();
    const contentTop = measureRect.top + PDF_PAGE.padding;
    const children = Array.from(measureEl.children);
    let blocks = children
      .map((child) => {
        const rect = child.getBoundingClientRect();
        return { top: rect.top - contentTop, bottom: rect.bottom - contentTop };
      })
      .filter((b) => b.bottom > b.top)
      .sort((a, b) => a.top - b.top);

    let contentHeight = blocks.reduce((max, b) => Math.max(max, b.bottom), 0);
    if (blocks.length === 0) {
      contentHeight = Math.max(0, measureEl.scrollHeight - PDF_PAGE.padding * 2);
      if (contentHeight > 0) blocks = [{ top: 0, bottom: contentHeight }];
    }
    if (!(contentHeight > 0)) throw new Error('Nothing to export');

    const pageStarts = computePageStarts(blocks, PDF_PAGE.maxHeight);
    const total = pageStarts.length;
    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });

    const contentNodes = Array.from(measureEl.childNodes);
    measureEl.style.display = 'none';

    for (let i = 0; i < total; i += 1) {
      const pageStart = pageStarts[i];
      const pageEl = doc.createElement('div');
      pageEl.className = 'markdown-body';
      applyLightTheme(pageEl, doc);
      pageEl.style.height = `${PDF_PAGE.height}px`;
      pageEl.style.padding = `${PDF_PAGE.padding}px`;
      pageEl.style.overflow = 'hidden';

      const inner = doc.createElement('div');
      inner.style.position = 'absolute';
      inner.style.left = `${PDF_PAGE.padding}px`;
      inner.style.top = `${PDF_PAGE.padding - pageStart}px`;
      inner.style.width = `${PDF_PAGE.contentWidth}px`;
      for (const node of contentNodes) inner.appendChild(node);
      pageEl.appendChild(inner);
      doc.body.appendChild(pageEl);
      pageEls.push(pageEl);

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
