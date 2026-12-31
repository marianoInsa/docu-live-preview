import { test, expect } from '@playwright/test';
import { closeAppMenu, grantClipboard, gotoApp, openAppMenu, setEditor, wirePage } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

const layoutInfo = (page) => page.evaluate(() => {
  const info = (selector) => {
    const el = document.querySelector(selector);
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return { left: rect.left, right: rect.right, width: rect.width, height: rect.height, display: style.display };
  };
  const container = document.querySelector('#container');
  return {
    edit: info('#edit'),
    preview: info('#preview'),
    divider: info('#split-divider'),
    container: info('#container'),
    swapped: container.classList.contains('swapped'),
    previewOnly: container.classList.contains('preview-only'),
    swapPressed: document.querySelector('#swap-layout-button').getAttribute('aria-pressed'),
    previewOnlyPressed: document.querySelector('#preview-only-button').getAttribute('aria-pressed'),
  };
});

const noOverlap = (layout) => {
  const panes = layout.preview.left < layout.edit.left ? [layout.preview, layout.edit] : [layout.edit, layout.preview];
  return panes[0].right <= panes[1].left + 1 && panes[0].width > 0 && panes[1].width > 0;
};

const widthsSumOk = (layout) =>
  Math.abs(layout.edit.width + layout.preview.width + layout.divider.width - layout.container.width) < 3;

test('dark mode print emulation forces light scheme, background and no task bullets', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
  await closeAppMenu(page);

  const printMd = '# Print Check\n\n- [x] done task\n- [ ] undone task\n\nPlain paragraph in dark mode.\n';
  await setEditor(page, printMd);
  await expect(page.locator('#output li.task-list-item')).toHaveCount(2);
  await expect(page.locator('#output input.task-list-item-checkbox')).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');

  await page.emulateMedia({ media: 'print' });
  await expect.poll(() =>
    page.evaluate(() => getComputedStyle(document.querySelector('.markdown-body')).colorScheme)
  ).toBe('light');

  const printInfo = await page.evaluate(() => {
    const body = document.querySelector('.markdown-body');
    const li = body.querySelector('li.task-list-item');
    const checkbox = body.querySelector('input.task-list-item-checkbox');
    const bodyStyle = getComputedStyle(body);
    const htmlStyle = getComputedStyle(document.documentElement);
    const liStyle = li ? getComputedStyle(li) : null;
    const markerStyle = li ? getComputedStyle(li, '::marker') : null;
    const checkboxStyle = checkbox ? getComputedStyle(checkbox) : null;
    return {
      colorScheme: bodyStyle.colorScheme,
      backgroundColor: bodyStyle.backgroundColor,
      color: bodyStyle.color,
      htmlColorScheme: htmlStyle.colorScheme,
      liListStyleType: liStyle ? liStyle.listStyleType : null,
      markerContent: markerStyle ? markerStyle.content : null,
      checkboxColorScheme: checkboxStyle ? checkboxStyle.colorScheme : null,
      checkboxAccentColor: checkboxStyle ? checkboxStyle.accentColor : null,
      tasks: body.querySelectorAll('li.task-list-item').length,
      checkboxes: body.querySelectorAll('input.task-list-item-checkbox').length,
      headerDisplay: getComputedStyle(document.querySelector('header')).display,
      editorDisplay: getComputedStyle(document.querySelector('#edit')).display,
    };
  });

  expect(printInfo.colorScheme).toBe('light');
  expect(printInfo.htmlColorScheme).toBe('light');
  expect(printInfo.checkboxColorScheme).toBe('light');
  expect(printInfo.backgroundColor).toBe('rgb(255, 255, 255)');
  expect(printInfo.color).toBe('rgb(36, 41, 47)');
  expect(printInfo.liListStyleType).toBe('none');
  expect(['""', 'none']).toContain(printInfo.markerContent);
  expect(printInfo.checkboxAccentColor).toBe('rgb(9, 105, 218)');
  expect(printInfo.tasks).toBe(2);
  expect(printInfo.checkboxes).toBe(2);
  expect(printInfo.headerDisplay).toBe('none');
  expect(printInfo.editorDisplay).toBe('none');

  await page.emulateMedia({ media: 'screen' });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.querySelector('header')).display)).not.toBe('none');
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(0);
});

