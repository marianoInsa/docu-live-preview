import { test, expect } from '@playwright/test';
import { DEFAULT_INPUT } from '../src/sample-document.js';
import { gotoApp, waitForEditor, wirePage } from './helpers.js';

const CODEMIRROR_URL = /codemirror/i;

function trackCodemirrorRequests(page) {
  const urls = [];
  page.on('request', (request) => {
    if (CODEMIRROR_URL.test(request.url())) urls.push(request.url());
  });
  return urls;
}

test('does not request the CodeMirror chunk before first interaction', async ({ page }) => {
  const state = wirePage(page);
  const requests = trackCodemirrorRequests(page);
  await gotoApp(page);
  await page.locator('#editor-input').waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(300);
  expect(requests).toEqual([]);
  expect(state.errors).toEqual([]);
});

test('types immediately into the textarea and mirrors the value after the chunk loads', async ({ page }) => {
  const state = wirePage(page);
  await page.route('**/assets/*codemirror*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    await route.continue();
  });

  await gotoApp(page);

  // First interaction opens the raw textarea and starts the (delayed) upgrade.
  await page.locator('#editor-input').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('# Upgraded During Load\n\nfinal value');

  // The textarea is writable immediately, before CodeMirror arrives.
  expect(await page.locator('#editor-input').inputValue()).toBe('# Upgraded During Load\n\nfinal value');
  await expect(page.locator('#output').getByRole('heading', { name: 'Upgraded During Load', level: 1 })).toBeVisible();

  // Once the chunk resolves, CodeMirror mirrors the exact final value.
  await waitForEditor(page);
  const cmValue = await page.evaluate(() =>
    Array.from(document.querySelectorAll('.cm-editor .cm-line'))
      .map((line) => line.textContent)
      .join('\n')
  );
  expect(cmValue).toBe('# Upgraded During Load\n\nfinal value');
  await expect(page.locator('.cm-content')).toHaveAttribute('aria-label', 'Markdown input');
  await expect(page.locator('#output').getByRole('heading', { name: 'Upgraded During Load', level: 1 })).toBeVisible();

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('undo reverts typing done in the textarea before CodeMirror loads', async ({ page }) => {
  const state = wirePage(page);
  await page.route('**/assets/*codemirror*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });

  await gotoApp(page);
  await page.locator('#editor-input').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText('# Typed Before Upgrade');
  expect(await page.locator('#editor-input').inputValue()).toBe('# Typed Before Upgrade');

  await waitForEditor(page);
  const readValue = () => page.evaluate(() =>
    Array.from(document.querySelectorAll('.cm-editor .cm-line'))
      .map((line) => line.textContent)
      .join('\n')
  );
  expect(await readValue()).toBe('# Typed Before Upgrade');

  await page.keyboard.press('Control+z');
  await expect.poll(readValue).toBe(DEFAULT_INPUT);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});
