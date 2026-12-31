import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { computeSnapshotInputs } from '../scripts/prerender-default.mjs';

const GOLDEN_HASH = '8ca636a1ecc4caf2311ef82a522d43b24c7835ad1e82a518f1657bbe194576c5';
const snapshot = JSON.parse(
  readFileSync(resolve(process.cwd(), 'src/generated/default-preview.json'), 'utf8'),
);

describe('default preview snapshot', () => {
  it('is versioned and tied to the sample and engine versions', () => {
    expect(snapshot.version).toBe(1);
    expect(snapshot.sourceHash).toBe(GOLDEN_HASH);
    expect(snapshot.inputs).toEqual(computeSnapshotInputs());
    expect(snapshot.inputs.layout).toBe('dagre');
  });

  it.each(['lightHtml', 'darkHtml'])('%s contains rendered math, mermaid and no active content', (key) => {
    const html = snapshot[key];
    expect(html).toContain('class="katex');
    expect(html).toContain('<svg');
    expect(html).toContain('data-mermaid-rendered-theme');
    expect(html).toContain('data-mermaid-source');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror=');
  });
});