test('swap sides, divider drag, double-click reset and preview-only', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#swap-layout-button').click();
  await expect(page.locator('#swap-layout-button')).toHaveAttribute('aria-pressed', 'true');
  const swapped = await layoutInfo(page);
  expect(swapped.swapped).toBe(true);
  expect(swapped.preview.left).toBeLessThan(swapped.edit.left);
  expect(noOverlap(swapped)).toBe(true);
  expect(widthsSumOk(swapped)).toBe(true);

  const dividerBox = await page.locator('#split-divider').boundingBox();
  expect(dividerBox).not.toBeNull();
  expect(dividerBox.width).toBeGreaterThan(0);
  expect(dividerBox.height).toBeGreaterThan(0);
  const startX = dividerBox.x + dividerBox.width / 2;
  const startY = dividerBox.y + Math.min(dividerBox.height / 2, 300);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 150, startY, { steps: 12 });
  await page.mouse.up();

  const beforePreviewWidth = swapped.preview.width;
  const beforeEditWidth = swapped.edit.width;
  await expect.poll(async () => (await layoutInfo(page)).preview.width - beforePreviewWidth).toBeGreaterThan(40);
  const dragged = await layoutInfo(page);
  expect(dragged.edit.width).toBeLessThan(beforeEditWidth - 40);
  expect(dragged.edit.width).toBeGreaterThan(0);
  expect(dragged.preview.width).toBeGreaterThan(0);
  expect(noOverlap(dragged)).toBe(true);
  expect(widthsSumOk(dragged)).toBe(true);
  expect(dragged.preview.right).toBeLessThanOrEqual(dragged.divider.left + 1);
  expect(dragged.divider.right).toBeLessThanOrEqual(dragged.edit.left + 1);

  const box2 = await page.locator('#split-divider').boundingBox();
  await page.mouse.dblclick(box2.x + box2.width / 2, box2.y + Math.min(box2.height / 2, 300));
  await expect.poll(async () => {
    const layout = await layoutInfo(page);
    return Math.abs(layout.edit.width - layout.preview.width);
  }).toBeLessThanOrEqual(4);
  const reset = await layoutInfo(page);
  expect(reset.preview.left).toBeLessThan(reset.edit.left);
  expect(noOverlap(reset)).toBe(true);
  expect(widthsSumOk(reset)).toBe(true);

  await openAppMenu(page);
  await page.locator('#preview-only-button').click();
  await expect(page.locator('#preview-only-button')).toHaveAttribute('aria-pressed', 'true');
  const previewOnly = await layoutInfo(page);
  expect(previewOnly.previewOnly).toBe(true);
  expect(previewOnly.edit.display).toBe('none');
  expect(previewOnly.divider.display).toBe('none');
  expect(Math.abs(previewOnly.preview.width - previewOnly.container.width)).toBeLessThan(3);

  await page.locator('#preview-only-button').click();
  await expect(page.locator('#preview-only-button')).toHaveAttribute('aria-pressed', 'false');
  const restored = await layoutInfo(page);
  expect(restored.previewOnly).toBe(false);
  expect(restored.edit.display).not.toBe('none');
  expect(restored.divider.display).not.toBe('none');
  expect(restored.preview.width).toBeLessThan(restored.container.width);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(0);
});

