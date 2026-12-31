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
    ['empty stored docs index', { storage: { 'com.doculivepreview:docs_index': '[]' } }],
    ['stored last state', { storage: { 'com.doculivepreview:last_state': '{}' } }],
    ['doc hash', { hash: '#doc=abc123' }],
    ['share hash', { hash: '#md=compressed' }],
  ])('hides the snapshot and leaves the textarea empty for %s', (_label, options) => {
    expectHidden(runBoot(options));
  });

  it('shows the snapshot when the stored active document is still the default text', () => {
    const result = runBoot({
      theme: 'dark',
      storage: {
        'com.doculivepreview:docs_index': JSON.stringify([
          { id: 'abc123', title: 'Default document' },
        ]),
        'com.doculivepreview:active_doc': JSON.stringify('abc123'),
        'com.doculivepreview:doc_abc123': JSON.stringify('# Default text'),
      },
    });
    expect(result.output.getAttribute('data-snapshot')).toBe('default');
    expect(result.output.querySelector('h1')?.textContent).toBe('Dark snapshot');
    expect(result.textarea.value).toBe('# Default text');
  });

  it('shows the snapshot for a #doc hash when that stored document is the default text', () => {
    const result = runBoot({
      hash: '#doc=abc123',
      storage: {
        'com.doculivepreview:docs_index': JSON.stringify([
          { id: 'abc123', title: 'Default document' },
        ]),
        'com.doculivepreview:active_doc': JSON.stringify('abc123'),
        'com.doculivepreview:doc_abc123': JSON.stringify('# Default text'),
      },
    });
    expect(result.output.getAttribute('data-snapshot')).toBe('default');
    expect(result.textarea.value).toBe('# Default text');
  });

  it.each([
    ['edited active document', {
      docs_index: JSON.stringify([{ id: 'abc123' }, { id: 'def456' }]),
      active_doc: JSON.stringify('def456'),
      doc_abc123: JSON.stringify('# Default text'),
      doc_def456: JSON.stringify('# Edited text'),
    }],
    ['missing active content', {
      docs_index: JSON.stringify([{ id: 'abc123' }]),
      active_doc: JSON.stringify('abc123'),
    }],
    ['malformed stored index', {
      docs_index: 'not-json',
    }],
    ['index with a null entry before an edited document', {
      docs_index: JSON.stringify([null, { id: 'edited', title: 'Edited' }]),
      doc_edited: JSON.stringify('# Edited text'),
    }],
    ['index with an entry missing an id before an edited document', {
      docs_index: JSON.stringify([{ title: 'Broken' }, { id: 'edited', title: 'Edited' }]),
      doc_edited: JSON.stringify('# Edited text'),
    }],
  ])('hides the snapshot for %s', (_label, entries) => {
    const storage = Object.fromEntries(
      Object.entries(entries).map(([key, value]) => [`com.doculivepreview:${key}`, value]),
    );
    expectHidden(runBoot({ storage }));
  });

  it.each([
    ['unknown #doc hash', '#doc=missing', '# Default text'],
    ['edited #doc hash document', '#doc=abc123', '# Edited text'],
  ])('hides the snapshot for %s', (_label, hash, content) => {
    const storage = {
      'com.doculivepreview:docs_index': JSON.stringify([{ id: 'abc123' }]),
      'com.doculivepreview:active_doc': JSON.stringify('abc123'),
      'com.doculivepreview:doc_abc123': JSON.stringify(content),
    };
    expectHidden(runBoot({ hash, storage }));
  });

  it('hides the snapshot and leaves the textarea empty when storage throws', () => {
    expectHidden(runBoot({ blockStorage: true }));
  });
});
