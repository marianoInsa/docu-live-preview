import { test, expect } from '@playwright/test';
import LZString from 'lz-string';
import { createLargeDocument } from '../scripts/large-doc-fixture.mjs';
import {
  closeAppMenu,
  enableProblems,
  gotoApp,
  grantClipboard,
  openAppMenu,
  setEditor,
  setEditorViaClipboard,
  wirePage,
} from './helpers.js';

const readEditorScroll = (page) => page.evaluate(() => {
  const editor = document.querySelector('.monaco-editor');
  if (!editor) return null;
  const scrollers = Array.from(editor.querySelectorAll('.monaco-scrollable-element')).map((el) => ({
    top: Math.round(el.scrollTop),
    left: Math.round(el.scrollLeft),
  }));
  const lines = /** @type {HTMLElement | null} */ (editor.querySelector('.lines-content'));
  const slider = /** @type {HTMLElement | null} */ (editor.querySelector('.scrollbar.vertical .slider'));
  const sliderRect = slider ? slider.getBoundingClientRect() : null;
  return {
    scrollers,
    maxScrollerTop: scrollers.reduce((max, item) => Math.max(max, item.top), 0),
    linesTransform: lines ? lines.style.transform : '',
    sliderTop: slider ? slider.style.top : '',
    sliderTransform: slider ? slider.style.transform : '',
    sliderRectTop: sliderRect ? Math.round(sliderRect.top * 10) / 10 : null,
    sliderRectLeft: sliderRect ? Math.round(sliderRect.left * 10) / 10 : null,
  };
});

const scrollSignature = (state) => JSON.stringify({
  scrollers: state.scrollers.map((item) => item.top),
  lines: state.linesTransform,
  sliderTop: state.sliderTop,
  sliderTransform: state.sliderTransform,
  sliderRect: [state.sliderRectTop, state.sliderRectLeft],
});

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