test.describe('mobile 390x844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('no horizontal overflow, controls usable and export menu closes with Escape', async ({ page }) => {
    const state = wirePage(page);
    await gotoApp(page);

    await expect.poll(() => page.evaluate(() => {
      const doc = document.documentElement;
      return doc.scrollWidth <= window.innerWidth + 2 && document.body.scrollWidth <= window.innerWidth + 2;
    })).toBe(true);

    const docControls = await page.evaluate(() => {
      const selectors = ['#new-document-button', '.doc-tab.active', '.doc-tab.active .doc-tab-title'];
      return selectors.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return { selector, missing: true };
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          selector,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          inViewportX: rect.left >= -1 && rect.right <= window.innerWidth + 2,
          visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden',
        };
      });
    });
    const badDocControls = docControls.filter((item) => item.missing || !item.visible || !item.inViewportX);
    expect(badDocControls).toEqual([]);

    await openAppMenu(page);
    const controls = await page.evaluate(() => {
      const selectors = [
        '#open-button', '#save-button', '#clear-button', '#reset-button',
        '#copy-button', '#copy-preview-button', '#html-to-markdown-button', '#export-button',
        '#toggle-problems-button', '#preview-only-button', '#swap-layout-button',
        '#sync-scroll-checkbox', '#theme-checkbox', '#rtl-checkbox', '#github-markdown-checkbox',
      ];
      return selectors.map((selector) => {
        const el = document.querySelector(selector);
        if (!el) return { selector, missing: true };
        const rect = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          selector,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          inViewportX: rect.left >= -1 && rect.right <= window.innerWidth + 2,
          visible: rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden',
        };
      });
    });
    const badControls = controls.filter((item) => item.missing || !item.visible || !item.inViewportX);
    expect(badControls).toEqual([]);

    const previewInfo = await page.evaluate(() => {
      const preview = document.querySelector('#preview');
      const output = document.querySelector('#output');
      const h1 = output.querySelector('h1');
      const h1Rect = h1.getBoundingClientRect();
      const previewRect = preview.getBoundingClientRect();
      return {
        h1Text: h1.innerText,
        h1Left: Math.round(h1Rect.left),
        h1Right: Math.round(h1Rect.right),
        h1Width: Math.round(h1Rect.width),
        previewWidth: Math.round(previewRect.width),
        previewLeft: Math.round(previewRect.left),
        previewRight: Math.round(previewRect.right),
        fontSize: parseFloat(getComputedStyle(output).fontSize),
        innerWidth: window.innerWidth,
      };
    });
    expect(previewInfo.h1Text.length).toBeGreaterThan(0);
    expect(previewInfo.previewWidth).toBeGreaterThan(100);
    expect(previewInfo.h1Width).toBeGreaterThan(100);
    expect(previewInfo.h1Left).toBeGreaterThanOrEqual(-1);
    expect(previewInfo.h1Right).toBeLessThanOrEqual(previewInfo.innerWidth + 2);
    expect(previewInfo.previewLeft).toBeGreaterThanOrEqual(-1);
    expect(previewInfo.previewRight).toBeLessThanOrEqual(previewInfo.innerWidth + 2);
    expect(previewInfo.fontSize).toBeGreaterThanOrEqual(12);

    await page.locator('#export-button').click();
    await expect(page.locator('#export-menu')).toHaveClass(/open/);
    await expect(page.locator('#export-button')).toHaveAttribute('aria-expanded', 'true');
    const menu = await page.evaluate(() => {
      const dropdown = document.querySelector('#export-dropdown');
      const items = Array.from(document.querySelectorAll('#export-dropdown .export-item')).map((el) => {
        const rect = el.getBoundingClientRect();
        return {
          id: el.id,
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          inViewportX: rect.left >= -1 && rect.right <= window.innerWidth + 2,
        };
      });
      return { display: getComputedStyle(dropdown).display, items };
    });
    expect(menu.display).not.toBe('none');
    expect(menu.items).toHaveLength(3);
    expect(menu.items.every((item) => item.width > 0 && item.height > 0 && item.inViewportX)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.locator('#export-menu')).not.toHaveClass(/open/);
    await expect(page.locator('#export-button')).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('#export-dropdown')).display)).toBe('none');

    await page.locator('#theme-checkbox').check();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
    await page.locator('#theme-checkbox').uncheck();
    await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('light');
    await closeAppMenu(page);

    await page.locator('#new-document-button').click();
    await expect(page.locator('.doc-tab')).toHaveCount(2);
    await expect(page.locator('#document-tabs')).toContainText('Untitled');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2)).toBe(true);

    expect(state.errors).toEqual([]);
    expect(state.dialogs).toEqual([]);
    expect(state.downloads).toBe(0);
  });
});
