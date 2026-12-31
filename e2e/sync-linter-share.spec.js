import { test, expect } from '@playwright/test';
import {
  BASE_URL,
  closeAppMenu,
  enableProblems,
  grantClipboard,
  gotoApp,
  openAppMenu,
  setEditor,
  wirePage,
} from './helpers.js';

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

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

test('sync scroll is bidirectional and settles without runaway loop', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const lines = ['# Sync Scroll Long Doc', ''];
  for (let i = 1; i <= 30; i += 1) {
    lines.push(
      `## Section ${i}`,
      '',
      `Paragraph ${i}: lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.`,
      ''
    );
  }
  await setEditor(page, lines.join('\n'));

  await expect.poll(() =>
    page.evaluate(() => {
      const preview = document.querySelector('#preview');
      return preview.scrollHeight - preview.clientHeight;
    })
  ).toBeGreaterThan(500);

  const editorStart = await readEditorScroll(page);
  expect(editorStart).not.toBeNull();
  expect(editorStart.maxScrollerTop).toBe(0);
  expect(editorStart.sliderRectTop).not.toBeNull();
  const startSig = scrollSignature(editorStart);

  const dims = await page.evaluate(() => {
    const preview = document.querySelector('#preview');
    return { previewMax: preview.scrollHeight - preview.clientHeight };
  });

  await openAppMenu(page);
  await page.locator('#sync-scroll-checkbox').check();
  await expect(page.locator('#sync-scroll-checkbox')).toBeChecked();
  await closeAppMenu(page);

  const midTarget = Math.floor(dims.previewMax * 0.5);
  const tolerance = Math.max(5, dims.previewMax * 0.02);
  await page.evaluate((top) => {
    const preview = document.querySelector('#preview');
    preview.scrollTop = top;
    preview.dispatchEvent(new Event('scroll'));
  }, midTarget);

  await expect.poll(async () => {
    const previewTop = await page.evaluate(() => document.querySelector('#preview').scrollTop);
    const editorState = await readEditorScroll(page);
    return Math.abs(previewTop - midTarget) < tolerance && scrollSignature(editorState) !== startSig;
  }).toBe(true);

  const previewAfterMid = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  const editorAfterMid = await readEditorScroll(page);
  const midSig = scrollSignature(editorAfterMid);

  await page.locator('.monaco-editor').hover({ position: { x: 200, y: 200 } });
  await page.mouse.wheel(0, 700);

  await expect.poll(async () => {
    const previewTop = await page.evaluate(() => document.querySelector('#preview').scrollTop);
    const editorState = await readEditorScroll(page);
    return previewTop > previewAfterMid + 20 && scrollSignature(editorState) !== midSig;
  }).toBe(true);

  // App ignores scroll sync while the wheel scroll guard (~80ms) is active; let it release.
  await page.waitForTimeout(400);
  const previewAfterWheel = await page.evaluate(() => document.querySelector('#preview').scrollTop);
  const editorAfterWheel = scrollSignature(await readEditorScroll(page));
  expect(previewAfterWheel).toBeGreaterThan(previewAfterMid + 20);
  expect(editorAfterWheel).not.toBe(midSig);

  await page.locator('.monaco-editor').click({ position: { x: 140, y: 120 } });
  await page.keyboard.press('Control+End');

  await expect.poll(async () => {
    const info = await page.evaluate(() => {
      const preview = document.querySelector('#preview');
      const max = preview.scrollHeight - preview.clientHeight;
      return { top: preview.scrollTop, max, ratio: max > 0 ? preview.scrollTop / max : 0 };
    });
    return info.ratio > 0.85 && info.top > previewAfterWheel;
  }).toBe(true);

  // Let smooth scrolling settle, then verify both panes stay stable.
  await page.waitForTimeout(700);
  const stablePreviewA = await page.evaluate(() => Math.round(document.querySelector('#preview').scrollTop));
  const stableEditorA = scrollSignature(await readEditorScroll(page));
  await page.waitForTimeout(800);
  const stablePreviewB = await page.evaluate(() => Math.round(document.querySelector('#preview').scrollTop));
  const stableEditorB = scrollSignature(await readEditorScroll(page));

  expect(Math.abs(stablePreviewA - stablePreviewB)).toBeLessThanOrEqual(2);
  expect(stableEditorA).toBe(stableEditorB);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(0);
});

