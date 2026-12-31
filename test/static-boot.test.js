import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const bootSource = readFileSync(resolve(process.cwd(), 'scripts/static-boot.js'), 'utf8');

function runBoot({ hash = '', theme = 'light', storage = {}, blockStorage = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="output"></div>
    <textarea id="editor-input"></textarea>
    <template id="default-preview-light"><h1>Light snapshot</h1></template>
    <template id="default-preview-dark"><h1>Dark snapshot</h1></template>
    <script id="default-document-data" type="application/json">${JSON.stringify({
      text: '# Default text',
      sourceHash: 'hash',
    })}</script>
  </body></html>`, {
    url: `http://localhost/${hash}`,
    runScripts: 'outside-only',
  });

  const { window } = dom;
  window.document.documentElement.dataset.theme = theme;
  for (const [key, value] of Object.entries(storage)) {
    window.localStorage.setItem(key, value);
  }
  if (blockStorage) {
    window.Storage.prototype.getItem = () => {
      throw new Error('storage blocked');
    };
  }
  window.eval(bootSource);

  return {
    output: window.document.getElementById('output'),
    textarea: window.document.getElementById('editor-input'),
  };
}

function expectHidden({ output, textarea }) {
  expect(output.getAttribute('data-snapshot')).toBeNull();
  expect(output.children).toHaveLength(0);
  expect(textarea.value).toBe('');
}

describe('static boot guard', () => {
  it('shows the light snapshot and fills the textarea for a fresh default page', () => {
    const result = runBoot();
    expect(result.output.getAttribute('data-snapshot')).toBe('default');
    expect(result.output.querySelector('h1')?.textContent).toBe('Light snapshot');
    expect(result.textarea.value).toBe('# Default text');
  });

  it('selects the dark template when the boot theme is dark', () => {
    const result = runBoot({ theme: 'dark' });
    expect(result.output.getAttribute('data-snapshot')).toBe('default');
    expect(result.output.querySelector('h1')?.textContent).toBe('Dark snapshot');
    expect(result.textarea.value).toBe('# Default text');
  });

  it('still shows the snapshot for a non-document hash', () => {
    const result = runBoot({ hash: '#some-heading' });
    expect(result.output.getAttribute('data-snapshot')).toBe('default');
    expect(result.textarea.value).toBe('# Default text');
  });

  it.each([
    ['stored docs index', { storage: { 'com.doculivepreview:docs_index': '[]' } }],
    ['stored last state', { storage: { 'com.doculivepreview:last_state': '{}' } }],
    ['doc hash', { hash: '#doc=abc123' }],
    ['share hash', { hash: '#md=compressed' }],
  ])('hides the snapshot and leaves the textarea empty for %s', (_label, options) => {
    expectHidden(runBoot(options));
  });

  it('hides the snapshot and leaves the textarea empty when storage throws', () => {
    expectHidden(runBoot({ blockStorage: true }));
  });
});
