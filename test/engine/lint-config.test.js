import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_LINT_CONFIG, lintMarkdown } from '../../src/engine/lint.js';
import { createMarkdownEngine } from '../../src/engine/index.js';

const repoRoot = process.cwd();
const cli2Bin = join(repoRoot, 'node_modules', 'markdownlint-cli2', 'markdownlint-cli2-bin.mjs');
const LONG_LINE = `# Title\n\n${'word '.repeat(40).trim()}\n`;
const RAW_HTML = '# Title\n\n<div>raw</div>\n';
const TRAILING_SPACES = '# Title\n\nText \n';

function readCanonicalConfig() {
  return JSON.parse(readFileSync(join(repoRoot, 'markdownlint.config.json'), 'utf8'));
}

function lintWithCli2(markdown, { config = '.markdownlint-cli2.jsonc' } = {}) {
  return spawnSync(
    process.execPath,
    [cli2Bin, ...(config ? ['--config', config] : []), '-'],
    { cwd: repoRoot, encoding: 'utf8', input: markdown },
  );
}

function ruleIds(result) {
  return result.diagnostics.map((diagnostic) => diagnostic.ruleId);
}

describe('shared lint configuration', () => {
  it('defines the canonical root config with MD013 and MD033 disabled', () => {
    expect(readCanonicalConfig()).toEqual({
      default: true,
      MD013: false,
      MD033: false,
    });
  });

  it('exports the canonical config as the frozen app default', () => {
    expect(DEFAULT_LINT_CONFIG).toEqual(readCanonicalConfig());
    expect(Object.isFrozen(DEFAULT_LINT_CONFIG)).toBe(true);
  });

  it('app disables long-line and raw HTML rules by default', () => {
    const engine = createMarkdownEngine();

    expect(ruleIds(engine.lint(LONG_LINE))).not.toContain('MD013');
    expect(ruleIds(engine.lint(RAW_HTML))).not.toContain('MD033');
    expect(ruleIds(engine.lint(TRAILING_SPACES))).toContain('MD009');
  });

  it('merges per-call config shallowly over defaults without mutating either object', () => {
    const engine = createMarkdownEngine();
    const beforeDefault = { ...DEFAULT_LINT_CONFIG };
    const override = { MD012: false };
    const beforeOverride = { ...override };

    const markdown = `# Title\n\n\n\n${'word '.repeat(40).trim()} \n<div>raw</div>\n`;
    const ids = ruleIds(engine.lint(markdown, { config: override }));

    expect(ids).not.toContain('MD012');
    expect(ids).not.toContain('MD013');
    expect(ids).not.toContain('MD033');
    expect(ids).toContain('MD009');
    expect(override).toEqual(beforeOverride);
    expect(DEFAULT_LINT_CONFIG).toEqual(beforeDefault);
  });

  it('reports MD013 when a call overrides it back on', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint(LONG_LINE, { config: { MD013: true } });

    expect(result.status).toBe('findings');
    expect(ruleIds(result)).toContain('MD013');
  });

  it('applies severity overrides while retaining canonical defaults', () => {
    const engine = createMarkdownEngine();
    const result = engine.lint(`# Title\n\n# Second\n\n${'word '.repeat(40).trim()}\n`, {
      config: { MD025: { severity: 'warning' } },
    });

    const md025 = result.diagnostics.find((diagnostic) => diagnostic.ruleId === 'MD025');
    expect(md025).toBeDefined();
    expect(md025.severity).toBe('warning');
    expect(ruleIds(result)).not.toContain('MD013');
  });

  it('still rejects non-object override configs', () => {
    const result = lintMarkdown('# Title\n', { config: ['default'] });

    expect(result.status).toBe('failed');
    expect(result.error).toMatchObject({
      code: 'INVALID_CONFIG',
      details: { key: 'config', value: ['default'] },
    });
  });

  it('keeps markdownlint-cli2 on the canonical config and ignores fixtures only', () => {
    const cli2Config = readFileSync(join(repoRoot, '.markdownlint-cli2.jsonc'), 'utf8');

    expect(cli2Config).toMatch(/"extends"\s*:\s*"\.\/markdownlint\.config\.json"/);
    expect(cli2Config).toMatch(/"gitignore"\s*:\s*true/);
    expect(cli2Config).toMatch(/"ignores"\s*:\s*\[\s*"e2e\/fixtures\/\*\*"\s*\]/);
    expect(cli2Config).not.toMatch(/"MD013"\s*:/);
    expect(cli2Config).not.toMatch(/"MD033"\s*:/);
  });

  it('app and markdownlint-cli2 agree on long lines, raw HTML and trailing spaces', () => {
    const engine = createMarkdownEngine();

    for (const markdown of [LONG_LINE, RAW_HTML]) {
      const cli = lintWithCli2(markdown);
      expect(cli.status, cli.stderr).toBe(0);
      expect(cli.stdout).toContain('0 issues');
      expect(engine.lint(markdown).diagnostics).toEqual([]);
    }

    const cliTrailing = lintWithCli2(TRAILING_SPACES);
    expect(cliTrailing.status).toBe(1);
    expect(`${cliTrailing.stdout}${cliTrailing.stderr}`).toContain('MD009');
    expect(ruleIds(engine.lint(TRAILING_SPACES))).toContain('MD009');
  }, 30000);

  it('loads the shared config and applies overrides when Node imports the engine directly', () => {
    const entryUrl = pathToFileURL(join(repoRoot, 'src', 'engine', 'lint.js')).href;
    const script = [
      `import { DEFAULT_LINT_CONFIG, lintMarkdown } from ${JSON.stringify(entryUrl)};`,
      "const longLine = '# Title\\n\\n' + 'word '.repeat(40).trim() + '\\n';",
      "const byDefault = lintMarkdown(longLine);",
      "const overridden = lintMarkdown(longLine, { config: { MD013: true } });",
      "if (DEFAULT_LINT_CONFIG.MD013 !== false || DEFAULT_LINT_CONFIG.MD033 !== false) process.exit(1);",
      "if (byDefault.diagnostics.some((d) => d.ruleId === 'MD013')) process.exit(2);",
      "if (!overridden.diagnostics.some((d) => d.ruleId === 'MD013')) process.exit(3);",
      "console.log('node-config-ok');",
    ].join('\n');

    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
      cwd: repoRoot,
      encoding: 'utf8',
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain('node-config-ok');
  });

  it('runs lint:md over all repository Markdown', () => {
    const packageJson = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));

    expect(packageJson.scripts['lint:md']).toBe('markdownlint-cli2 "**/*.md"');
  });
});
