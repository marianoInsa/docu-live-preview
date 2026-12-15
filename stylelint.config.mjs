/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard'],
  ignoreFiles: ['public/css/github-markdown-*.css'],
  rules: {
    // Logical rule order is intentional; reordering can change the cascade.
    'no-descending-specificity': null,
    // page-break-* declarations are intentional fallbacks alongside break-*.
    'property-no-deprecated': null,
    // Print overrides must match camelCase variables from github-markdown-css.
    'custom-property-pattern': null,
  },
};
