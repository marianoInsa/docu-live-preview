// @vitest-environment node
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const nodeEntry = new URL('../../src/engine/node.js', import.meta.url).href;

describe('node mermaid lifecycle', () => {
  it('allows the process to exit after validation without calling close()', async () => {
    const script = [
      `const { createNodeEngine } = await import(${JSON.stringify(nodeEntry)});`,
      "const engine = createNodeEngine();",
      "const result = await engine.validate('```mermaid\\ngraph TD\\nA-->B\\n```\\n');",
      "if (result.status !== 'complete') process.exit(2);",
    ].join('\n');

    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    const code = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('validation kept process alive'));
      }, 25000);
      child.on('exit', (exitCode) => {
        clearTimeout(timer);
        resolve(exitCode);
      });
      child.on('error', reject);
    });

    expect(stderr).toBe('');
    expect(code).toBe(0);
  }, 30000);
});
