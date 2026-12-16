// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { compileMarkdown } from '../../src/engine/render.js';

describe('DOM-free compile', () => {
  it('compiles GitHub platform diagnostics without browser globals', () => {
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');

    const markdown = [
      '==highlight==',
      '',
      '<p style="color:red">styled</p>',
      '',
      '<script>"<p style="color:blue">"</script>',
      '',
      '<!-- <p style="color:green"> -->',
      '',
      '<p title="style=x">plain</p>',
    ].join('\n');
    const compiled = compileMarkdown(markdown, { platform: 'github' });

    expect(compiled.diagnostics.map((item) => item.ruleId)).toEqual([
      'platform/github/highlight-unsupported',
      'platform/github/raw-html-style-stripped',
    ]);
    expect(compiled.rawHtml).not.toContain('style="color:red"');
    expect(compiled.rawHtml).toContain('title="style=x"');
    expect(typeof globalThis.window).toBe('undefined');
  });

  it('matches sanitized output shape when composed with an adapter', () => {
    const compiled = compileMarkdown('# A\n\n$x^2$');
    expect(compiled.rawHtml).toContain('class="katex"');
    expect(compiled.headingIds).toEqual(['a']);
  });
});
