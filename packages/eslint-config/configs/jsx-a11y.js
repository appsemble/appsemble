import { fixupPluginRules } from '@eslint/compat';
import jsxA11y from 'eslint-plugin-jsx-a11y-x';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import { defineConfig } from 'eslint/config';

import rules from '../rules/jsx-a11y.js';
import { getReactRules } from '../utils/getReactRules.js';

export default defineConfig([
  {
    plugins: {
      react: fixupPluginRules(react),
      'react-hooks': reactHooks,
      'jsx-a11y-x': jsxA11y,
    },
    settings: {
      react: {
        version: '999',
        pragma: undefined,
      },
    },
    languageOptions: {
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    rules: {
      ...rules,
      ...getReactRules('jsx'),
    },
  },
]);