test('linter markers are visible in the editor', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const lintMd = '# Lint Sample   \n\n\n\nText with trailing spaces   \n\n\nSecond paragraph.\n';
  await setEditor(page, lintMd);

  const countSquiggly = () =>
    page.evaluate(() => document.querySelectorAll('.monaco-editor [class*="squiggly"]').length);

  let hasSquiggly = false;
  try {
    await expect.poll(countSquiggly, { timeout: 7000 }).toBeGreaterThan(0);
    hasSquiggly = true;
  } catch {
    // Fall back to the hover tooltip assertion below.
  }

  let hoverMatch = false;
  if (!hasSquiggly) {
    const line = page.locator('.monaco-editor .view-lines .view-line').first();
    const box = await line.boundingBox().catch(() => null);
    if (box) {
      await page.mouse.move(
        box.x + Math.min(Math.max(box.width - 20, 40), 120),
        box.y + box.height / 2
      );
      await expect.poll(() => page.evaluate(() => {
        const hover = /** @type {HTMLElement | null} */ (document.querySelector('.monaco-hover'));
        if (!hover) return '';
        const style = getComputedStyle(hover);
        return style.display === 'none' || style.visibility === 'hidden' ? '' : hover.innerText;
      }), { timeout: 5000 }).toMatch(/MD\d{3}|markdownlint|Trailing spaces|Multiple consecutive blank lines/i).catch(() => {});
      const hoverText = await page.evaluate(() => {
        const hover = /** @type {HTMLElement | null} */ (document.querySelector('.monaco-hover'));
        if (!hover) return '';
        const style = getComputedStyle(hover);
        return style.display === 'none' || style.visibility === 'hidden' ? '' : hover.innerText;
      });
      hoverMatch = /MD\d{3}|markdownlint|Trailing spaces|Multiple consecutive blank lines/i.test(hoverText);
    }
  }

  expect(hasSquiggly || hoverMatch, 'expected linter squiggly decorations or marker tooltip').toBe(true);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('Ctrl+S creates a share hash, loads in a fresh context and updates on edit', async ({ page, browser }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const shareDoc = '# Shared Doc\n\nThis content is shared.\n\n- [x] shared item\n';
  await setEditor(page, shareDoc);

  const downloadsBefore = state.downloads;
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+S');
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#md=.{10,}/);
  const hash1 = await page.evaluate(() => location.hash);
  expect(state.downloads).toBe(downloadsBefore);

  await page.reload({ waitUntil: 'load' });
  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#output h1')).toHaveText('Shared Doc');
  await expect(page.locator('#output')).toContainText('This content is shared.');
  await expect(page.locator('#output input.task-list-item-checkbox')).toHaveCount(1);
  expect(await page.evaluate(() => location.hash)).toBe(hash1);

  const freshContext = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  try {
    const freshPage = await freshContext.newPage();
    const freshState = wirePage(freshPage, 'fresh: ');
    await freshPage.goto(`${BASE_URL}/${hash1}`, { waitUntil: 'load' });
    await freshPage.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
    await expect(freshPage.locator('#output h1')).toHaveText('Shared Doc');
    await expect(freshPage.locator('#output')).toContainText('This content is shared.');
    expect(await freshPage.evaluate(() => location.hash)).toBe(hash1);
    expect(freshState.errors).toEqual([]);
    expect(freshState.dialogs).toEqual([]);
  } finally {
    await freshContext.close();
  }

  const shareDoc2 = '# Updated Share\n\nSecond version of shared content.\n';
  await setEditor(page, shareDoc2);
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#doc=/);

  const downloadsBefore2 = state.downloads;
  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+S');
  await expect.poll(() => page.evaluate(() => location.hash)).toMatch(/^#md=.{10,}/);
  const hash2 = await page.evaluate(() => location.hash);
  expect(hash2).not.toBe(hash1);
  expect(state.downloads).toBe(downloadsBefore2);

  await page.reload({ waitUntil: 'load' });
  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#output h1')).toHaveText('Updated Share');
  await expect(page.locator('#output')).toContainText('Second version of shared content.');
  expect(await page.evaluate(() => location.hash)).toBe(hash2);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(0);
});
