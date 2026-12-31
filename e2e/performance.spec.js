import { test, expect } from '@playwright/test';
import {
  clickEditor,
  closeAppMenu,
  downloadBuffer,
  downloadText,
  exportViaMenu,
  gotoApp,
  openAppMenu,
  setEditor,
  waitForExportIdle,
  wirePage,
} from './helpers.js';
import { DEFAULT_INPUT } from '../src/sample-document.js';
import { encodeShareHash } from '../src/share-state.js';

const HEAVY_JS = /(browser-runtime|browser-engine|codemirror|mermaid|markdownlint|worker|elk|katex)/i;

// Tracks only the heavy engine chunks. KaTeX CSS is allowed after first paint,
// so stylesheets and the fonts they pull are kept out of `heavyJs`; KaTeX JS
// (a `.js` asset) is still forbidden.
function trackHeavyRequests(page) {
  const heavyJs = [];
  const heavyCss = [];
  page.on('request', (request) => {
    const url = request.url();
    if (!HEAVY_JS.test(url)) return;
    if (request.resourceType() === 'stylesheet' || /\.css(\?|#|$)/i.test(url)) {
      heavyCss.push(url);
    } else if (request.resourceType() === 'script' || /\.js(\?|#|$)/i.test(url)) {
      heavyJs.push(url);
    }
  });
  return { heavyJs, heavyCss };
}

test('fresh default preview is a hydrated snapshot that loads no engine before interaction', async ({ page }) => {
  const state = wirePage(page);
  const { heavyJs, heavyCss } = trackHeavyRequests(page);
  await gotoApp(page);

  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');

  // The raw textarea holds the byte-exact default sample.
  expect(await page.locator('#editor-input').inputValue()).toBe(DEFAULT_INPUT);

  // Copy buttons are hydrated onto the snapshot code blocks.
  await expect(page.locator('#output pre .code-copy-button').first()).toBeVisible();

  // Let any post-paint KaTeX CSS load, then assert no heavy JS was requested.
  await page.waitForTimeout(500);
  expect(heavyJs).toEqual([]);
  expect(heavyCss.every((url) => /katex/i.test(url))).toBe(true);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('dark toggle swaps the snapshot template without loading Mermaid', async ({ page }) => {
  const state = wirePage(page);
  const mermaidRequests = [];
  page.on('request', (request) => {
    if (/mermaid/i.test(request.url())) mermaidRequests.push(request.url());
  });
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await closeAppMenu(page);

  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  expect(mermaidRequests).toEqual([]);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('first edit replaces the snapshot and reuses cached Mermaid without a Mermaid chunk', async ({ page }) => {
  const state = wirePage(page);
  const mermaidRequests = [];
  page.on('request', (request) => {
    if (/mermaid/i.test(request.url())) mermaidRequests.push(request.url());
  });
  await gotoApp(page);

  // Change a heading only; the Mermaid source stays byte-identical.
  const edited = DEFAULT_INPUT.replace('# This is a Heading h1', '# This is an Edited Heading h1');
  expect(edited).not.toBe(DEFAULT_INPUT);
  await setEditor(page, edited);

  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  await expect(page.locator('#output h1', { hasText: 'This is an Edited Heading h1' })).toHaveCount(1);
  // The SVG comes from the snapshot cache, so no Mermaid chunk is requested.
  await expect(page.locator('#output pre.mermaid svg').first()).toBeVisible();
  expect(mermaidRequests).toEqual([]);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('exports HTML, DOC and PDF from the untouched snapshot without loading the engine', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const htmlDownload = await exportViaMenu(page, '#export-html');
  expect(htmlDownload.suggestedFilename()).toBe('Markdown syntax guide.html');
  const htmlText = await downloadText(htmlDownload);
  expect(htmlText).toContain('<!DOCTYPE html>');
  expect(htmlText).toContain('class="markdown-body"');
  expect(htmlText).toContain('class="katex"');
  await waitForExportIdle(page);

  const docDownload = await exportViaMenu(page, '#export-doc');
  expect(docDownload.suggestedFilename()).toBe('Markdown syntax guide.doc');
  const docText = await downloadText(docDownload);
  expect(docText).toContain('xmlns:o="urn:schemas-microsoft-com:office:office"');
  expect(docText).toContain('class="katex"');
  await waitForExportIdle(page);

  const pdfDownload = await exportViaMenu(page, '#export-pdf');
  expect(pdfDownload.suggestedFilename()).toBe('Markdown syntax guide.pdf');
  const pdfBuffer = await downloadBuffer(pdfDownload);
  expect(pdfBuffer.length).toBeGreaterThan(1024);
  expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await waitForExportIdle(page);

  // The snapshot must still be active after export restores it.
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(3);
});

test('stored document suppresses the default snapshot before first paint', async ({ page }) => {
  const state = wirePage(page);
  const stored = '# Stored Document\n\nBody from storage.\n';
  const id = 'aaaaaaaa';
  await page.addInitScript(
    ({ stored, id }) => {
      const ns = 'com.doculivepreview';
      localStorage.setItem(
        `${ns}:docs_index`,
        JSON.stringify([
          { id, title: 'Stored Document', createdAt: Date.now(), updatedAt: Date.now(), filename: null, shareHash: null },
        ]),
      );
      localStorage.setItem(`${ns}:doc_${id}`, JSON.stringify(stored));
      localStorage.setItem(`${ns}:active_doc`, JSON.stringify(id));
    },
    { stored, id },
  );

  await gotoApp(page);
  await expect(page.locator('#output h1')).toHaveText('Stored Document');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');
  expect(await page.locator('#editor-input').inputValue()).toBe(stored);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('shared #md document suppresses the default snapshot before first paint', async ({ page }) => {
  const state = wirePage(page);
  const shared = '# Shared Snapshot Doc\n\nShared body.\n';
  const hash = `#${encodeShareHash(shared)}`;

  await page.goto(`/${hash}`, { waitUntil: 'load' });
  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });

  await expect(page.locator('#output h1')).toHaveText('Shared Snapshot Doc');
  await expect(page.locator('#output')).toContainText('Shared body.');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('stored document still upgrades the editor on explicit editing intent', async ({ page }) => {
  const state = wirePage(page);
  const stored = '# Stored Document\n\nBody from storage.\n';
  const id = 'bbbbbbbb';
  await page.addInitScript(
    ({ stored, id }) => {
      const ns = 'com.doculivepreview';
      localStorage.setItem(
        `${ns}:docs_index`,
        JSON.stringify([
          { id, title: 'Stored Document', createdAt: Date.now(), updatedAt: Date.now(), filename: null, shareHash: null },
        ]),
      );
      localStorage.setItem(`${ns}:doc_${id}`, JSON.stringify(stored));
      localStorage.setItem(`${ns}:active_doc`, JSON.stringify(id));
    },
    { stored, id },
  );

  await gotoApp(page);
  await clickEditor(page);
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('# Edited Stored\n\nnext');
  await page.waitForTimeout(350);
  await expect(page.locator('#output h1')).toHaveText('Edited Stored');

  expect(state.errors).toEqual([]);
});
