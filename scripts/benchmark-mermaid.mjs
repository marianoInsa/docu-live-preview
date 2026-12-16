import { availableParallelism, cpus } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createNodeEngine } from '../src/engine/node.js';

const DIAGRAMS = [
  'graph TD\nA-->B',
  'classDiagram\nclass Animal\nAnimal : +int age',
  'gantt\ntitle Plan\ntask :a1, 2020-01-01, 30d',
  'mindmap\n  root((mindmap))\n    Origins\n    Research',
];

function documentFor(index) {
  return `# Doc ${index}\n\n\`\`\`mermaid\n${DIAGRAMS[index % DIAGRAMS.length]}\n\`\`\`\n`;
}

async function measure(fn) {
  const start = performance.now();
  const result = await fn();
  return { ms: Math.round((performance.now() - start) * 10) / 10, result };
}

async function runConcurrent(engines, count) {
  const pending = [];
  for (let index = 0; index < count; index += 1) {
    const engine = engines[index % engines.length];
    pending.push(engine.validate(documentFor(index), { file: `doc-${index}.md` }));
  }
  return Promise.all(pending);
}

async function main() {
  const engines = [createNodeEngine()];
  try {
    const cold = await measure(() => engines[0].validate(documentFor(0), { file: 'cold.md' }));

    // Fill and warm the worker pool before steady-state measurements.
    await runConcurrent(engines, availableParallelism());
    await runConcurrent(engines, 8);
    const warmSingle = await measure(() => engines[0].validate(documentFor(1), { file: 'single.md' }));
    const concurrentSingle = await measure(() => runConcurrent(engines, 8));

    engines.push(createNodeEngine(), createNodeEngine(), createNodeEngine());
    // Warm the extra engines' pools once.
    await runConcurrent(engines, 4);
    const concurrentMulti = await measure(() => runConcurrent(engines, 8));

    const all = [cold, warmSingle, concurrentSingle, concurrentMulti];
    const statuses = all.flatMap((entry) => entry.result).map((result) => result.status);
    if (statuses.some((status) => status !== 'complete')) {
      throw new Error(`Benchmark validation failed: ${JSON.stringify(statuses)}`);
    }

    console.log(JSON.stringify({
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      cpus: cpus().length,
      availableParallelism: availableParallelism(),
      coldSingleMs: cold.ms,
      warmSingleMs: warmSingle.ms,
      concurrentSingleEngine: { count: 8, wallMs: concurrentSingle.ms },
      concurrentMultipleEngines: { engines: 4, count: 8, wallMs: concurrentMulti.ms },
      rssMB: Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10,
    }, null, 2));
  } finally {
    await Promise.all(engines.map((engine) => (
      typeof engine.close === 'function' ? engine.close() : undefined
    )));
  }
}

await main();
