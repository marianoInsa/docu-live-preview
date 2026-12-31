import { describe, expect, it } from 'vitest';
import {
  captureMermaidSnapshots,
  getSnapshotMermaidSvg,
  mermaidSnapshotKey,
} from '../src/default-snapshot.js';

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
