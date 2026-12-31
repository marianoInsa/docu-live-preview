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
  setEditorViaClipboard,
  waitForExportIdle,
  wirePage,
} from './helpers.js';
import { DEFAULT_INPUT } from '../src/sample-document.js';
import { encodeShareHash } from '../src/share-state.js';

const HEAVY_CHUNK = /(?:mermaid|elk|markdownlint|codemirror|browser-runtime|browser-engine|worker)-/i;
const KATEX_CSS = /\/katex[^/]*\.css(?:\?|#|$)/i;
const KATEX_JS = /\/katex[^/]*\.js(?:\?|#|$)/i;
const KATEX_FONT = /\/KaTeX_[^/]*\.(?:woff2?|ttf)(?:\?|#|$)/i;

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

function trackRequests(page) {
  const requests = [];
  page.on('request', (request) => {
    requests.push({ url: request.url(), resourceType: request.resourceType() });
  });
  return requests;
}

async function readPaintInfo(page) {
  return page.evaluate(() => {
    const paints = performance.getEntriesByType('paint').map((entry) => ({
      name: entry.name,
      startTime: entry.startTime,
    }));
    const resources = /** @type {any[]} */ (performance.getEntriesByType('resource')).map((entry) => ({
      name: entry.name,
      startTime: entry.startTime,
      initiatorType: entry.initiatorType,
    }));
    return { paints, resources };
  });
}

async function blockEntryScript(page) {
  const pattern = '**/assets/index-*.js';
  await page.route(pattern, (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: '',
  }));
  return {
    async release() {
      await page.unroute(pattern);
    },
  };
}

test('fresh default preview loads no engine, workers, or KaTeX JS before interaction', async ({ page }) => {
  const state = wirePage(page);
  const requests = trackRequests(page);
  await gotoApp(page);

  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output')).toBeVisible();

  // The raw textarea holds the byte-exact default sample.
  expect(await page.locator('#editor-input').inputValue()).toBe(DEFAULT_INPUT);

  // Copy buttons are hydrated onto the snapshot code blocks.
  await expect(page.locator('#output pre .code-copy-button').first()).toBeVisible();

  // Collect through the full "preview visible + 1 s" window.
  await page.waitForTimeout(1000);
  const { paints, resources } = await readPaintInfo(page);
  const firstPaint = paints.find((entry) => entry.name === 'first-paint')
    || paints.find((entry) => entry.name === 'first-contentful-paint');
  expect(firstPaint, 'expected a first paint entry').toBeTruthy();
  const firstPaintTime = firstPaint.startTime;

  const heavyRequests = requests.filter((request) => HEAVY_CHUNK.test(request.url));
  expect(heavyRequests).toEqual([]);
  expect(requests.filter((request) => KATEX_JS.test(request.url))).toEqual([]);

  const katexRequests = requests.filter((request) => /katex/i.test(request.url));
  for (const request of katexRequests) {
    if (KATEX_FONT.test(request.url)) continue;
    expect(request.url, 'only KaTeX CSS may load on the default page').toMatch(KATEX_CSS);
  }
  const katexResources = resources.filter((entry) => /katex/i.test(entry.name));
  for (const entry of katexResources) {
    if (KATEX_FONT.test(entry.name)) continue;
    expect(entry.name).toMatch(KATEX_CSS);
    expect(entry.startTime, 'KaTeX CSS must load after first paint').toBeGreaterThanOrEqual(firstPaintTime);
  }

  expect(page.workers()).toHaveLength(0);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('first paint exists, is fast on the local server, and starts only the app entry', async ({ page }) => {
  const state = wirePage(page);
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const win = /** @type {any} */ (window);
      win.__initialScripts = Array.from(document.querySelectorAll('script[src]'))
        .map((script) => script.getAttribute('src'));
      win.__initialPreloads = Array.from(document.querySelectorAll('link[rel="modulepreload"]'))
        .map((link) => link.getAttribute('href'));
    });
  });

  const requests = trackRequests(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(200);

  const metrics = await page.evaluate(() => {
    const win = /** @type {any} */ (window);
    const nav = /** @type {any} */ (performance.getEntriesByType('navigation')[0]);
    return {
      paints: performance.getEntriesByType('paint').map((entry) => ({
        name: entry.name,
        startTime: entry.startTime,
      })),
      domContentLoaded: nav ? nav.domContentLoadedEventEnd : null,
      resources: performance.getEntriesByType('resource').map((entry) => ({
        name: entry.name,
        startTime: entry.startTime,
      })),
      initialScripts: win.__initialScripts || [],
      initialPreloads: win.__initialPreloads || [],
    };
  });

  const fcp = metrics.paints.find((entry) => entry.name === 'first-contentful-paint');
  expect(fcp, 'FCP paint entry must exist').toBeTruthy();
  expect(fcp.startTime, 'FCP on local server').toBeLessThanOrEqual(1000);
  expect(metrics.domContentLoaded).toBeGreaterThan(0);

  const externalInitialScripts = metrics.initialScripts.filter(Boolean);
  expect(externalInitialScripts).toHaveLength(1);
  expect(externalInitialScripts[0]).toMatch(/^\/assets\/index-[^/]+\.js$/);
  for (const preload of metrics.initialPreloads.filter(Boolean)) {
    expect(preload).not.toMatch(HEAVY_CHUNK);
  }

  const heavyResources = metrics.resources.filter((entry) => HEAVY_CHUNK.test(entry.name));
  for (const resource of heavyResources) {
    expect(resource.startTime).toBeGreaterThanOrEqual(metrics.domContentLoaded);
  }
  expect(requests.filter((request) => HEAVY_CHUNK.test(request.url))).toEqual([]);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('editor upgrade under an 800 ms chunk delay keeps all typed text in order', async ({ page }) => {
  test.setTimeout(60000);
  const state = wirePage(page);
  await page.route('**/assets/*codemirror*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });

  await gotoApp(page);
  await page.locator('#editor-input').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  const typed = '# Delayed Upgrade\n\nsequenced typing 12345';
  await page.keyboard.type(typed, { delay: 10 });

  await page.locator('.cm-editor').waitFor({ state: 'visible', timeout: 30000 });
  const cmValue = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.cm-editor .cm-line'))
      .map((line) => line.textContent)
      .join('\n'),
  );
  expect(cmValue).toBe(typed);
  await expect(page.locator('#output').getByRole('heading', { name: 'Delayed Upgrade', level: 1 })).toBeVisible();
  await expect(page.locator('#output')).toContainText('sequenced typing 12345');
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('Mermaid uses dagre by default and only requests ELK when frontmatter asks for it', async ({ page }) => {
  test.setTimeout(90000);
  const state = wirePage(page);
  const elkRequests = [];
  page.on('request', (request) => {
    if (/\/elk-/i.test(request.url())) elkRequests.push(request.url());
  });

  await gotoApp(page);
  expect(elkRequests).toEqual([]);

  const dagreDoc = [
    '# Dagre Flow',
    '',
    '```mermaid',
    'graph TD',
    '  Start[Start] --> Finish[Finish]',
    '```',
    '',
  ].join('\n');
  await setEditor(page, dagreDoc);
  await expect(page.locator('#output pre.mermaid svg').first()).toBeVisible({ timeout: 30000 });
  await page.waitForTimeout(300);
  expect(elkRequests).toEqual([]);

  const elkDoc = [
    '# ELK Flow',
    '',
    '```mermaid',
    '---',
    'config:',
    '  layout: elk',
    '---',
    'flowchart TD',
    '  Start --> Finish',
    '```',
    '',
  ].join('\n');
  const elkRequest = page.waitForRequest(/\/elk-/i, { timeout: 30000 });
  await setEditor(page, elkDoc);
  await elkRequest;
  await expect(page.locator('#output pre.mermaid svg').first()).toBeVisible({ timeout: 30000 });
  expect(elkRequests.length).toBeGreaterThan(0);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('idle page stays within heap, live DOM node, and worker budgets', async ({ page, context }) => {
  test.setTimeout(90000);
  const state = wirePage(page);
  await gotoApp(page);
  await page.waitForTimeout(5000);

  const client = await context.newCDPSession(page);
  await client.send('Performance.enable');
  await client.send('HeapProfiler.enable');
  await client.send('HeapProfiler.collectGarbage');
  await client.send('HeapProfiler.collectGarbage');
  const metrics = Object.fromEntries(
    (await client.send('Performance.getMetrics')).metrics.map((metric) => [metric.name, metric.value]),
  );

  const blankPage = await context.newPage();
  await blankPage.goto('about:blank');
  const blankClient = await context.newCDPSession(blankPage);
  await blankClient.send('Performance.enable');
  await blankClient.send('HeapProfiler.enable');
  await blankClient.send('HeapProfiler.collectGarbage');
  await blankClient.send('HeapProfiler.collectGarbage');
  const blankMetrics = Object.fromEntries(
    (await blankClient.send('Performance.getMetrics')).metrics.map((metric) => [metric.name, metric.value]),
  );
  await blankPage.close();

  const heapUsed = metrics.JSHeapUsedSize;
  const heapDelta = heapUsed - blankMetrics.JSHeapUsedSize;
  expect(heapUsed, 'idle JS heap').toBeLessThanOrEqual(8 * 1024 * 1024);
  expect(heapDelta, 'idle JS heap delta vs about:blank').toBeLessThanOrEqual(6 * 1024 * 1024);

  const liveDomElements = await page.evaluate(() => document.getElementsByTagName('*').length);
  expect(liveDomElements, 'live DOM elements').toBeLessThanOrEqual(900);
  expect(page.workers()).toHaveLength(0);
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

test('returning to the default snapshot clears the stale long-preview class', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const large = `# Large\n\n${'Long paragraph text.\n\n'.repeat(1200)}`;
  await setEditorViaClipboard(page, large);
  await expect(page.locator('#output')).toHaveClass(/long-preview/, { timeout: 30000 });

  await setEditorViaClipboard(page, DEFAULT_INPUT);
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output')).not.toHaveClass(/long-preview/);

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

  const entry = await blockEntryScript(page);
  await page.goto('/', { waitUntil: 'load' });
  // Static boot runs before the app entry: the stored document keeps the snapshot off pre-JS.
  expect(await page.locator('#output').getAttribute('data-snapshot')).toBeNull();
  expect(await page.locator('#output').innerHTML()).toBe('');
  await entry.release();
  await page.reload({ waitUntil: 'load' });

  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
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

  const entry = await blockEntryScript(page);
  await page.goto(`/${hash}`, { waitUntil: 'load' });
  expect(await page.locator('#output').getAttribute('data-snapshot')).toBeNull();
  expect(await page.locator('#output').innerHTML()).toBe('');
  await entry.release();
  await page.reload({ waitUntil: 'load' });

  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#output h1')).toHaveText('Shared Snapshot Doc');
  await expect(page.locator('#output')).toContainText('Shared body.');
  await expect(page.locator('#output')).not.toHaveAttribute('data-snapshot', 'default');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('default dark theme reload paints the dark snapshot before the app entry loads', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await closeAppMenu(page);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  const entry = await blockEntryScript(page);
  await page.reload({ waitUntil: 'load' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('#preview-theme-light')).toHaveAttribute('media', 'not all');
  await expect(page.locator('#preview-theme-dark')).toHaveAttribute('media', 'all');
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output svg[id^="default-snapshot-dark-"]').first()).toBeVisible();
  await expect(page.locator('#output')).not.toHaveAttribute('data-theme', 'light');
  await entry.release();
  await page.reload({ waitUntil: 'load' });

  await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#output')).toHaveAttribute('data-snapshot', 'default');
  await expect(page.locator('#output svg[id^="default-snapshot-dark-"]').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.locator('#editor-input').inputValue()).toBe(DEFAULT_INPUT);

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
