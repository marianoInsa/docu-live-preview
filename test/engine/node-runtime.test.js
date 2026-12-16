// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';

function captureError(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

describe('Node runtime', () => {
  it('keeps browser globals undefined before and after loading the Node engine', async () => {
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');

    const { createNodeEngine } = await import('../../src/engine/node.js');
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');

    const engine = createNodeEngine();
    expect(typeof globalThis.window).toBe('undefined');
    expect(typeof globalThis.document).toBe('undefined');
    expect(typeof globalThis.DOMParser).toBe('undefined');
    expect(typeof engine.render).toBe('function');
    expect(typeof engine.lint).toBe('function');
    expect(typeof engine.validate).toBe('function');
    expect(typeof engine.htmlToMarkdown).toBe('function');
  }, 15000);

  it('renders Markdown and sanitizes HTML under Node', async () => {
    const { createNodeEngine } = await import('../../src/engine/node.js');
    const engine = createNodeEngine();
    const { html, diagnostics } = engine.render(
      '# Title\n\n<script>globalThis.__pwned = true</script>\n\n'
        + '[go](#title) <img src=x onerror=alert(1)>\n\n**bold**',
    );

    expect(diagnostics).toEqual([]);
    expect(html).toContain('<h1 id="title">');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('onerror');
    expect(globalThis.__pwned).toBeUndefined();
  });

  it('converts HTML to Markdown in Node without touching global DOMParser', async () => {
    const { createNodeEngine } = await import('../../src/engine/node.js');
    const engine = createNodeEngine();

    expect(globalThis.DOMParser).toBeUndefined();
    const markdown = engine.htmlToMarkdown('<h1>Hi</h1><p>Hello <strong>world</strong></p>');
    expect(markdown).toBe('# Hi\n\nHello **world**\n');
    expect(globalThis.DOMParser).toBeUndefined();
  });

  it('lints Markdown under Node using engine lint config', async () => {
    const { createNodeEngine } = await import('../../src/engine/node.js');
    const engine = createNodeEngine();
    const results = engine.lint('# A\n\nText \n');

    expect(results.id).toBe('markdownlint');
    expect(results.status).toBe('findings');
    expect(results.diagnostics.some((result) => result.ruleId === 'MD009')).toBe(true);

    const custom = createNodeEngine({ lintConfig: { default: true, MD009: false } });
    expect(custom.lint('# A\n\nText \n').diagnostics.some((result) => result.ruleId === 'MD009'))
      .toBe(false);
  });

  it('installs the sanitizer hook once across repeated renders', async () => {
    const { createMarkdownEngine } = await import('../../src/engine/index.js');
    const { JSDOM } = await import('jsdom');
    const DOMPurify = (await import('dompurify')).default;

    const jsdom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' });
    const { window } = jsdom;
    const purifier = DOMPurify(window);
    let addHookCalls = 0;
    const originalAddHook = purifier.addHook;
    purifier.addHook = function addHookSpy(...args) {
      addHookCalls += 1;
      return originalAddHook.apply(this, args);
    };

    const adapter = {
      window,
      document: window.document,
      parseHtml(html) {
        return new window.DOMParser().parseFromString(html, 'text/html');
      },
      createPurifier() {
        return purifier;
      },
    };
    const engine = createMarkdownEngine({ dom: adapter });

    expect(engine.render('# One').html).toContain('id="one"');
    expect(engine.render('# Two').html).toContain('id="two"');
    expect(engine.render('# Title').html).toContain('id="title"');
    expect(addHookCalls).toBe(1);
  });

  it('returns DOM_UNAVAILABLE without a DOM runtime while lint still works', async () => {
    const { createMarkdownEngine } = await import('../../src/engine/index.js');
    const engine = createMarkdownEngine();

    const results = engine.lint('# A\n\nText \n');
    expect(results.diagnostics.some((result) => result.ruleId === 'MD009')).toBe(true);

    const renderError = captureError(() => engine.render('# Hi'));
    expect(renderError).toBeInstanceOf(Error);
    expect(renderError).toMatchObject({ code: 'DOM_UNAVAILABLE' });

    const convertError = captureError(() => engine.htmlToMarkdown('<p>Hi</p>'));
    expect(convertError).toBeInstanceOf(Error);
    expect(convertError).toMatchObject({ code: 'DOM_UNAVAILABLE' });
  });

  it('resolves validate with a validation result shape', async () => {
    const { createNodeEngine } = await import('../../src/engine/node.js');
    const engine = createNodeEngine();
    const result = await engine.validate('# Hi');

    expect(typeof result.status).toBe('string');
    expect(Array.isArray(result.diagnostics)).toBe(true);
    expect(Array.isArray(result.checks)).toBe(true);
  });

  it('imports the Node engine directly in a real Node process', () => {
    const entryUrl = new URL('../../src/engine/node.js', import.meta.url).href;
    const script = [
      `import { createNodeEngine } from ${JSON.stringify(entryUrl)};`,
      "const { html } = createNodeEngine().render('# Smoke');",
      "if (!html.includes('id=\"smoke\"')) { console.error(html); process.exit(1); }",
      "console.log('smoke-ok');",
    ].join('\n');

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      encoding: 'utf8',
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('smoke-ok');
  });
});
