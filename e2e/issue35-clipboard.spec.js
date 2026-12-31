import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import {
  closeAppMenu,
  grantClipboard,
  gotoApp,
  normalizeEol,
  openAppMenu,
  readClipboardText,
  wirePage,
} from './helpers.js';

const fixturesDir = path.join(process.cwd(), 'e2e', 'fixtures');
const issue35Markdown = fs.readFileSync(path.join(fixturesDir, 'issue35.md'), 'utf8');

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

test('issue #35: large markdown insert stays responsive and copy/paste round-trips', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  const insertStart = Date.now();
  await page.keyboard.insertText(issue35Markdown);
  const insertMs = Date.now() - insertStart;
  expect(insertMs, 'initial large insertText should finish under 5s').toBeLessThan(5000);

  await expect(page.locator('#output h1')).toHaveText('GptToUnityServer', { timeout: 5000 });
  const afterInsert = await page.evaluate(() => {
    const output = /** @type {HTMLElement | null} */ (document.querySelector('#output'));
    const title = /** @type {HTMLElement | null} */ (document.querySelector('.doc-tab.active .doc-tab-title'));
    const editorEl = document.querySelector('.monaco-editor');
    return {
      text: output?.innerText || '',
      tabTitle: title?.innerText || '',
      editorVisible: Boolean(editorEl) && editorEl.getBoundingClientRect().height > 0,
    };
  });
  expect(afterInsert.text).toContain('The server component performs the following functions');
  expect(afterInsert.text).toContain('Create a Shared Model Library With Unity');
  expect(afterInsert.tabTitle).toContain('GptToUnityServer');
  expect(afterInsert.editorVisible).toBe(true);

  await openAppMenu(page);
  await page.locator('#copy-button').click();
  await expect.poll(async () => normalizeEol(await readClipboardText(page)))
    .toBe(normalizeEol(issue35Markdown));
  const copied = await readClipboardText(page);
  await closeAppMenu(page);

  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  const reinsertStart = Date.now();
  await page.keyboard.insertText(copied);
  const reinsertMs = Date.now() - reinsertStart;
  expect(reinsertMs, 're-insert from copied markdown should finish under 5s').toBeLessThan(5000);
  await expect(page.locator('#output h1')).toHaveText('GptToUnityServer', { timeout: 5000 });
  await expect(page.locator('#output')).toContainText('The server component performs the following functions');
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('GptToUnityServer');

  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  await expect.poll(async () => normalizeEol(await readClipboardText(page)))
    .toBe(normalizeEol(issue35Markdown));

  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');
  await expect(page.locator('#output h1')).toHaveText('GptToUnityServer', { timeout: 5000 });
  await expect(page.locator('#output')).toContainText('The server component performs the following functions');
  expect(await page.evaluate(() => Boolean(document.querySelector('.monaco-editor')))).toBe(true);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(0);
});
