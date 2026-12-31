import { test, expect } from '@playwright/test';
import {
  closeAppMenu,
  grantClipboard,
  gotoApp,
  normalizeEol,
  openAppMenu,
  readClipboardHtml,
  readClipboardText,
  setEditor,
  wirePage,
} from './helpers.js';

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

test('default template renders preview and links without footer, commit meta or console errors', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await expect(page.locator('#footer, footer')).toHaveCount(0);
  await expect(page.locator('meta[name="commit-hash"]')).toHaveCount(0);
  const github = await page.locator('#github a').evaluate((a) => ({
    target: a.getAttribute('target'),
    rel: a.getAttribute('rel'),
    href: a.getAttribute('href'),
  }));
  expect(github.target).toBe('_blank');
  expect(github.rel).toContain('noopener');
  expect(github.href).toContain('github.com/marianoInsa/docu-live-preview');

  const headerCells = await page.locator('#output table tr').first().evaluate((tr) =>
    Array.from(tr.children).map((cell) => ({ text: cell.textContent, align: cell.getAttribute('align') }))
  );
  expect(headerCells.some((cell) => cell.align === 'center' && cell.text.includes('Center'))).toBe(true);
  await expect.poll(() => page.locator('#output .katex').count()).toBeGreaterThan(0);
  await expect.poll(() => page.locator('#output .mermaid svg').count(), { timeout: 30000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => location.hash)).toMatch(/^#doc=/);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('renders markdown extensions, math, alerts, emoji and internal heading links', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const md = [
    '# Link Section',
    '',
    '[go to link](#link-section)',
    '',
    '- [x] done task',
    '- [ ] undone task',
    '',
    '> [!NOTE]',
    '> Useful **info**',
    '',
    '> [!TIP]',
    '> tip body',
    '',
    '> [!IMPORTANT]',
    '> important body',
    '',
    '> [!WARNING]',
    '> warning body',
    '',
    '> [!CAUTION]',
    '> caution body',
    '',
    'Emoji :x: and :smile: and :not_a_real_emoji_xyz:',
    '',
    'Highlight ==marked text== here.',
    '',
    'Inline math $E = mc^2$ and queries ($Q$).',
    '',
    '$$Recall = \\frac{A}{B}$$',
    '',
    '$$',
    '\\int_0^1 x^2 dx = \\frac{1}{3}',
    '$$',
    '',
    'Escaped \\$5 and currency $5 and $10 and $5-$10.',
    '',
    'Code `$x^2$` stays.',
    '',
    '```js',
    'const x = "$x^2$";',
    '```',
    '',
    '<p style="text-align:center">Centered HTML</p>',
    '',
  ].join('\n');
  await setEditor(page, md);

  await expect(page.locator('#output ul.contains-task-list')).toHaveCount(1);
  await expect(page.locator('#output li.task-list-item')).toHaveCount(2);
  await expect(page.locator('#output input.task-list-item-checkbox')).toHaveCount(2);
  const listStyle = await page.locator('#output li.task-list-item').first().evaluate((el) => getComputedStyle(el).listStyleType);
  expect(listStyle).toBe('none');

  await expect(page.locator('#output .markdown-alert')).toHaveCount(5);
  const alertText = await page.locator('#output').innerText();
  expect(alertText).not.toContain('[!NOTE]');
  expect(alertText).toContain('Useful info');
  expect((await page.locator('#output .markdown-alert-note .markdown-alert-title').innerText()).trim()).toBe('Note');

  await expect(page.locator('#output .emoji')).toHaveCount(2);
  expect(alertText).toContain('❌');
  expect(alertText).toContain('😄');
  expect(alertText).toContain(':not_a_real_emoji_xyz:');
  await expect(page.locator('#output mark')).toHaveText('marked text');

  await expect.poll(() => page.locator('#output .katex').count()).toBeGreaterThanOrEqual(4);
  expect(alertText).toContain('Escaped $5');
  expect(alertText).toContain('$5 and $10');
  expect(alertText).toContain('$5-$10');
  expect(await page.locator('#output code').first().innerText()).toContain('$x^2$');
  expect(await page.locator('#output pre code').first().innerText()).toContain('$x^2$');

  await expect(page.locator('#output h1#link-section')).toHaveCount(1);
  const hashBefore = await page.evaluate(() => location.hash);
  await page.locator('#output a[href="#link-section"]').click();
  await expect.poll(() => page.locator('#preview').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  expect(await page.evaluate(() => location.hash)).toBe(hashBefore);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('GitHub Markdown toggle strips raw inline style while keeping KaTeX and sanitizing scripts', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const md = [
    '<p style="text-align:center">Centered HTML</p>',
    '',
    'Inline math $E = mc^2$.',
    '',
    '<script>window.__xss = true;</script>',
    '',
  ].join('\n');
  await setEditor(page, md);

  const centered = page.locator('#output p', { hasText: 'Centered HTML' });
  await expect(centered).toHaveCount(1);
  expect(await centered.getAttribute('style')).toContain('text-align');
  expect(await page.locator('#output script').count()).toBe(0);
  expect(await page.evaluate(() => /** @type {any} */ (window).__xss)).toBeUndefined();
  await expect.poll(() => page.locator('#output .katex').count()).toBeGreaterThanOrEqual(1);

  await openAppMenu(page);
  await page.locator('#github-markdown-checkbox').check();
  await expect.poll(() => centered.getAttribute('style')).toBeNull();
  expect(await page.locator('#output script').count()).toBe(0);
  expect(await page.evaluate(() => /** @type {any} */ (window).__xss)).toBeUndefined();
  await expect.poll(() => page.locator('#output .katex').count()).toBeGreaterThanOrEqual(1);

  await page.locator('#github-markdown-checkbox').uncheck();
  await expect.poll(async () => (await centered.getAttribute('style')) || '').toContain('text-align');
  await closeAppMenu(page);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('RTL toggle applies direction and persists across reload', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#rtl-checkbox').check();
  await expect.poll(() =>
    page.locator('#preview-wrapper').evaluate((el) => getComputedStyle(el).direction)
  ).toBe('rtl');

  await page.reload({ waitUntil: 'load' });
  await page.locator('#output h1').first().waitFor({ state: 'visible', timeout: 30000 });
  await openAppMenu(page);
  await expect(page.locator('#rtl-checkbox')).toBeChecked();
  await expect.poll(() =>
    page.locator('#preview-wrapper').evaluate((el) => getComputedStyle(el).direction)
  ).toBe('rtl');
  await closeAppMenu(page);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('copy MD, copy preview rich table style and code copy button', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const tableMd = '# T\n\n| A | B |\n| :-: | ---: |\n| one | two |\n\n```js\nconst z = 42;\n```\n';
  await setEditor(page, tableMd);

  await openAppMenu(page);
  await page.locator('#copy-button').click();
  await expect.poll(async () => normalizeEol(await readClipboardText(page))).toBe(tableMd);

  await page.locator('#copy-preview-button').click();
  await expect.poll(async () => (await readClipboardHtml(page)).includes('<table')).toBe(true);
  const clipHtml = await readClipboardHtml(page);
  expect(clipHtml).toMatch(/style="[^"]*border/);
  await closeAppMenu(page);

  const preCopyText = await page.locator('#output pre code').first().innerText();
  await page.locator('#output pre .code-copy-button').click();
  await expect.poll(async () => normalizeEol(await readClipboardText(page))).toBe(normalizeEol(preCopyText));

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('clear, new tabs, persistence and reset', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#clear-button').click();
  await expect.poll(async () => (await page.locator('#output').innerText()).trim()).toBe('');
  await closeAppMenu(page);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toHaveText('Untitled');
  await expect.poll(() => state.dialogs.length).toBeGreaterThanOrEqual(1);

  await page.reload({ waitUntil: 'load' });
  await page.locator('.monaco-editor').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('.doc-tab')).toHaveCount(1);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toHaveText('Untitled');
  await expect.poll(async () => (await page.locator('#output').innerText()).trim()).toBe('');

  await page.locator('#new-document-button').click();
  await expect(page.locator('.doc-tab')).toHaveCount(2);
  await setEditor(page, '# Second Document\n\nbody');
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('Second Document');
  await expect(page.locator('#output h1')).toHaveText('Second Document');

  await page.reload({ waitUntil: 'load' });
  await page.locator('#output h1').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('.doc-tab')).toHaveCount(2);
  await expect(page.locator('.doc-tab.active .doc-tab-title')).toContainText('Second Document');
  await expect(page.locator('#output h1')).toHaveText('Second Document');

  await openAppMenu(page);
  await page.locator('#reset-button').click();
  await expect(page.locator('#output h1').first()).toHaveText('Markdown syntax guide');
  expect(state.dialogs.length).toBeGreaterThanOrEqual(2);

  expect(state.errors).toEqual([]);
});
