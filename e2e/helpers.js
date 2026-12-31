import fs from 'node:fs';

export const BASE_URL = 'http://127.0.0.1:4173';

// Google Analytics is optional and may fail offline; never assert on it.
const IGNORED_CONSOLE = /(?:google-analytics|googletagmanager|gtag|ERR_(?:INTERNET_DISCONNECTED|NETWORK_CHANGED|NAME_NOT_RESOLVED|CONNECTION_REFUSED|FAILED))/i;
const IGNORED_CONSOLE_URL = /(?:google-analytics|googletagmanager)/i;

export const normalizeEol = (value) => String(value).replace(/\r\n/g, '\n');

export function wirePage(page, label = '') {
  const state = { errors: [], dialogs: [], downloads: 0 };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const url = msg.location()?.url || '';
    if (IGNORED_CONSOLE.test(text) || IGNORED_CONSOLE_URL.test(url)) return;
    state.errors.push(`${label}${text}`);
  });
  page.on('pageerror', (error) => {
    state.errors.push(`${label}PAGEERROR: ${error.message}`);
  });
  page.on('dialog', async (dialog) => {
    state.dialogs.push(dialog.message());
    try {
      await dialog.accept();
    } catch {
      // dialog may already be handled
    }
  });
  page.on('download', () => {
    state.downloads += 1;
  });
  return state;
}

export async function grantClipboard(page) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
}

export async function gotoApp(page) {
  await page.goto('/', { waitUntil: 'load' });
  await page.locator('#editor-input').waitFor({ state: 'visible', timeout: 30000 });
  await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
}

// Waits for the CodeMirror editor to be mounted (upgrade always completes
// after the first editing intent, or immediately when problems persist as on).
export async function waitForEditor(page) {
  await page.locator('.cm-editor').waitFor({ state: 'visible', timeout: 30000 });
}

// Clicks into the current editor pane: the raw textarea before CodeMirror
// loads (the click itself triggers the upgrade) or the mounted editor after.
export async function clickEditor(page, position = { x: 80, y: 30 }) {
  const textarea = page.locator('#editor-input');
  if ((await textarea.count()) > 0) {
    await textarea.click({ position });
    await waitForEditor(page);
  } else {
    await page.locator('.cm-editor').click({ position });
  }
}

export async function openAppMenu(page) {
  const button = page.locator('#menu-toggle-button');
  if ((await button.count()) === 0) return;
  await button.waitFor({ state: 'visible' });
  if ((await button.getAttribute('aria-expanded')) !== 'true') {
    await button.click();
  }
  await page.locator('#app-menu').waitFor({ state: 'visible' });
}

export async function closeAppMenu(page) {
  const button = page.locator('#menu-toggle-button');
  if ((await button.count()) === 0) return;
  await button.waitFor({ state: 'visible' });
  if ((await button.getAttribute('aria-expanded')) === 'true') {
    await button.click();
  }
  await page.locator('#app-menu').waitFor({ state: 'hidden' });
}

export async function enableProblems(page) {
  await openAppMenu(page);
  const button = page.locator('#toggle-problems-button');
  await button.waitFor({ state: 'visible' });
  if ((await button.getAttribute('aria-pressed')) !== 'true') {
    await button.click();
  }
  await page.locator('#toggle-problems-button[aria-pressed="true"]').waitFor({ state: 'visible' });
  await closeAppMenu(page);
}

export async function setEditor(page, text) {
  await closeAppMenu(page);
  await clickEditor(page);
  await page.keyboard.press('Control+A');
  await page.keyboard.insertText(text);
  await page.waitForTimeout(350);
}

// Large CDP insertText is very slow; clipboard paste mirrors real user input.
export async function setEditorViaClipboard(page, text) {
  await closeAppMenu(page);
  await grantClipboard(page);
  await page.evaluate((value) => navigator.clipboard.writeText(value), text);
  await clickEditor(page);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+V');
  await page.waitForTimeout(350);
}

export async function readClipboardText(page) {
  return page.evaluate(() => navigator.clipboard.readText());
}

export async function readClipboardHtml(page) {
  return page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes('text/html')) {
        const blob = await item.getType('text/html');
        return await blob.text();
      }
    }
    return '';
  });
}

export async function exportViaMenu(page, itemSelector, timeout = 60000) {
  await openAppMenu(page);
  await page.locator('#export-button').click();
  await page.locator('#export-menu.open').waitFor({ state: 'visible' });
  const downloadPromise = page.waitForEvent('download', { timeout });
  await page.locator(itemSelector).click();
  return downloadPromise;
}

export async function waitForExportIdle(page) {
  const button = page.locator('#export-button');
  await button.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const trigger = document.querySelector('#export-button');
    return trigger instanceof HTMLButtonElement && !trigger.disabled && !/Exporting/i.test(trigger.textContent || '');
  }, null, { timeout: 30000 });
}

export async function downloadBuffer(download) {
  const filePath = await download.path();
  return fs.readFileSync(filePath);
}

export async function downloadText(download) {
  const buffer = await downloadBuffer(download);
  return buffer.toString('utf8');
}
