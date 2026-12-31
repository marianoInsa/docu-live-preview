import { beforeEach, describe, expect, it } from 'vitest';
import {
  SNAPSHOT_TEMPLATE_IDS,
  activateDefaultSnapshot,
  captureMermaidSnapshots,
  clearDefaultSnapshot,
  ensureDefaultSnapshot,
  getDefaultSnapshotTemplate,
  getSnapshotMermaidSvg,
  isDefaultSnapshotActive,
  mermaidSnapshotKey,
} from '../src/default-snapshot.js';

describe('default snapshot templates', () => {
  /** @type {Document} */
  let doc;
  beforeEach(() => {
    doc = /** @type {any} */ (document.implementation.createHTMLDocument('test'));
    const light = doc.createElement('template');
    light.id = 'default-preview-light';
    light.content.appendChild(doc.createElement('h1'));
    const dark = doc.createElement('template');
    dark.id = 'default-preview-dark';
    dark.content.appendChild(doc.createElement('h2'));
    doc.body.append(light, dark);
  });

  it('exposes the light and dark template ids', () => {
    expect(SNAPSHOT_TEMPLATE_IDS).toEqual({ light: 'default-preview-light', dark: 'default-preview-dark' });
  });

  it('resolves the matching template for a theme', () => {
    expect(getDefaultSnapshotTemplate('light', doc).id).toBe('default-preview-light');
    expect(getDefaultSnapshotTemplate('dark', doc).id).toBe('default-preview-dark');
    expect(getDefaultSnapshotTemplate('banana', doc).id).toBe('default-preview-light');
  });

  it('returns null when the template is missing or is not a template element', () => {
    expect(getDefaultSnapshotTemplate('dark', document.implementation.createHTMLDocument('empty'))).toBeNull();
    doc.getElementById('default-preview-dark').remove();
    expect(getDefaultSnapshotTemplate('dark', doc)).toBeNull();
    const div = doc.createElement('div');
    div.id = 'default-preview-dark';
    doc.body.replaceChild(div, doc.getElementById('default-preview-light'));
    expect(getDefaultSnapshotTemplate('dark', doc)).toBeNull();
  });

  it('activates a template by replacing output children and setting the dataset marker', () => {
    const output = doc.createElement('div');
    output.innerHTML = '<p>stale</p>';
    const activated = activateDefaultSnapshot(output, 'dark', doc);

    expect(activated).toBe(true);
    expect(output.dataset.snapshot).toBe('default');
    expect(output.querySelector('h2')).not.toBeNull();
    expect(output.querySelector('h1')).toBeNull();
    expect(isDefaultSnapshotActive(output)).toBe(true);
  });

  it('returns false and leaves the output untouched when the template is missing or empty', () => {
    const output = doc.createElement('div');
    output.innerHTML = '<p>keep</p>';

    expect(activateDefaultSnapshot(output, 'dark', document.implementation.createHTMLDocument('empty'))).toBe(false);
    expect(output.innerHTML).toBe('<p>keep</p>');
    expect(output.dataset.snapshot).toBeUndefined();

    const empty = doc.createElement('template');
    empty.id = 'default-preview-dark';
    doc.getElementById('default-preview-dark').replaceWith(empty);
    expect(activateDefaultSnapshot(output, 'dark', doc)).toBe(false);
    expect(output.dataset.snapshot).toBeUndefined();
  });

  it('clear removes only the dataset marker, never the children', () => {
    const output = doc.createElement('div');
    output.innerHTML = '<p>content</p>';
    output.dataset.snapshot = 'default';

    clearDefaultSnapshot(output);

    expect(output.dataset.snapshot).toBeUndefined();
    expect(output.innerHTML).toBe('<p>content</p>');
    expect(isDefaultSnapshotActive(output)).toBe(false);
  });

  it('isDefaultSnapshotActive tolerates null', () => {
    expect(isDefaultSnapshotActive(null)).toBe(false);
  });

  it('ensureDefaultSnapshot reuses an active snapshot for the same theme without touching it', () => {
    const output = doc.createElement('div');
    output.innerHTML = '<p>current</p>';
    output.dataset.snapshot = 'default';
    doc.getElementById('default-preview-light').remove();

    expect(ensureDefaultSnapshot(output, 'light', 'light', doc)).toBe(true);
    expect(output.innerHTML).toBe('<p>current</p>');
    expect(isDefaultSnapshotActive(output)).toBe(true);
  });

  it('ensureDefaultSnapshot activates the requested template when inactive or theme differs', () => {
    const output = doc.createElement('div');

    expect(ensureDefaultSnapshot(output, 'light', null, doc)).toBe(true);
    expect(output.querySelector('h1')).not.toBeNull();
    expect(ensureDefaultSnapshot(output, 'dark', 'light', doc)).toBe(true);
    expect(output.querySelector('h2')).not.toBeNull();
    expect(isDefaultSnapshotActive(output)).toBe(true);
  });

  it('ensureDefaultSnapshot returns false when activation is needed but the template is missing or empty', () => {
    const output = doc.createElement('div');
    output.innerHTML = '<p>keep</p>';
    doc.getElementById('default-preview-dark').remove();

    expect(ensureDefaultSnapshot(output, 'dark', 'light', doc)).toBe(false);
    expect(output.innerHTML).toBe('<p>keep</p>');
    expect(isDefaultSnapshotActive(output)).toBe(false);
    expect(ensureDefaultSnapshot(null, 'light', 'light', doc)).toBe(false);
  });
});

describe('mermaid snapshot cache', () => {
  it('captures prerendered SVG keyed by rendered theme and source', () => {
    const root = document.createElement('div');
    root.innerHTML = '<pre class="mermaid" data-mermaid-prerendered="true" data-mermaid-source="graph TD" data-mermaid-rendered-theme="default"><svg><g id="diagram"></g></svg></pre>';
    const cache = new Map();

    captureMermaidSnapshots(cache, root, 'default');

    expect(mermaidSnapshotKey('default', 'graph TD')).toBe('default\u0000graph TD');
    expect(cache.get('default\u0000graph TD')).toBe('<svg><g id="diagram"></g></svg>');
    expect(getSnapshotMermaidSvg(cache, 'graph TD', 'default')).toBe('<svg><g id="diagram"></g></svg>');
    expect(getSnapshotMermaidSvg(cache, 'graph TD', 'dark')).toBeNull();
    expect(getSnapshotMermaidSvg(cache, 'graph LR', 'default')).toBeNull();
  });

  it('uses the resolved rendered theme as the cache key per theme', () => {
    const root = document.createElement('div');
    root.innerHTML = '<pre class="mermaid" data-mermaid-prerendered="true" data-mermaid-source="graph TD"><svg></svg></pre>';
    const cache = new Map();

    captureMermaidSnapshots(cache, root, 'dark');

    expect(cache.get('dark\u0000graph TD')).toBe('<svg></svg>');
    expect(cache.get('default\u0000graph TD')).toBeUndefined();
  });

  it('skips elements that were not prerendered or have no SVG', () => {
    const root = document.createElement('div');
    root.innerHTML = [
      '<pre class="mermaid" data-mermaid-source="graph TD"><svg></svg></pre>',
      '<pre class="mermaid" data-mermaid-prerendered="true" data-mermaid-source="graph LR"></pre>',
    ].join('');
    const cache = new Map();

    captureMermaidSnapshots(cache, root, 'default');

    expect(cache.size).toBe(0);
  });
});
