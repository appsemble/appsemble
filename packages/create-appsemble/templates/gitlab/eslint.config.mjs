import { define, typechecking } from '@remcohaszing/eslint';

export default define([
  ...typechecking,
  {
    rules: {
      '@typescript-eslint/no-misused-promises': 'off',
      'import-x/consistent-type-specifier-style': 'off',
      'jsdoc/require-jsdoc': 'off',
      'no-restricted-syntax': 'off',
    },
  },
]);
