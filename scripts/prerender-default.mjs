/* global document */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createNodeEngine } from '../src/engine/node.js';
import { MERMAID_CONFIG } from '../src/engine/mermaid-syntax.js';
import { DEFAULT_INPUT } from '../src/sample-document.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_PATH = resolve(ROOT, 'src/generated/default-preview.json');
const MERMAID_BUNDLE_PATH = resolve(ROOT, 'node_modules/mermaid/dist/mermaid.min.js');

/**
 * @param {Record<string, { version?: string }>} packages
 * @param {string} name
 */
function lockVersion(packages, name) {
  const entry = packages[`node_modules/${name}`];
  if (!entry || typeof entry.version !== 'string' || entry.version === '') {
    throw new Error(`Missing resolved version for ${name} in package-lock.json`);
  }
  return entry.version;
}

export function readVersions() {
  const lock = JSON.parse(readFileSync(resolve(ROOT, 'package-lock.json'), 'utf8'));
  const packages = lock.packages ?? {};
  return {
    marked: lockVersion(packages, 'marked'),
    katex: lockVersion(packages, 'katex'),
    mermaid: lockVersion(packages, 'mermaid'),
  };
}

/**
 * @param {{ marked: string, katex: string, mermaid: string }} [versions]
 */
export function computeSnapshotInputs(versions = readVersions()) {
  return {
    marked: versions.marked,
    katex: versions.katex,
    mermaid: versions.mermaid,
    layout: 'dagre',
  };
}

function sourceHash(text) {
  return createHash('sha256').update(text).digest('hex');
}

async function renderBaseHtml() {
  const engine = createNodeEngine();
  try {
    return engine.render(DEFAULT_INPUT).html;
  } finally {
    await engine.close();
  }
}

/**
 * @param {any} browser
 * @param {string} baseHtml
 * @param {'default' | 'dark'} theme
 */
async function renderThemeHtml(browser, baseHtml, theme) {
  const page = await browser.newPage();
  try {
    /** @type {Error[]} */
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error));
    await page.setContent(
      `<!doctype html><html><body><div id="snapshot-root">${baseHtml}</div></body></html>`,
    );
    await page.addScriptTag({ path: MERMAID_BUNDLE_PATH });
    const html = await page.evaluate(async ({ config, activeTheme }) => {
      const mermaid = /** @type {any} */ (globalThis).mermaid;
      if (!mermaid) throw new Error('Mermaid bundle did not expose global mermaid');
      mermaid.initialize({ ...config, theme: activeTheme });
      const root = document.getElementById('snapshot-root');
      if (!root) throw new Error('Missing snapshot root');
      const elements = /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll('.mermaid')));
      for (const [index, element] of elements.entries()) {
        const source = element.dataset.mermaidSource || element.textContent || '';
        const renderId = `default-snapshot-${activeTheme}-${index}`;
        const { svg } = await mermaid.render(renderId, source, element);
        element.innerHTML = svg;
        element.dataset.mermaidPrerendered = 'true';
        element.dataset.mermaidSource = source;
        element.dataset.mermaidRenderedTheme = activeTheme;
      }
      return root.innerHTML;
    }, { config: MERMAID_CONFIG, activeTheme: theme });
    if (pageErrors.length > 0) throw pageErrors[0];
    return html;
  } finally {
    await page.close();
  }
}

export async function buildDefaultPreviewSnapshot() {
  const { chromium } = await import('@playwright/test');
  const baseHtml = await renderBaseHtml();
  const browser = await chromium.launch();
  try {
    const lightHtml = await renderThemeHtml(browser, baseHtml, 'default');
    const darkHtml = await renderThemeHtml(browser, baseHtml, 'dark');
    return {
      version: 1,
      sourceHash: sourceHash(DEFAULT_INPUT),
      inputs: computeSnapshotInputs(),
      lightHtml,
      darkHtml,
    };
  } finally {
    await browser.close();
  }
}

const isCli = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  try {
    const snapshot = await buildDefaultPreviewSnapshot();
    mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
    writeFileSync(OUTPUT_PATH, `${JSON.stringify(snapshot, null, 2)}\n`);
    console.log(`Wrote ${relative(ROOT, OUTPUT_PATH)}`);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
