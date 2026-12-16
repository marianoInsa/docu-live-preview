import { describe, expect, it } from 'vitest';
import { defaultSchema } from 'hast-util-sanitize';
import { createMarkdownEngine } from '../../src/engine/index.js';

describe('GitHub parity references', () => {
  it('uses the GitHub allowlist reference for stripped raw HTML styles', () => {
    const engine = createMarkdownEngine();
    const { html, diagnostics } = engine.render('<span style="color:red">x</span>', {
      platform: 'github',
    });
    expect(html).not.toContain('style=');
    expect(defaultSchema.attributes['*'] || []).not.toContain('style');
    expect(diagnostics).toEqual([expect.objectContaining({
      ruleId: 'platform/github/raw-html-style-stripped',
      certainty: 'exact',
    })]);
  });

  it('exposes versioned coverage metadata on validation results', async () => {
    const engine = createMarkdownEngine();
    const result = await engine.validate('# Title\n\nText', { platform: 'github' });
    expect(result.schemaVersion).toBe(1);
    expect(result.coverage.performedChecks).toEqual([
      'markdownlint',
      'math',
      'mermaid',
      'platform',
    ]);
    expect(result.coverage.uncheckedFeatures).toContain('remote-github-render');
  });
});
