import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseDocument } from 'yaml';

const root = process.cwd();
const workflowsDir = join(root, '.github', 'workflows');
const jsonFiles = ['package.json', 'firebase.json'];
const errors = [];

function fail(file, message) {
    errors.push(`${file}: ${message}`);
}

function validateWorkflow(file) {
    const text = readFileSync(file, 'utf8');
    const doc = parseDocument(text, { prettyErrors: true });
    if (doc.errors.length > 0) {
        for (const err of doc.errors) {
            const line = err.linePos?.[0]?.line;
            fail(relative(root, file), line ? `line ${line}: ${err.message}` : err.message);
        }
        return;
    }
    const data = doc.toJS();
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
        fail(relative(root, file), 'workflow must be a YAML mapping');
        return;
    }
    const jobs = data.jobs;
    if (jobs === null || typeof jobs !== 'object' || Array.isArray(jobs)) {
        fail(relative(root, file), 'workflow must define a "jobs" mapping');
        return;
    }
    const jobNames = Object.keys(jobs);
    if (jobNames.length === 0) {
        fail(relative(root, file), '"jobs" mapping is empty');
        return;
    }
    for (const name of jobNames) {
        const job = jobs[name];
        const where = `job "${name}"`;
        if (job === null || typeof job !== 'object' || Array.isArray(job)) {
            fail(relative(root, file), `${where} must be a mapping`);
            continue;
        }
        if (job['runs-on'] === undefined || job['runs-on'] === null) {
            fail(relative(root, file), `${where} is missing "runs-on"`);
        }
        const hasSteps = Array.isArray(job.steps);
        const hasUses = typeof job.uses === 'string' && job.uses.length > 0;
        if (!hasSteps && !hasUses) {
            fail(relative(root, file), `${where} needs a "steps" array or a reusable workflow "uses"`);
        }
        if (hasSteps) {
            if (job.steps.length === 0) {
                fail(relative(root, file), `${where} has an empty "steps" array`);
            }
            job.steps.forEach((step, index) => {
                if (step === null || typeof step !== 'object' || Array.isArray(step)) {
                    fail(relative(root, file), `${where} step ${index + 1} must be a mapping`);
                    return;
                }
                if (typeof step.uses !== 'string' && typeof step.run !== 'string') {
                    fail(relative(root, file), `${where} step ${index + 1} needs "uses" or "run"`);
                }
            });
        }
    }
}

function validateJson(file) {
    try {
        JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
        fail(relative(root, file), `invalid JSON: ${err.message}`);
    }
}

let workflowFiles = [];
try {
    workflowFiles = readdirSync(workflowsDir)
        .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
        .sort();
} catch {
    fail('.github/workflows', 'directory not found');
}

for (const name of workflowFiles) {
    validateWorkflow(join(workflowsDir, name));
}
for (const name of jsonFiles) {
    validateJson(join(root, name));
}

if (errors.length > 0) {
    for (const error of errors) {
        console.error(`ERROR: ${error}`);
    }
    console.error(`YAML validation failed with ${errors.length} error(s)`);
    process.exit(1);
}

console.log(`Validated ${workflowFiles.length} workflow files`);
console.log(`Validated ${jsonFiles.length} JSON files`);
