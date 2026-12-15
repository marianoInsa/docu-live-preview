import { describe, expect, it } from 'vitest';
import { createMarkdownEngine } from '../../src/engine/index.js';
import { createBrowserDomAdapter } from '../../src/engine/dom.js';

describe('browser runtime', () => {
  it('creates a browser DOM adapter from global window and document', () => {
    const adapter = createBrowserDomAdapter();

    expect(adapter.window).toBe(window);
    expect(adapter.document).toBe(document);

    const parsed = adapter.parseHtml('<p>Hello</p>');
    expect(parsed.body.textContent).toBe('Hello');

    const purifier = adapter.createPurifier();
    const html = purifier.sanitize('<p onclick="evil()">Safe</p><script>bad()</script>');
    expect(html).toBe('<p>Safe</p>');
  });

  it('preserves Markdown render features through the browser adapter', () => {
    const engine = createMarkdownEngine();
    const { html, diagnostics } = engine.render([
      '# Title',
      '',
      '==highlight== :smile: $x^2$',
      '',
      '- [x] done',
      '',
      '> [!NOTE]',
      '> Body',
      '',
      '```mermaid',
      'graph TD',
      'A-->B',
      '```',
    ].join('\n'));

    expect(diagnostics).toEqual([]);
    expect(html).toContain('<h1 id="title">');
    expect(html).toContain('<mark>highlight</mark>');
    expect(html).toContain('class="emoji"');
    expect(html).toContain('class="katex"');
    expect(html).toContain('task-list-item-checkbox');
    expect(html).toContain('markdown-alert-note');
    expect(html).toContain('<pre class="mermaid">');
  });

  it('strips raw HTML styles for the github platform', () => {
    const engine = createMarkdownEngine();
    const docu = engine.render('<p style="text-align:center">hi</p>').html;
    const github = engine.render('<p style="text-align:center">hi</p>', { platform: 'github' }).html;

    expect(docu).toContain('style=');
    expect(github).not.toContain('style=');
    expect(github).toContain('<p>hi</p>');
  });

  it('converts HTML and lints Markdown through the engine', () => {
    const engine = createMarkdownEngine();

    expect(engine.htmlToMarkdown('<h1>Hi</h1><p><strong>bold</strong></p>')).toBe('# Hi\n\n**bold**\n');

    const results = engine.lint('# A\n\nText \n');
    expect(results.status).toBe('findings');
    expect(results.diagnostics.some((result) => result.ruleId === 'MD009')).toBe(true);
  });

  it('resolves validate with a validation result shape', async () => {
    const engine = createMarkdownEngine();
    const result = await engine.validate('# Hi');

    expect(typeof result.status).toBe('string');
    expect(Array.isArray(result.diagnostics)).toBe(true);
    expect(Array.isArray(result.checks)).toBe(true);
  });
});
