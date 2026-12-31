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

async function pauseFontsReady(page) {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    let resolveReady;
    const ready = new Promise((resolve) => {
      resolveReady = () => resolve({});
    });
    w.__resolveFontsReady = resolveReady;
    w.__fontsReadyRequested = false;
    Object.defineProperty(document.fonts, 'ready', {
      configurable: true,
      get() {
        w.__fontsReadyRequested = true;
        return ready;
      },
    });
  });
}

async function resolveFontsReady(page) {
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.__resolveFontsReady();
  });
}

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

test('snapshot activation failure falls back to runtime rendering', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await setEditor(page, '# Edited Before Fallback\n\nBody.');
  await expect(page.locator('#output h1')).toHaveText('Edited Before Fallback');
  await page.evaluate(() => {
    document.querySelector('#default-preview-light')?.remove();
  });

  await setEditor(page, DEFAULT_INPUT);
  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('theme toggle falls back to runtime when the snapshot template is missing', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await page.evaluate(() => {
    document.querySelector('#default-preview-dark')?.remove();
  });

  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await closeAppMenu(page);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  await expect(page.locator('#output pre.mermaid').first()).toHaveAttribute(
    'data-mermaid-rendered-theme',
    'dark',
  );

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('pending heading from a shared link is consumed by the snapshot path', async ({ page }) => {
  const state = wirePage(page);
  await page.goto('/#tables', { waitUntil: 'load' });
  await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await page.waitForFunction(() => {
    const preview = document.querySelector('#preview');
    return preview instanceof HTMLElement && preview.scrollTop > 0;
  });

  await page.evaluate(() => {
    const preview = document.querySelector('#preview');
    if (preview) preview.scrollTop = 0;
  });
  const filler = Array.from({ length: 120 }, (_, index) => `Filler paragraph ${index}.`).join('\n\n');
  await setEditor(page, `# Edited Top\n\n${filler}\n\n## Tables\n\nEnd.`);
  await expect(page.locator('#output h1')).toHaveText('Edited Top');
  await page.waitForTimeout(100);

  const scrollTop = await page.evaluate(() => document.querySelector('#preview')?.scrollTop ?? 0);
  expect(scrollTop).toBeLessThan(50);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('edit during export is not overwritten by snapshot restoration', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await pauseFontsReady(page);

  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#export-html').click();
  await expect(page.locator('#export-button')).toBeDisabled();
  await page.waitForFunction(() => /** @type {any} */ (window).__fontsReadyRequested === true);

  const edited = '# Edited During Export\n\nStill mine.\n';
  await page.evaluate((value) => {
    const textarea = document.querySelector('#editor-input');
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('missing textarea');
    textarea.value = value;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }, edited);
  await expect(page.locator('#output h1')).toHaveCount(1);
  await expect(page.locator('#output h1')).toHaveText('Edited During Export');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');

  await resolveFontsReady(page);
  await downloadPromise;
  await waitForExportIdle(page);

  await expect(page.locator('#output h1')).toHaveCount(1);
  await expect(page.locator('#output h1')).toHaveText('Edited During Export');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('dark-mode edit during export keeps the edited preview and restores the dark theme', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await closeAppMenu(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await pauseFontsReady(page);

  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#export-html').click();
  await expect(page.locator('#export-button')).toBeDisabled();
  await page.waitForFunction(() => /** @type {any} */ (window).__fontsReadyRequested === true);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  const edited = '# Edited During Dark Export\n\nStill mine.\n';
  await page.evaluate((value) => {
    const textarea = document.querySelector('#editor-input');
    if (!(textarea instanceof HTMLTextAreaElement)) throw new Error('missing textarea');
    textarea.value = value;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }, edited);
  await expect(page.locator('#output h1')).toHaveCount(1);
  await expect(page.locator('#output h1')).toHaveText('Edited During Dark Export');

  await resolveFontsReady(page);
  await downloadPromise;
  await waitForExportIdle(page);

  await expect(page.locator('#output h1')).toHaveCount(1);
  await expect(page.locator('#output h1')).toHaveText('Edited During Dark Export');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#theme-checkbox')).toBeChecked();
  expect(
    await page.evaluate(() => document.querySelector('#preview-theme-dark')?.getAttribute('media')),
  ).toBe('all');
  expect(
    await page.evaluate(() => document.querySelector('#preview-theme-light')?.getAttribute('media')),
  ).toBe('not all');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('theme toggle during export is not overwritten by snapshot restoration', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await page.evaluate(() => {
    const template = document.querySelector('#default-preview-dark');
    if (!(template instanceof HTMLTemplateElement)) throw new Error('missing dark template');
    const marker = document.createElement('p');
    marker.id = 'dark-template-marker';
    marker.textContent = 'dark snapshot marker';
    template.content.appendChild(marker);
  });
  await pauseFontsReady(page);

  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
  await page.locator('#export-html').click();
  await expect(page.locator('#export-button')).toBeDisabled();
  await page.waitForFunction(() => /** @type {any} */ (window).__fontsReadyRequested === true);

  await page.evaluate(() => {
    const checkbox = document.querySelector('#theme-checkbox');
    if (!(checkbox instanceof HTMLInputElement)) throw new Error('missing theme checkbox');
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#output #dark-template-marker')).toHaveCount(1);

  await resolveFontsReady(page);
  await downloadPromise;
  await waitForExportIdle(page);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output #dark-template-marker')).toHaveCount(1);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('failed export setup restores the dark theme', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await setEditor(page, '# Runtime Document\n\nNo diagrams.');
  await expect(page.locator('#output h1')).toHaveText('Runtime Document');
  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await closeAppMenu(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  await page.evaluate(() => {
    const output = document.querySelector('#output');
    if (!output) throw new Error('missing output');
    const el = /** @type {any} */ (output);
    const original = el.querySelectorAll.bind(el);
    el.querySelectorAll = (selector) => {
      if (selector === '.mermaid') throw new Error('forced mermaid failure');
      return original(selector);
    };
  });

  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  await page.locator('#export-html').click();
  await waitForExportIdle(page);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(
    await page.evaluate(() => document.querySelector('#preview-theme-dark')?.getAttribute('media')),
  ).toBe('all');
  expect(state.dialogs).toContain('Unable to export HTML. Please try again.');
  expect(state.errors).toEqual([]);
});

test('failed export task restores the dark snapshot and theme', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await page.evaluate(() => {
    const template = document.querySelector('#default-preview-dark');
    if (!(template instanceof HTMLTemplateElement)) throw new Error('missing dark template');
    const marker = document.createElement('p');
    marker.id = 'dark-template-marker';
    marker.textContent = 'dark snapshot marker';
    template.content.appendChild(marker);
  });
  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await closeAppMenu(page);
  await expect(page.locator('#output #dark-template-marker')).toHaveCount(1);

  await page.evaluate(() => {
    URL.createObjectURL = () => {
      throw new Error('forced download failure');
    };
  });

  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  await page.locator('#export-html').click();
  await waitForExportIdle(page);

  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output #dark-template-marker')).toHaveCount(1);
  expect(state.dialogs).toContain('Unable to export HTML. Please try again.');
  expect(state.errors).toEqual([]);
});
