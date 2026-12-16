import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { verifyGitHubRemote } from '../src/engine/github-remote.js';

const fixturesPath = resolve('test/fixtures/github-golden.json');
const snapshotPath = resolve('test/fixtures/github-golden.snapshot.json');
const reportPath = resolve('github-golden-report.json');
const update = process.argv.includes('--update');
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || undefined;
const context = process.env.GITHUB_REPOSITORY || undefined;

const fixtures = JSON.parse(readFileSync(fixturesPath, 'utf8'));
const results = [];
let failed = false;

for (const fixture of fixtures) {
  const result = await verifyGitHubRemote(fixture.markdown, { token, context });
  results.push({
    name: fixture.name,
    status: result.status,
    diagnostics: result.diagnostics.map((item) => item.ruleId),
    error: result.error?.code,
  });
  if (result.status === 'failed') failed = true;
}

const report = JSON.stringify(results, null, 2);
writeFileSync(reportPath, `${report}\n`);

if (failed) {
  console.error(report);
  console.error('GitHub golden run failed; snapshot was not modified.');
  process.exit(1);
}

if (update) {
  writeFileSync(snapshotPath, `${report}\n`);
  console.log(`Updated ${snapshotPath}`);
  process.exit(0);
}

let snapshot;
try {
  snapshot = readFileSync(snapshotPath, 'utf8').trim();
} catch {
  console.error('Missing GitHub golden snapshot. Run with --update to create it.');
  process.exit(1);
}

if (snapshot !== report) {
  console.error('GitHub golden report changed:');
  console.error(report);
  process.exit(1);
}

console.log('GitHub golden snapshot matches.');
