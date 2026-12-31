import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { applyTheme, isPreviewDark, setPreviewTheme } from '../src/theme-runtime.js';

function installThemeStyles() {
  const light = document.createElement('style');
  light.id = 'preview-theme-light';
  light.setAttribute('media', 'all');
  light.dataset.exportStyle = '';
  light.textContent = '.theme-light { color: #111; }';

  const dark = document.createElement('style');
  dark.id = 'preview-theme-dark';
  dark.setAttribute('media', 'not all');
  dark.dataset.exportStyle = '';
  dark.textContent = '.theme-dark { color: #222; }';

  document.head.append(light, dark);
  return { light, dark };
}

describe('theme runtime', () => {
  beforeEach(() => {
    document.head.innerHTML = '';
    document.documentElement.removeAttribute('data-theme');
  });

  afterEach(() => {
    document.head.innerHTML = '';
    document.documentElement.removeAttribute('data-theme');
  });

  it('setPreviewTheme toggles both theme style media attributes synchronously', () => {
    const { light, dark } = installThemeStyles();

    setPreviewTheme(true);
    expect(light.getAttribute('media')).toBe('not all');
    expect(dark.getAttribute('media')).toBe('all');
    expect(isPreviewDark()).toBe(true);

    setPreviewTheme(true);
    expect(light.getAttribute('media')).toBe('not all');
    expect(dark.getAttribute('media')).toBe('all');

    setPreviewTheme(false);
    expect(light.getAttribute('media')).toBe('all');
    expect(dark.getAttribute('media')).toBe('not all');
    expect(isPreviewDark()).toBe(false);
  });

  it('applyTheme sets data-theme and preview media idempotently', () => {
    const { light, dark } = installThemeStyles();

    applyTheme(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(light.getAttribute('media')).toBe('not all');
    expect(dark.getAttribute('media')).toBe('all');

    applyTheme(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(light.getAttribute('media')).toBe('not all');
    expect(dark.getAttribute('media')).toBe('all');

    applyTheme(false);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(light.getAttribute('media')).toBe('all');
    expect(dark.getAttribute('media')).toBe('not all');
  });

  it('tolerates missing theme styles', () => {
    expect(() => setPreviewTheme(true)).not.toThrow();
    expect(() => applyTheme(false)).not.toThrow();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(isPreviewDark()).toBe(false);
  });
});