test('stale large-document preview and validation cannot overwrite a newer edit', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const large = createLargeDocument(125000);
  await page.evaluate((value) => navigator.clipboard.writeText(value), large.markdown);
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');
  // Let the compile worker start on the large document, then supersede it.
  await page.waitForTimeout(120);

  const newest = '# Newest\n\nInvalid math $\\frac{$ stays here.\n';
  await page.evaluate((value) => navigator.clipboard.writeText(value), newest);
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');

  await expect(page.locator('#output h1')).toHaveText('Newest', { timeout: 15000 });
  await expect(page.locator('#validation-status')).toHaveText('1 problem', { timeout: 15000 });
  await expect(page.locator('#output')).not.toContainText(large.sentinel);

  await page.waitForTimeout(2000);
  await expect(page.locator('#output h1')).toHaveText('Newest');
  await expect(page.locator('#output')).not.toContainText(large.sentinel);
  await expect(page.locator('#validation-status')).toHaveText('1 problem');
  await expect(page.locator('#validation-status')).not.toHaveClass(/validation-status-incomplete/);

  const squiggles = await page.evaluate(
    () => document.querySelectorAll('.monaco-editor [class*="squiggly"]').length
  );
  expect(squiggles).toBeGreaterThan(0);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('falls back to synchronous rendering and validation when Worker construction fails', async ({ page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    /** @type {any} */ (window).Worker = class {
      constructor() {
        throw new Error('Worker blocked by test');
      }
    };
  });
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const doc = createLargeDocument(25000);
  await page.evaluate((value) => navigator.clipboard.writeText(value), doc.markdown);
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');

  await expect(page.locator('#output')).toContainText(doc.sentinel, { timeout: 30000 });
  await expect(page.locator('#output h1')).toHaveText('Large document 25000');
  await expect(page.locator('#validation-status')).toHaveText('1 problem', { timeout: 30000 });
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('crossing 2,000-character threshold preserves unchanged DOM nodes', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);

  const baseDoc = [
    '# Threshold Probe',
    '',
    '```js',
    'const answer = 42;',
    'console.log(answer);',
    '```',
    '',
    '```mermaid',
    'graph TD',
    '  A[Start] --> B[End]',
    '```',
    '',
    'Intro paragraph.',
    '',
  ].join('\n');

  await setEditorViaClipboard(page, baseDoc);
  await page.locator('#output .code-copy-button').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#output .mermaid svg').first().waitFor({ state: 'visible', timeout: 30000 });

  await page.evaluate(() => {
    /** @type {any} */ (window).__probe = {
      pre: document.querySelector('#output pre'),
      button: document.querySelector('#output .code-copy-button'),
      mermaidSvg: document.querySelector('#output .mermaid svg'),
    };
  });

  const extraDoc = createLargeDocument(2600, { inlineMath: false });
  await setEditorViaClipboard(page, `${baseDoc}\n${extraDoc.markdown}`);
  await expect(page.locator('#output')).toContainText(extraDoc.sentinel, { timeout: 30000 });

  const preservedAfterGrow = await page.evaluate(() => {
    const probe = /** @type {any} */ (window).__probe;
    return {
      pre: document.querySelector('#output pre') === probe.pre,
      button: document.querySelector('#output .code-copy-button') === probe.button,
      mermaidSvg: document.querySelector('#output .mermaid svg') === probe.mermaidSvg,
    };
  });
  expect(preservedAfterGrow).toEqual({ pre: true, button: true, mermaidSvg: true });

  await setEditor(page, baseDoc);
  await expect(page.locator('#output')).not.toContainText(extraDoc.sentinel, { timeout: 15000 });

  const preservedAfterShrink = await page.evaluate(() => {
    const probe = /** @type {any} */ (window).__probe;
    return {
      pre: document.querySelector('#output pre') === probe.pre,
      button: document.querySelector('#output .code-copy-button') === probe.button,
      mermaidSvg: document.querySelector('#output .mermaid svg') === probe.mermaidSvg,
    };
  });
  expect(preservedAfterShrink).toEqual({ pre: true, button: true, mermaidSvg: true });
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('long document (>20,000 chars) scroll-sync stays bidirectional and stable with content-visibility', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const doc = createLargeDocument(25000);
  await setEditorViaClipboard(page, doc.markdown);
  await expect(page.locator('#output')).toContainText(doc.sentinel, { timeout: 30000 });
  await expect(page.locator('#output')).toHaveClass(/long-preview/);

  const contentVisibility = await page.evaluate(() => {
    const child = document.querySelector('#output > *');
    return child ? getComputedStyle(child).contentVisibility : null;
  });
  expect(contentVisibility).toBe('auto');

  await expect.poll(() => page.evaluate(() => {
    const preview = document.querySelector('#preview');
    return preview ? preview.scrollHeight - preview.clientHeight : 0;
  })).toBeGreaterThan(500);

  const editorStart = await readEditorScroll(page);
  expect(editorStart).not.toBeNull();
  const startSig = scrollSignature(editorStart);

  await openAppMenu(page);
  await page.locator('#sync-scroll-checkbox').check();
  await expect(page.locator('#sync-scroll-checkbox')).toBeChecked();
  await closeAppMenu(page);

  const previewMax = await page.evaluate(() => {
    const preview = document.querySelector('#preview');
    return preview.scrollHeight - preview.clientHeight;
  });
  const midTarget = Math.floor(previewMax * 0.5);
  const tolerance = Math.max(10, previewMax * 0.03);

  await page.evaluate((top) => {
    const preview = document.querySelector('#preview');
    preview.scrollTop = top;
    preview.dispatchEvent(new Event('scroll'));
  }, midTarget);

  await expect.poll(async () => {
    const previewTop = await page.evaluate(() => document.querySelector('#preview').scrollTop);
    const editorState = await readEditorScroll(page);
    return Math.abs(previewTop - midTarget) <= tolerance && scrollSignature(editorState) !== startSig;
  }, { timeout: 15000 }).toBe(true);

  const previewAfterMid = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  const midSig = scrollSignature(await readEditorScroll(page));

  await page.locator('.monaco-editor').hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(0, 700);

  await expect.poll(async () => {
    const previewTop = await page.evaluate(() => document.querySelector('#preview').scrollTop);
    const editorState = await readEditorScroll(page);
    return previewTop > previewAfterMid + 20 && scrollSignature(editorState) !== midSig;
  }, { timeout: 15000 }).toBe(true);

  // Wait for Monaco wheel scroll and the app's scroll guard (~80ms) to release.
  await page.waitForTimeout(400);
  const previewAfterWheel = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+End');

  await expect.poll(async () => {
    const previewTop = await page.evaluate(() => document.querySelector('#preview').scrollTop);
    return previewTop > previewAfterWheel + 50;
  }, { timeout: 15000 }).toBe(true);

  const settledTop1 = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  await page.waitForTimeout(250);
  const settledTop2 = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  expect(Math.abs(settledTop2 - settledTop1)).toBeLessThanOrEqual(2);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('long document (>20,000 chars) internal anchor navigation lands accurately and export mode disables content-visibility', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);

  const makeTallCodeBlock = (index) => [
    `### Block ${index}`,
    '',
    '```js',
    `// Tall block ${index} ensures real rendered height exceeds 48px`,
    `export function computeBlock${index}(input) {`,
    `  const step1 = input + ${index};`,
    `  const step2 = step1 * 2;`,
    `  const step3 = step2 - ${index};`,
    `  const step4 = step3 / 2;`,
    `  const step5 = Math.max(0, step4);`,
    `  return { index: ${index}, value: step5 };`,
    '}',
    '```',
    '',
  ].join('\n');

  const parts = [
    '# Anchor Navigation Long Doc',
    '',
    '[Jump to target](#deep-target)',
    '',
  ];
  for (let i = 0; i < 65; i += 1) {
    parts.push(makeTallCodeBlock(i));
  }
  parts.push('## Deep Target', '', 'Target section reached.', '');
  for (let i = 65; i < 85; i += 1) {
    parts.push(makeTallCodeBlock(i));
  }
  const markdown = parts.join('\n');
  expect(markdown.length).toBeGreaterThan(20000);

  await setEditorViaClipboard(page, markdown);
  await expect(page.locator('#output')).toContainText('Target section reached.', { timeout: 30000 });
  await expect(page.locator('#output')).toHaveClass(/long-preview/);

  await page.locator('#output a[href="#deep-target"]').click();

  await expect.poll(async () => {
    const first = await page.evaluate(() => document.querySelector('#preview')?.scrollTop ?? 0);
    await new Promise((resolveWait) => setTimeout(resolveWait, 150));
    const second = await page.evaluate(() => document.querySelector('#preview')?.scrollTop ?? 0);
    return first > 100 && Math.abs(second - first) <= 1;
  }, { timeout: 15000 }).toBe(true);

  const offsets = await page.evaluate(() => {
    const preview = document.querySelector('#preview');
    const target = document.querySelector('#deep-target');
    if (!preview || !target) return null;
    const previewRect = preview.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    return {
      previewTop: previewRect.top,
      targetTop: targetRect.top,
      delta: targetRect.top - previewRect.top - 8,
    };
  });
  expect(offsets).not.toBeNull();
  expect(Math.abs(offsets.delta)).toBeLessThanOrEqual(20);

  const exportContentVisibility = await page.evaluate(() => {
    const output = document.querySelector('#output');
    if (!output) return null;
    output.classList.add('exporting');
    const child = output.querySelector(':scope > *');
    return child ? getComputedStyle(child).contentVisibility : null;
  });
  expect(exportContentVisibility).toBe('visible');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('simultaneous compile and lint worker failure falls back cleanly once', async ({ page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => {
    localStorage.setItem('com.doculivepreview:problems_settings', 'true');
    const win = /** @type {any} */ (window);
    win.__workerCalls = 0;
    win.Worker = class {
      constructor() {
        win.__workerCalls += 1;
        throw new Error('Worker blocked by test');
      }
    };
  });

  const state = wirePage(page);
  const doc = createLargeDocument(5000);
  const encoded = LZString.compressToEncodedURIComponent(doc.markdown);
  await page.goto(`/#md=${encoded}`, { waitUntil: 'load' });
  await page.locator('.monaco-editor').waitFor({ state: 'visible', timeout: 30000 });

  await expect(page.locator('#output')).toContainText(doc.sentinel, { timeout: 30000 });
  await expect(page.locator('#validation-status')).toHaveText('1 problem', { timeout: 30000 });

  const workerCalls = await page.evaluate(() => /** @type {any} */ (window).__workerCalls);
  expect(workerCalls).toBeGreaterThanOrEqual(1);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});
