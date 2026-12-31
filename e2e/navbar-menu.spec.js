import { test, expect } from '@playwright/test';
import { gotoApp, wirePage } from './helpers.js';

test('navbar shows menu, brand and GitHub while toolbar controls live in the hidden menu', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  const brand = page.locator('header .brand');
  const github = page.locator('#github a');
  const appMenu = page.locator('#app-menu');

  await expect(menuButton).toBeVisible();
  await expect(brand).toBeVisible();
  await expect(brand).toHaveText('Docu Live Preview');
  await expect(github).toBeVisible();
  await expect(appMenu).toBeHidden();
  await expect(page.locator('#open-button')).toBeHidden();
  await expect(page.locator('#theme-checkbox')).toBeHidden();

  const positions = await page.evaluate(() => {
    const rect = (selector) => {
      const box = document.querySelector(selector).getBoundingClientRect();
      return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
    };
    return {
      menu: rect('#menu-toggle-button'),
      brand: rect('header .brand'),
      github: rect('#github a'),
    };
  });

  expect(positions.menu.right).toBeLessThanOrEqual(positions.brand.left);
  expect(positions.brand.right).toBeLessThan(positions.github.left);
  expect(Math.abs(positions.menu.top - positions.brand.top)).toBeLessThan(12);
  expect(Math.abs(positions.brand.top - positions.github.top)).toBeLessThan(12);

  const controlsInMenu = await appMenu.evaluate((menu) => {
    const selectors = [
      '#open-button', '#save-button', '#clear-button', '#reset-button',
      '#copy-button', '#copy-preview-button', '#html-to-markdown-button', '#export-button',
      '#sync-scroll-checkbox', '#theme-checkbox', '#rtl-checkbox', '#github-markdown-checkbox',
      '#toggle-problems-button', '#preview-only-button', '#swap-layout-button',
    ];
    return selectors.every((selector) => Boolean(menu.querySelector(selector)));
  });
  expect(controlsInMenu).toBe(true);
  expect(state.errors).toEqual([]);
});

test('menu button opens and closes the menu and syncs aria state', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  const appMenu = page.locator('#app-menu');

  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toHaveAttribute('aria-label', 'Open menu');

  await menuButton.click();
  await expect(appMenu).toBeVisible();
  await expect(page.locator('#theme-checkbox')).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect(menuButton).toHaveAttribute('aria-label', 'Close menu');

  await menuButton.click();
  await expect(appMenu).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toHaveAttribute('aria-label', 'Open menu');
  expect(state.errors).toEqual([]);
});

test('Escape closes Export before closing the main menu', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  const appMenu = page.locator('#app-menu');
  const exportButton = page.locator('#export-button');
  const exportMenu = page.locator('#export-menu');

  await menuButton.click();
  await expect(appMenu).toBeVisible();
  await exportButton.click();
  await expect(exportMenu).toHaveClass(/open/);
  await expect(page.locator('#export-dropdown')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(exportMenu).not.toHaveClass(/open/);
  await expect(exportButton).toHaveAttribute('aria-expanded', 'false');
  await expect(exportButton).toBeFocused();
  await expect(appMenu).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');

  await page.keyboard.press('Escape');
  await expect(appMenu).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toBeFocused();
  expect(state.errors).toEqual([]);
});

test('closing the main menu resets the Export submenu', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  const exportButton = page.locator('#export-button');
  const exportMenu = page.locator('#export-menu');

  await menuButton.click();
  await exportButton.click();
  await expect(exportMenu).toHaveClass(/open/);

  await menuButton.click();
  await expect(page.locator('#app-menu')).toBeHidden();
  await expect(exportMenu).not.toHaveClass(/open/);
  await expect(exportButton).toHaveAttribute('aria-expanded', 'false');

  await menuButton.click();
  await expect(page.locator('#export-dropdown')).toBeHidden();
  expect(state.errors).toEqual([]);
});

test('clicking outside closes the menu', async ({ page }) => {
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  await menuButton.click();
  await expect(page.locator('#app-menu')).toBeVisible();

  await page.mouse.click(1000, 500);
  await expect(page.locator('#app-menu')).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  await expect(menuButton).toHaveAttribute('aria-label', 'Open menu');
  expect(state.errors).toEqual([]);
});

test('loads the popover polyfill when the native Popover API is missing', async ({ page }) => {
  await page.addInitScript(() => {
    delete HTMLElement.prototype.popover;
    /** @type {any} */ (window).__popoverMissingAtBoot = !Object.hasOwn(HTMLElement.prototype, 'popover');
  });
  const state = wirePage(page);
  await gotoApp(page);

  const menuButton = page.locator('#menu-toggle-button');
  const appMenu = page.locator('#app-menu');

  expect(await page.evaluate(() => /** @type {any} */ (window).__popoverMissingAtBoot)).toBe(true);

  await menuButton.click();
  await expect(appMenu).toBeVisible();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => appMenu.evaluate((el) => el.classList.contains(':popover-open'))).toBe(true);

  await menuButton.click();
  await expect(appMenu).toBeHidden();
  await expect(menuButton).toHaveAttribute('aria-expanded', 'false');
  expect(state.errors).toEqual([]);
});

