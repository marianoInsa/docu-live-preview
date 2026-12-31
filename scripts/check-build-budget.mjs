import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = resolve(ROOT, 'dist');
const INDEX_PATH = resolve(DIST, 'index.html');

export const BUDGETS = {
  indexHtmlBrotli: 45 * 1024,
  entryJsBrotli: 60 * 1024,
};

/** @param {Buffer} buffer */
export function brotliBytes(buffer) {
  return brotliCompressSync(buffer, {
    params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11 },
  }).length;
}

/** @param {string} tag @param {string} name */
export function parseAttr(tag, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? (match[2] ?? match[3] ?? '') : null;
}

/** @param {string} html */
export function findTags(html, tagName) {
  return [...html.matchAll(new RegExp(`<${tagName}\\b[^>]*>`, 'gi'))].map((match) => match[0]);
}

/** @param {string} html */
export function extractInitialAssets(html) {
  const scripts = findTags(html, 'script')
    .filter((tag) => (parseAttr(tag, 'type') || '').toLowerCase() === 'module')
    .map((tag) => parseAttr(tag, 'src'))
    .filter(Boolean);
  const preloads = findTags(html, 'link')
    .filter((tag) => (parseAttr(tag, 'rel') || '').toLowerCase() === 'modulepreload')
    .map((tag) => parseAttr(tag, 'href'))
    .filter(Boolean);
  return { scripts, preloads };
}

/** @param {string} html */
export function findBlockingStylesheets(html) {
  return findTags(html, 'link')
    .filter((tag) => (parseAttr(tag, 'rel') || '').toLowerCase() === 'stylesheet')
    .filter((tag) => (parseAttr(tag, 'media') || '').trim().toLowerCase() !== 'print');
}

/** @param {string} html */
export function missingShellMarkers(html) {
  /** @type {Array<[string, RegExp]>} */
  const required = [
    ['light snapshot template', /<template\b[^>]*\bid=["']default-preview-light["']/i],
    ['dark snapshot template', /<template\b[^>]*\bid=["']default-preview-dark["']/i],
    ['default document data', /<script\b[^>]*\bid=["']default-document-data["'][^>]*>/i],
    ['light inline theme style', /<style\b[^>]*\bid=["']preview-theme-light["']/i],
    ['dark inline theme style', /<style\b[^>]*\bid=["']preview-theme-dark["']/i],
  ];
  return required.filter(([, pattern]) => !pattern.test(html)).map(([label]) => label);
}

/** @param {string} url */
function resolveDistFile(url) {
  if (/^[a-z]+:\/\//i.test(url) || url.startsWith('//')) return null;
  const clean = url.split(/[?#]/, 1)[0].replace(/^\/+/, '');
  return resolve(DIST, clean);
}

function formatBytes(bytes) {
  return `${bytes} B (${(bytes / 1024).toFixed(2)} KB)`;
}

function measureFile(label, filePath) {
  const buffer = readFileSync(filePath);
  const raw = buffer.length;
  const brotli = brotliBytes(buffer);
  return { label, filePath, raw, brotli };
}

export function checkBuildBudget({ log = console.log } = {}) {
  const failures = [];
  let html;
  try {
    html = readFileSync(INDEX_PATH, 'utf8');
  } catch (error) {
    console.error(`Cannot read ${INDEX_PATH}. Run "npm run build" first.`);
    throw error;
  }

  const rows = [];
  const indexBuffer = Buffer.from(html, 'utf8');
  const indexRaw = indexBuffer.length;
  const indexBrotli = brotliBytes(indexBuffer);
  rows.push({ label: 'index.html', raw: indexRaw, brotli: indexBrotli });
  if (indexBrotli > BUDGETS.indexHtmlBrotli) {
    failures.push(
      `index.html Brotli ${formatBytes(indexBrotli)} exceeds budget ${formatBytes(BUDGETS.indexHtmlBrotli)}`,
    );
  }

  const { scripts, preloads } = extractInitialAssets(html);
  if (scripts.length === 0) {
    failures.push('No entry module script (<script type="module" src>) found in dist/index.html');
  }
  const initialUrls = [...new Set([...scripts, ...preloads])];
  for (const url of initialUrls) {
    const filePath = resolveDistFile(url);
    if (!filePath) {
      failures.push(`Initial asset is not a local dist file: ${url}`);
      continue;
    }
    try {
      rows.push(measureFile(url, filePath));
    } catch {
      failures.push(`Missing initial asset referenced by dist/index.html: ${url}`);
    }
  }
  const initialJsBrotli = rows
    .filter((row) => row.label !== 'index.html')
    .reduce((sum, row) => sum + row.brotli, 0);
  if (initialJsBrotli > BUDGETS.entryJsBrotli) {
    failures.push(
      `Initial JS Brotli ${formatBytes(initialJsBrotli)} exceeds budget ${formatBytes(BUDGETS.entryJsBrotli)}`,
    );
  }

  const blocking = findBlockingStylesheets(html);
  for (const tag of blocking) {
    failures.push(`Render-blocking stylesheet without media="print": ${tag}`);
  }

  const missing = missingShellMarkers(html);
  for (const label of missing) {
    failures.push(`dist/index.html missing required shell marker: ${label}`);
  }

  log('Build budget report (Brotli quality 11):');
  log('  Asset                         Raw bytes     Brotli bytes');
  for (const row of rows) {
    log(
      `  ${row.label.padEnd(28)} ${String(row.raw).padStart(10)}    ${String(row.brotli).padStart(10)}`,
    );
  }
  log(`  Initial JS Brotli total: ${formatBytes(initialJsBrotli)} (budget ${formatBytes(BUDGETS.entryJsBrotli)})`);
  log(`  index.html Brotli: ${formatBytes(indexBrotli)} (budget ${formatBytes(BUDGETS.indexHtmlBrotli)})`);

  if (failures.length > 0) {
    console.error('Build budget check FAILED:');
    for (const failure of failures) console.error(`  - ${failure}`);
    return false;
  }
  log('Build budget check passed.');
  return true;
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  try {
    if (!checkBuildBudget()) process.exitCode = 1;
  } catch {
    process.exitCode = 1;
  }
}
