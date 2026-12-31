import path from 'node:path';
import { test, expect } from '@playwright/test';
import {
  closeAppMenu,
  downloadBuffer,
  downloadText,
  exportViaMenu,
  grantClipboard,
  gotoApp,
  normalizeEol,
  openAppMenu,
  readClipboardText,
  setEditor,
  setEditorViaClipboard,
  waitForExportIdle,
  wirePage,
} from './helpers.js';

const fixturesDir = path.join(process.cwd(), 'e2e', 'fixtures');

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

test('exports HTML, DOC and PDF downloads with expected filenames and contents', async ({ page }) => {
  const state = wirePage(page);
  await page.addInitScript(() => {
    const win = /** @type {any} */ (window);
    win.__printCalled = false;
    win.print = () => {
      win.__printCalled = true;
    };
  });
  await gotoApp(page);

  const md = [
    '# Export Test',
    '',
    '> [!NOTE]',
    '> Alert **body**',
    '',
    'Inline math $E = mc^2$.',
    '',
    '| Left | Center | Right |',
    '| :--- | :---: | ---: |',
    '| a | b | c |',
    '',
    '- [x] task',
    '',
  ].join('\n');
  await setEditor(page, md);
  await expect(page.locator('#output .markdown-alert')).toHaveCount(1);
  await expect.poll(() => page.locator('#output .katex').count()).toBeGreaterThanOrEqual(1);

  const htmlDownload = await exportViaMenu(page, '#export-html');
  expect(htmlDownload.suggestedFilename()).toBe('Export Test.html');
  const htmlText = await downloadText(htmlDownload);
  expect(htmlText).toContain('<!DOCTYPE html>');
  expect(htmlText).toContain('class="markdown-body"');
  expect(htmlText).toContain('markdown-alert');
  expect(htmlText).toContain('class="katex"');
  expect(htmlText).toContain('.markdown-alert');
  expect(htmlText).toContain('.katex');
  await waitForExportIdle(page);
  await expect(page.locator('#export-button')).toContainText(/Export/, { timeout: 5000 });

  const docDownload = await exportViaMenu(page, '#export-doc');
  expect(docDownload.suggestedFilename()).toBe('Export Test.doc');
  const docText = await downloadText(docDownload);
  expect(docText).toContain('xmlns:o="urn:schemas-microsoft-com:office:office"');
  expect(docText).toContain('markdown-alert');
  expect(docText).toContain('.katex');
  expect(docText).toContain('border');
  await waitForExportIdle(page);
  await expect(page.locator('#export-button')).toContainText(/Export/, { timeout: 5000 });

  const pdfDownload = await exportViaMenu(page, '#export-pdf');
  expect(pdfDownload.suggestedFilename()).toBe('Export Test.pdf');
  const pdfBuffer = await downloadBuffer(pdfDownload);
  expect(pdfBuffer.length).toBeGreaterThan(1024);
  expect(pdfBuffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  await waitForExportIdle(page);
  await expect(page.locator('#export-button')).toContainText(/Export/, { timeout: 5000 });

  expect(await page.evaluate(() => /** @type {any} */ (window).__printCalled)).toBe(false);
  expect(state.downloads).toBe(3);

  await page.locator('#export-button').click();
  await expect(page.locator('#export-menu')).toHaveClass(/open/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#export-menu')).not.toHaveClass(/open/);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('exports a long document to a multi-page PDF', async ({ page }) => {
  test.setTimeout(180000);
  const state = wirePage(page);
  await gotoApp(page);

  const lines = ['# Long List', ''];
  for (let i = 1; i <= 1600; i += 1) {
    lines.push(`- Item ${i} lorem ipsum dolor sit amet`);
  }
  await setEditorViaClipboard(page, lines.join('\n'));

  await expect.poll(() => page.locator('#output').evaluate((el) => el.scrollHeight), { timeout: 30000 })
    .toBeGreaterThan(20000);

  const started = Date.now();
  const download = await exportViaMenu(page, '#export-pdf', 175000);
  const elapsedMs = Date.now() - started;
  expect(download.suggestedFilename()).toBe('Long List.pdf');

  const buffer = await downloadBuffer(download);
  expect(buffer.length).toBeGreaterThan(100 * 1024);
  expect(buffer.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  const raw = buffer.toString('latin1');
  const pageCount = (raw.match(/\/Type\s*\/Page\b/g) || []).length;
  const imageCount = (raw.match(/\/Subtype\s*\/Image\b/g) || []).length;
  expect(pageCount, `PDF should have multiple pages (export took ${elapsedMs}ms)`).toBeGreaterThan(10);
  expect(imageCount, 'PDF should embed a rendered image per page').toBeGreaterThan(1);

  await waitForExportIdle(page);
  await expect(page.locator('#export-button')).toContainText(/Export/, { timeout: 10000 });
  expect(await page.title()).toBe('Docu Live Preview');

  await setEditor(page, '# Alive\n\nStill responsive.');
  await expect(page.locator('#output h1')).toHaveText('Alive');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(1);
});

test('open .md/.html, Save MD filename/content, and HTML to Markdown clipboard path', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const tabs0 = await page.locator('.doc-tab').count();
  await page.locator('#open-file-input').setInputFiles(path.join(fixturesDir, 'open-test.md'));
  await expect(page.locator('.doc-tab')).toHaveCount(tabs0 + 1);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('Opened Markdown');
  await expect(page.locator('#output h1')).toHaveText('Opened Markdown');
  await expect(page.locator('#output')).toContainText('Body from file.');

  await openAppMenu(page);
  const saveOpenedPromise = page.waitForEvent('download', { timeout: 20000 });
  await page.locator('#save-button').click();
  const saveOpened = await saveOpenedPromise;
  expect(saveOpened.suggestedFilename()).toBe('open-test.md');
  const openedText = await downloadText(saveOpened);
  expect(openedText).toMatch(/# Opened Markdown\r?\n/);
  expect(openedText).toContain('Body from file.');
  await closeAppMenu(page);

  const tabsBeforeNew = await page.locator('.doc-tab').count();
  await page.locator('#new-document-button').click();
  await expect(page.locator('.doc-tab')).toHaveCount(tabsBeforeNew + 1);
  const saveMd = '# Save Check\n\nSaved body line.\n';
  await setEditor(page, saveMd);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('Save Check');

  await openAppMenu(page);
  const saveCustomPromise = page.waitForEvent('download', { timeout: 20000 });
  await page.locator('#save-button').click();
  const saveCustom = await saveCustomPromise;
  expect(saveCustom.suggestedFilename()).toBe('Save Check.md');
  const customText = await downloadText(saveCustom);
  expect(normalizeEol(customText).trimEnd()).toBe(normalizeEol(saveMd).trimEnd());
  expect(state.downloads).toBe(2);
  await closeAppMenu(page);

  const tabsBeforeHtml = await page.locator('.doc-tab').count();
  await page.locator('#open-file-input').setInputFiles(path.join(fixturesDir, 'open-test.html'));
  await expect(page.locator('.doc-tab')).toHaveCount(tabsBeforeHtml + 1);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('HTML Import');
  await expect(page.locator('#output h1')).toHaveText('HTML Import');
  await expect(page.locator('#output strong')).toHaveText('Bold');
  await expect(page.locator('#output table')).toHaveCount(1);

  await page.locator('.monaco-editor').click({ position: { x: 80, y: 30 } });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  await expect.poll(async () => normalizeEol(await readClipboardText(page))).toContain('# HTML Import');
  const htmlEditorClip = await readClipboardText(page);
  expect(htmlEditorClip).toContain('Bold');
  expect(htmlEditorClip).not.toMatch(/<h1[\s>]/i);

  await page.evaluate(async () => {
    const html = '<h2>Clipboard Heading</h2><p>Hello <strong>clip</strong> <a href="https://example.com">link</a></p>';
    const item = new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }) });
    await navigator.clipboard.write([item]);
  });
  const tabsBeforeClip = await page.locator('.doc-tab').count();
  await openAppMenu(page);
  await page.locator('#html-to-markdown-button').click();
  await expect(page.locator('.doc-tab')).toHaveCount(tabsBeforeClip + 1);
  await expect(page.locator('#output h2')).toHaveText('Clipboard Heading');
  await expect(page.locator('#output strong')).toHaveText('clip');
  expect(await page.locator('#output a').getAttribute('href')).toBe('https://example.com/');
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('Clipboard Heading');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
  expect(state.downloads).toBe(2);
});
