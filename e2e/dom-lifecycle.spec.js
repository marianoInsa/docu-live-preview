import { test, expect } from '@playwright/test';
import {
  closeAppMenu,
  gotoApp,
  grantClipboard,
  openAppMenu,
  setEditorViaClipboard,
  wirePage,
} from './helpers.js';

const buildResumeDoc = (tag) => [
  `# Resume ${tag}`,
  '',
  'Invalid math $\\frac{$ stays here.',
  '',
  ...Array.from(
    { length: 80 },
    (_, index) => `Paragraph ${index} of ${tag} with enough words to exceed the debounce threshold.`,
  ),
  '',
].join('\n');

async function blockCodeMirror(page) {
  await page.route(/codemirror/i, (route) => route.fulfill({
    status: 200,
    contentType: 'application/javascript',
    body: 'export {};',
  }));
}

async function anticipateProblems(page) {
  await page.addInitScript(() => {
    localStorage.setItem('com.doculivepreview:problems_settings', 'true');
  });
}

async function editTextareaAndDispatch(page, doc, action) {
  return page.evaluate(({ doc, action }) => {
    const textarea = /** @type {HTMLTextAreaElement} */ (document.querySelector('#editor-input'));
    textarea.value = doc;
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
    if (action === 'hidden') {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
      return;
    }
    if (action === 'pagehide') {
      window.dispatchEvent(new Event('pagehide'));
      return;
    }
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  }, { doc, action });
}

async function setVisible(page) {
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function expectPendingWorkResumed(page, doc, tag) {
  const sentinel = `Resume ${tag}`;
  expect(doc).toContain(sentinel);
  const heading = page.locator('#output').getByRole('heading', { name: sentinel, level: 1 });
  const status = page.locator('#validation-status');
  await expect(heading).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(heading).toHaveCount(0);
  await expect(status).not.toHaveText('1 problem');

  if (tag === 'visibility') {
    await setVisible(page);
  } else {
    await page.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
  }

  await expect(heading).toHaveCount(1, { timeout: 15000 });
  await expect(status).toHaveText('1 problem', { timeout: 15000 });
}

test('visibility hidden pauses pending preview and lint, visible resumes them', async ({ page }) => {
  test.setTimeout(60000);
  const state = wirePage(page);
  await anticipateProblems(page);
  await blockCodeMirror(page);
  await gotoApp(page);

  const doc = buildResumeDoc('visibility');
  await editTextareaAndDispatch(page, doc, 'hidden');
  await expectPendingWorkResumed(page, doc, 'visibility');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

test('pagehide pauses pending preview and lint, persisted pageshow resumes them', async ({ page }) => {
  test.setTimeout(60000);
  const state = wirePage(page);
  await anticipateProblems(page);
  await blockCodeMirror(page);
  await gotoApp(page);

  const doc = buildResumeDoc('pageshow');
  await editTextareaAndDispatch(page, doc, 'pagehide');
  await expectPendingWorkResumed(page, doc, 'pageshow');

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});

function buildScrollDoc() {
  const lines = ['# Scroll Metrics Probe', ''];
  for (let index = 0; index < 60; index += 1) {
    lines.push(
      `Paragraph ${index} with enough words to make both panes scrollable for ratio checks.`,
      '',
    );
  }
  lines.push('```mermaid', 'graph TD');
  for (let index = 0; index <= 16; index += 1) {
    lines.push(`  N${index}["Node ${index}"]`);
  }
  for (let index = 0; index < 16; index += 1) {
    lines.push(`  N${index} --> N${index + 1}`);
  }
  lines.push('```', '');
  for (let index = 60; index < 90; index += 1) {
    lines.push(
      `Paragraph ${index} with enough words to make both panes scrollable for ratio checks.`,
      '',
    );
  }
  return lines.join('\n');
}

const readScrollRatios = (page) => page.evaluate(() => {
  const preview = document.querySelector('#preview');
  const scroller = document.querySelector('.cm-editor .cm-scroller');
  if (!preview || !scroller) return null;
  const previewMax = preview.scrollHeight - preview.clientHeight;
  const editorMax = scroller.scrollHeight - scroller.clientHeight;
  return {
    previewMax,
    editorMax,
    previewRatio: previewMax > 0 ? preview.scrollTop / previewMax : 0,
    editorRatio: editorMax > 0 ? scroller.scrollTop / editorMax : 0,
  };
});

async function expectSyncAt(page, fraction) {
  await page.evaluate((value) => {
    const preview = document.querySelector('#preview');
    const max = preview.scrollHeight - preview.clientHeight;
    preview.scrollTop = Math.floor(max * value);
  }, fraction);
  await expect.poll(async () => {
    const ratios = await readScrollRatios(page);
    if (!ratios) return 99;
    return Math.abs(ratios.previewRatio - fraction) <= 0.1
      && Math.abs(ratios.editorRatio - ratios.previewRatio) <= 0.15
      ? 0
      : 99;
  }, { timeout: 15000 }).toBe(0);
}

test('cached scroll metrics refresh after editor upgrade, async Mermaid render and theme changes', async ({ page }) => {
  test.setTimeout(90000);
  const state = wirePage(page);
  await grantClipboard(page);
  await page.route(/codemirror/i, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.continue();
  });
  await gotoApp(page);

  await openAppMenu(page);
  await page.locator('#sync-scroll-checkbox').check();
  await closeAppMenu(page);

  // Trigger the delayed editor upgrade, then verify scroll sync tracks the new adapter.
  await page.locator('#editor-input').click({ position: { x: 80, y: 30 } });
  await page.locator('.cm-editor').waitFor({ state: 'visible', timeout: 30000 });
  await expectSyncAt(page, 0.5);

  const doc = buildScrollDoc();
  await setEditorViaClipboard(page, doc);
  await expect(page.locator('#output h1')).toHaveText('Scroll Metrics Probe', { timeout: 30000 });
  await page.locator('#output .mermaid svg').first().waitFor({ state: 'visible', timeout: 30000 });
  await page.waitForTimeout(250);
  await expectSyncAt(page, 0.5);

  await openAppMenu(page);
  await page.locator('#theme-checkbox').check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await closeAppMenu(page);
  await expect.poll(() => page.evaluate(() => {
    const element = /** @type {HTMLElement | null} */ (document.querySelector('#output .mermaid'));
    return element ? element.dataset.mermaidRenderedTheme : null;
  }), { timeout: 30000 }).toBe('dark');
  await page.waitForTimeout(250);
  await expectSyncAt(page, 0.3);

  expect(state.errors).toEqual([]);
  expect(state.dialogs).toEqual([]);
});
