import { test, expect } from '@playwright/test';
import {
  closeAppMenu,
  enableProblems,
  grantClipboard,
  gotoApp,
  openAppMenu,
  setEditor,
  setEditorViaClipboard,
  wirePage,
} from './helpers.js';

test.beforeEach(async ({ page }) => {
  await grantClipboard(page);
});

const status = (page) => page.locator('#validation-status');

const squigglyCount = (page) =>
  page.evaluate(() => document.querySelectorAll('.monaco-editor [class*="squiggly"]').length);

const readHoverText = (page) =>
  page.evaluate(() => {
    return Array.from(document.querySelectorAll('.monaco-hover'))
      .map((hover) => {
        const style = getComputedStyle(hover);
        if (style.display === 'none' || style.visibility === 'hidden') return '';
        return hover instanceof HTMLElement ? hover.innerText : '';
      })
      .filter(Boolean)
      .join('\n');
  });

async function hoverLineForMarker(page, lineIndex, pattern) {
  const line = page.locator('.monaco-editor .view-lines .view-line').nth(lineIndex);
  const box = await line.boundingBox();
  expect(box, `expected visible editor line ${lineIndex}`).not.toBeNull();
  const width = box.width;
  const offsets = [...new Set([8, 18, 32, 48, 68, 92, Math.min(width - 4, 160)].filter(
    (offset) => offset >= 0 && offset <= width + 4
  ))];
  let last = '';
  for (const offset of offsets) {
    await page.mouse.move(1, 1);
    await page.waitForTimeout(40);
    await page.mouse.move(box.x + offset, box.y + box.height / 2);
    try {
      await expect.poll(() => readHoverText(page), { timeout: 900 }).toMatch(pattern);
      last = await readHoverText(page);
      return last;
    } catch {
      last = await readHoverText(page);
    }
  }
  return last;
}

