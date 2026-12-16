// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';

describe('large document performance', () => {
  it('renders, validates and checks a large document without quadratic work', () => {
    const nodeEntry = new URL('../../src/engine/node.js', import.meta.url).href;
    const mermaidEntry = new URL('../../src/engine/mermaid.js', import.meta.url).href;
    const script = [
      `import { createNodeEngine } from ${JSON.stringify(nodeEntry)};`,
      `import { checkMermaid } from ${JSON.stringify(mermaidEntry)};`,
      'function largeDoc(chars) {',
      "  const paragraph = 'Paragraph line with a few words and $x^2$ math.\\n\\n';",
      '  const body = paragraph.repeat(Math.ceil(chars / paragraph.length)).trimEnd();',
      '  return `# Large Document\\n\\n${body}\\n`;',
      '}',
      'const engine = createNodeEngine();',
      'const doc = largeDoc(125000);',
      'if (doc.length < 125000) throw new Error("document too short");',
      'const renderStart = performance.now();',
      'const rendered = engine.render(doc);',
      'const renderMs = performance.now() - renderStart;',
      'if (rendered.diagnostics.length !== 0) throw new Error("render diagnostics");',
      'const validateStart = performance.now();',
      'const validated = await engine.validate(doc);',
      'const validateMs = performance.now() - validateStart;',
      'if (validated.status !== "complete" || validated.diagnostics.length !== 0) {',
      '  throw new Error("validate failed: " + JSON.stringify(validated));',
      '}',
      'const mermaidStart = performance.now();',
      'const mermaid = await checkMermaid(doc);',
      'const mermaidMs = performance.now() - mermaidStart;',
      'if (mermaid.status !== "passed") throw new Error("mermaid failed");',
      'console.log(JSON.stringify({ renderMs, validateMs, mermaidMs }));',
    ].join('\n');

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      encoding: 'utf8',
      timeout: 55000,
    });

    expect(result.status, result.stderr).toBe(0);
    const timings = JSON.parse(result.stdout.trim().split('\n').pop());
    expect(timings.renderMs).toBeLessThan(8000);
    expect(timings.validateMs).toBeLessThan(9000);
    expect(timings.mermaidMs).toBeLessThan(1000);
  }, 60000);
});