test.describe('mobile navbar', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('keeps navbar in one row and fits the menu inside the viewport', async ({ page }) => {
    const state = wirePage(page);
    await gotoApp(page);

    const initial = await page.evaluate(() => {
      const rect = (selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      };
      return {
        innerWidth: window.innerWidth,
        header: rect('header'),
        menu: rect('#menu-toggle-button'),
        brand: rect('header .brand'),
        github: rect('#github a'),
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

    expect(initial.menu.left).toBeGreaterThanOrEqual(0);
    expect(initial.github.right).toBeLessThanOrEqual(initial.innerWidth + 1);
    expect(initial.menu.right).toBeLessThanOrEqual(initial.brand.left);
    expect(initial.brand.right).toBeLessThan(initial.github.left);
    expect(Math.abs(initial.menu.top - initial.brand.top)).toBeLessThan(12);
    expect(Math.abs(initial.brand.top - initial.github.top)).toBeLessThan(12);
    expect(initial.scrollWidth).toBeLessThanOrEqual(initial.innerWidth + 2);

    await page.locator('#menu-toggle-button').click();
    await expect(page.locator('#app-menu')).toBeVisible();

    const panelInfo = await page.evaluate(() => {
      const panel = document.querySelector('#app-menu');
      const panelRect = panel.getBoundingClientRect();
      const headerRect = document.querySelector('header').getBoundingClientRect();
      const controls = [
        '#open-button', '#save-button', '#clear-button', '#reset-button',
        '#copy-button', '#copy-preview-button', '#html-to-markdown-button', '#export-button',
        '#toggle-problems-button', '#preview-only-button', '#swap-layout-button',
        '#sync-scroll-checkbox', '#theme-checkbox', '#rtl-checkbox', '#github-markdown-checkbox',
      ].map((selector) => {
        const box = document.querySelector(selector).getBoundingClientRect();
        return { selector, left: box.left, right: box.right, top: box.top, bottom: box.bottom };
      });
      return {
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        panel: {
          left: panelRect.left,
          right: panelRect.right,
          top: panelRect.top,
          bottom: panelRect.bottom,
          overflowY: getComputedStyle(panel).overflowY,
        },
        headerBottom: headerRect.bottom,
        controls,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

    expect(panelInfo.panel.left).toBeGreaterThanOrEqual(0);
    expect(panelInfo.panel.right).toBeLessThanOrEqual(panelInfo.innerWidth + 1);
    expect(panelInfo.panel.top).toBeGreaterThanOrEqual(panelInfo.headerBottom - 1);
    expect(panelInfo.panel.bottom).toBeLessThanOrEqual(panelInfo.innerHeight + 1);
    expect(panelInfo.panel.overflowY).toBe('auto');
    expect(panelInfo.scrollWidth).toBeLessThanOrEqual(panelInfo.innerWidth + 2);
    for (const control of panelInfo.controls) {
      expect(control.left, control.selector).toBeGreaterThanOrEqual(panelInfo.panel.left - 1);
      expect(control.right, control.selector).toBeLessThanOrEqual(panelInfo.panel.right + 1);
      expect(control.top, control.selector).toBeGreaterThanOrEqual(panelInfo.panel.top - 1);
      expect(control.bottom, control.selector).toBeLessThanOrEqual(panelInfo.panel.bottom + 1);
    }

    await page.locator('#export-button').click();
    await expect(page.locator('#export-dropdown')).toBeVisible();
    const exportItems = await page.evaluate(() => {
      const panelRect = document.querySelector('#app-menu').getBoundingClientRect();
      return Array.from(document.querySelectorAll('#export-dropdown .export-item')).map((item) => {
        const box = item.getBoundingClientRect();
        return {
          id: item.id,
          left: box.left,
          right: box.right,
          top: box.top,
          bottom: box.bottom,
          panelLeft: panelRect.left,
          panelRight: panelRect.right,
          panelTop: panelRect.top,
          panelBottom: panelRect.bottom,
        };
      });
    });
    expect(exportItems).toHaveLength(3);
    for (const item of exportItems) {
      expect(item.left, item.id).toBeGreaterThanOrEqual(item.panelLeft - 1);
      expect(item.right, item.id).toBeLessThanOrEqual(item.panelRight + 1);
      expect(item.top, item.id).toBeGreaterThanOrEqual(item.panelTop - 1);
      expect(item.bottom, item.id).toBeLessThanOrEqual(item.panelBottom + 1);
    }
    expect(state.errors).toEqual([]);
  });
});