test('problems are hidden by default and can be toggled on and off', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const toggleButton = page.locator('#toggle-problems-button');
  await expect(toggleButton).toHaveText('Show problems');
  await expect(toggleButton).toHaveAttribute('aria-pressed', 'false');

  const lintMd = '# Lint Sample   \n\n\n\nText with trailing spaces   \n';
  await setEditor(page, lintMd);
  await page.waitForTimeout(500);
  await expect(status(page)).toBeHidden();
  expect(await squigglyCount(page)).toBe(0);

  await openAppMenu(page);
  await toggleButton.click();
  await expect(toggleButton).toHaveText('Hide problems');
  await expect(toggleButton).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText(/\d+ problems?/);
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);

  await toggleButton.click();
  await expect(toggleButton).toHaveText('Show problems');
  await expect(toggleButton).toHaveAttribute('aria-pressed', 'false');
  await expect(status(page)).toBeHidden();
  await expect.poll(() => squigglyCount(page), { timeout: 5000 }).toBe(0);

  await setEditor(page, '# Bad Math\n\n$\\frac{$\n');
  await page.waitForTimeout(500);
  await expect(status(page)).toBeHidden();
  expect(await squigglyCount(page)).toBe(0);

  await openAppMenu(page);
  await toggleButton.click();
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('problems visibility preference persists across reload', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  await setEditor(page, '# Bad Math\n\n$\\frac{$\n');
  await enableProblems(page);
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');

  await page.reload({ waitUntil: 'load' });
  await page.locator('.monaco-editor').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#toggle-problems-button')).toHaveText('Hide problems');
  await expect(page.locator('#toggle-problems-button')).toHaveAttribute('aria-pressed', 'true');
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');

  await openAppMenu(page);
  await page.locator('#toggle-problems-button').click();
  await expect(status(page)).toBeHidden();
  await page.reload({ waitUntil: 'load' });
  await page.locator('.monaco-editor').waitFor({ state: 'visible', timeout: 30000 });
  await expect(page.locator('#toggle-problems-button')).toHaveText('Show problems');
  await expect(page.locator('#toggle-problems-button')).toHaveAttribute('aria-pressed', 'false');
  await expect(status(page)).toBeHidden();

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('linter findings show markers and status; clean document hides status', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const lintMd = '# Lint Sample   \n\n\n\nText with trailing spaces   \n\n\nSecond paragraph.\n';
  await setEditor(page, lintMd);

  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveAttribute('role', 'status');
  await expect(status(page)).toHaveAttribute('aria-live', 'polite');
  await expect(status(page)).toHaveText(/\d+ problems?/);
  await expect(status(page)).toHaveClass(/validation-status-findings/);

  await setEditor(page, '# Clean\n\nPlain paragraph.\n');
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBe(0);
  await expect(status(page)).toBeHidden();
  await expect(status(page)).toHaveText('');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('invalid math shows a KaTeX marker and problem status', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  await setEditor(page, '# Bad Math\n\n$\\frac{$\n');

  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');
  await expect(status(page)).toHaveClass(/validation-status-findings/);
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);

  const hover = await hoverLineForMarker(page, 2, /katex\/invalid-math|KaTeX|ParseError|Expected/i);
  expect(hover).toMatch(/katex\/invalid-math|KaTeX|ParseError|Expected/i);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('GitHub Markdown highlight shows platform diagnostic after toggling', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  await setEditor(page, '# Highlight\n\n==x==\n');
  await expect(status(page)).toBeHidden();

  await openAppMenu(page);
  await page.locator('#github-markdown-checkbox').check();
  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);
  await closeAppMenu(page);

  const hover = await hoverLineForMarker(
    page,
    2,
    /platform\/github\/highlight-unsupported|GitHub Markdown does not support/i
  );
  expect(hover).toMatch(/platform\/github\/highlight-unsupported|GitHub Markdown does not support/i);

  await openAppMenu(page);
  await page.locator('#github-markdown-checkbox').uncheck();
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBe(0);
  await expect(status(page)).toBeHidden();
  await closeAppMenu(page);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('broken Mermaid fence shows a Mermaid diagnostic asynchronously', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const md = [
    '# Broken Mermaid',
    '',
    '```mermaid',
    'graph TD',
    'A-->',
    '```',
    '',
  ].join('\n');
  await setEditor(page, md);

  await expect(status(page)).toBeVisible();
  await expect(status(page)).toHaveText('1 problem');
  await expect.poll(() => squigglyCount(page), { timeout: 15000 }).toBeGreaterThan(0);

  const hover = await hoverLineForMarker(
    page,
    4,
    /mermaid\/syntax-error|Syntax error|Parse error|Expecting/i
  );
  expect(hover).toMatch(/mermaid\/syntax-error|Syntax error|Parse error|Expecting/i);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('two Mermaid diagrams keep the dark theme while validation runs', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);
  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await closeAppMenu(page);

  const chain = (prefix, count) => {
    const lines = ['graph TD'];
    for (let i = 0; i < count; i += 1) {
      lines.push(`${prefix}${i}[Node ${prefix} ${i}] --> ${prefix}${i + 1}[Node ${prefix} ${i + 1}]`);
    }
    return lines.join('\n');
  };
  const md = [
    '# Mermaid Theme',
    '',
    '```mermaid',
    chain('A', 70),
    '```',
    '',
    'Text between diagrams.',
    '',
    '```mermaid',
    chain('B', 10),
    '```',
    '',
  ].join('\n');

  await setEditorViaClipboard(page, md);

  const svgs = page.locator('#output pre.mermaid svg');
  await expect(svgs).toHaveCount(2, { timeout: 30000 });
  await page.waitForTimeout(500);

  const fills = await page.evaluate(() =>
    Array.from(document.querySelectorAll('#output pre.mermaid svg')).map((svg) => {
      const node = svg.querySelector('.node rect, .node polygon, .node path');
      return node ? getComputedStyle(node).fill : '';
    })
  );
  expect(fills).toEqual(['rgb(31, 32, 32)', 'rgb(31, 32, 32)']);
  await expect(page.locator('#output pre.mermaid.mermaid-error')).toHaveCount(0);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('documents over 100k characters show visible incomplete validation status', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const large = `# Large Document\n\n${'Lorem ipsum dolor sit amet. '.repeat(4000)}`;
  expect(large.length).toBeGreaterThan(100000);

  await setEditorViaClipboard(page, large);

  await expect(status(page)).toBeVisible({ timeout: 30000 });
  await expect(status(page)).toHaveText(
    'Validation incomplete: Markdown lint skipped for documents over 100,000 characters.',
    { timeout: 30000 }
  );
  await expect(status(page)).toHaveClass(/validation-status-incomplete/);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('whitespace-only documents over 100k characters show incomplete validation status', async ({ page }) => {
  test.setTimeout(120000);
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  const whitespace = '\n'.repeat(100001);
  expect(whitespace.trim()).toBe('');
  expect(whitespace.length).toBeGreaterThan(100000);

  await setEditorViaClipboard(page, whitespace);

  await expect(status(page)).toBeVisible({ timeout: 15000 });
  await expect(status(page)).toHaveText(
    'Validation incomplete: Markdown lint skipped for documents over 100,000 characters.',
    { timeout: 15000 }
  );
  await expect(status(page)).toHaveClass(/validation-status-incomplete/);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('validation UI update failures do not become unhandled rejections', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);
  await enableProblems(page);

  await page.evaluate(() => {
    const testWindow = /** @type {any} */ (window);
    testWindow.__validationRejections = [];
    window.addEventListener('unhandledrejection', (event) => {
      testWindow.__validationRejections.push(String(event.reason?.message || event.reason));
    });
    const element = document.querySelector('#validation-status');
    Object.defineProperty(element, 'className', {
      configurable: true,
      get() {
        return this.getAttribute('class') || '';
      },
      set() {
        throw new Error('status update boom');
      },
    });
  });

  await setEditor(page, '# Lint Sample   \n\n\n\nText with trailing spaces   \n');
  await expect.poll(() => squigglyCount(page), { timeout: 10000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500);

  const rejections = await page.evaluate(() => {
    const testWindow = /** @type {any} */ (window);
    return testWindow.__validationRejections;
  });
  expect(rejections).toEqual([]);
  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});
