import { test, expect } from '@playwright/test';
import { createLargeDocument } from '../scripts/large-doc-fixture.mjs';
import { gotoApp, grantClipboard, wirePage } from './helpers.js';

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

test('stale large-document preview and validation cannot overwrite a newer edit', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);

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
