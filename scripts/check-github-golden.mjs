import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { verifyGitHubRemote } from '../src/engine/github-remote.js';

const fixturesPath = resolve('test/fixtures/github-golden.json');
const snapshotPath = resolve('test/fixtures/github-golden.snapshot.json');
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

if (update) {
  writeFileSync(snapshotPath, `${report}\n`);
  console.log(`Updated ${snapshotPath}`);
} else {
  let snapshot = null;
  try {
    snapshot = readFileSync(snapshotPath, 'utf8').trim();
  } catch {
    // First run: print the report so it can be reviewed and stored with --update.
  }
  if (snapshot === null) {
    console.log(report);
    console.error('No snapshot found. Review the report and rerun with --update to store it.');
  } else if (snapshot !== report) {
    console.error('GitHub golden report changed:');
    console.error(report);
    process.exit(1);
  } else {
    console.log('GitHub golden snapshot matches.');
  }
}

if (failed) process.exit(1);
