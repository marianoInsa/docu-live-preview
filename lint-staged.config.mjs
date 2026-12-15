export default {
  '*.js': 'eslint --max-warnings=0',
  '*.css': 'stylelint --max-warnings=0 --allow-empty-input',
  '*.md': 'markdownlint-cli2',
  '*.{yml,yaml}': 'node scripts/validate-yaml.mjs',
};
