import { fileURLToPath } from 'node:url';

import { includeIgnoreFile } from '@eslint/compat';
import remcohaszing from '@remcohaszing/eslint';
import typescriptEslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import vitest from '@vitest/eslint-plugin';
import { defineConfig } from 'eslint/config';
import formatjs from 'eslint-plugin-formatjs';
import appsemble from '@appsemble/eslint-plugin';
import { BasicAnnotationsReader } from 'ts-json-schema-generator';
import playwright from 'eslint-plugin-playwright';
import prettier from 'eslint-plugin-prettier';

import { preact, react, web } from './configs/index.js';
import jsxA11y from './configs/jsx-a11y.js';

import globals from 'globals';

const testStatement = {
  selector:
    'ExpressionStatement[expression.callee.name=/^(afterAll|afterEach|beforeAll|beforeEach|describe|it|test)$/]',
};

export default defineConfig([
  includeIgnoreFile(fileURLToPath(new URL('../../.gitignore', import.meta.url))),
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: {
          impliedStrict: true,
        },
      },
      globals: {
        ...globals.browser,
        ...globals.node,
        ...globals.es2022,
      },
    },
  },
  {
    extends: [remcohaszing],

    plugins: {
      prettier,
    },

    rules: {
      'prettier/prettier': 'error',
      'unicorn/no-unnecessary-slice-end': 'off',
      'unicorn/prefer-global-this': 'off',
      'perfectionist/sort-imports': 'off',
      'perfectionist/sort-jsx-props': 'off',
      'perfectionist/sort-objects': 'off',
      'perfectionist/sort-union-types': 'off',
      'perfectionist/sort-exports': 'off',
      'import-x/consistent-type-specifier-style': 'off',
      'no-restricted-syntax': 'off',
      '@stylistic/padding-line-between-statements': 'off',
      '@stylistic/max-len': 'off',
      '@stylistic/multiline-comment-style': 'off',
      '@stylistic/quotes': 'off',
      '@typescript-eslint/class-methods-use-this': 'off',
      '@typescript-eslint/no-unsafe-function-type': 'off',
      '@typescript-eslint/no-useless-constructor': 'off',
      '@typescript-eslint/no-wrapper-object-types': 'off',
      'logical-assignment-operators': 'off',
      'n/exports-style': 'off',
      'no-empty-pattern': 'off',
      'no-unassigned-vars': 'off',
      'no-unused-expressions': 'off',
      'no-useless-assignment': 'off',
      'perfectionist/sort-array-includes': 'off',
      'perfectionist/sort-classes': 'off',
      'perfectionist/sort-intersection-types': 'off',
      'perfectionist/sort-maps': 'off',
      'perfectionist/sort-named-exports': 'off',
      'perfectionist/sort-named-imports': 'off',
      'unicorn/no-instanceof-builtins': 'off',
      'unicorn/no-useless-error-capture-stack-trace': 'off',
      'unicorn/prefer-import-meta-properties': 'off',
      'unicorn/prefer-math-min-max': 'off',
      'unicorn/prefer-node-protocol': 'off',
      'unicorn/require-module-specifiers': 'off',
      'unicorn/no-useless-undefined': 'error',

      // Turn off in favor of import-x/no-extraneous-dependencies
      'n/no-extraneous-import': 'off',

      '@typescript-eslint/no-invalid-void-type': 'error',

      // A wrap indent on @example would flatten the nesting of the example code, such as YAML.
      'jsdoc/check-line-alignment': [
        'error',
        'never',
        {
          wrapIndent: '  ',
          tags: ['callback', 'param', 'property', 'returns', 'template', 'throws', 'todo', 'typedef'],
        },
      ],
    },
  },

  /**
   * Global configs
   */
  {
    plugins: {
      formatjs,
      vitest,
      appsemble,
    },

    settings: {
      node: {
        convertPath: {
          '**/*.ts': ['(.+)\\.ts$', '$1.js'],
        },
      },
    },

    rules: {
      'appsemble/enforce-index-decorator': 'error',
      'jsdoc/require-jsdoc': 'off',

      'jsdoc/check-tag-names': [
        'error',
        {
          // Custom Appsemble JSDoc tags the CLI block builder reads into a block's parameter schema
          // (see `extraTags` in packages/cli/lib/config.ts): GUI-editor metadata and the
          // language-component identity declaration.
          definedTags: [
            ...BasicAnnotationsReader.textTags,
            ...BasicAnnotationsReader.jsonTags,
            'x-appsemble-gui',
            'x-appsemble-language-component',
          ],
        },
      ],

      'n/prefer-global/process': 'off',
      'unicorn/consistent-destructuring': 'off',
      'unicorn/expiring-todo-comments': 'off',
      'unicorn/no-unsafe-regex': 'off',
      'unicorn/prefer-spread': 'off',

      'unicorn/no-useless-undefined': 'error',
      'no-param-reassign': [
        'error',
        {
          props: true,
          // Koa context.
          ignorePropertyModificationsFor: ['ctx'],
        },
      ],

      'no-constant-condition': ['error', { checkLoops: 'all' }],
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],

    rules: {
      'appsemble/enforce-index-decorator': 'error',
    },
  },
  {
    files: ['**/*.ts', '**/*.tsx'],

    plugins: {
      '@typescript-eslint': typescriptEslint,
    },

    languageOptions: {
      parser: tsParser,
    },

    rules: {
      '@typescript-eslint/no-restricted-types': [
        'error',
        {
          types: {
            'JSX.Element': 'Use ReactNode for React contexts and VNode for Preact contexts',

            ReactElement: {
              fixWith: 'ReactNode',
              message: 'Use ReactNode instead',
            },
          },
        },
      ],

      '@typescript-eslint/no-explicit-any': 'off',

      '@typescript-eslint/no-shadow': [
        'error',
        {
          hoist: 'functions',
        },
      ],

      '@typescript-eslint/no-namespace': 'error',

      'unicorn/prefer-array-flat': 'off',
    },
  },
  {
    files: ['**/__fixtures__/**'],

    rules: {
      'import-x/no-extraneous-dependencies': 'off',
      'n/no-extraneous-import': 'off',
    },
  },
  {
    files: ['**/*.md/*.js', '**/*.md/*.ts', '**/*.md/*.tsx'],

    rules: {
      'no-undef': 'off',
      'import-x/no-extraneous-dependencies': 'off',
      'n/no-extraneous-import': 'off',
      'prettier/prettier': 'off',
    },
  },
  {
    files: ['**/*.jsx', '**/*.tsx'],

    extends: [jsxA11y],
  },
  {
    files: ['**/*.test.*'],

    rules: {
      'vitest/consistent-test-it': [
        'error',
        {
          fn: 'it',
          withinDescribe: 'it',
        },
      ],

      'vitest/expect-expect': 'error',
      'vitest/no-alias-methods': 'error',
      'vitest/no-commented-out-tests': 'error',
      'vitest/no-conditional-expect': 'error',
      'vitest/no-disabled-tests': 'error',
      'vitest/no-done-callback': 'error',
      'vitest/no-focused-tests': 'error',
      'vitest/no-identical-title': 'error',
      'vitest/no-interpolation-in-snapshots': 'error',
      'vitest/no-mocks-import': 'error',

      'vitest/no-restricted-matchers': [
        'error',
        {
          resolves: 'Use expect(await) instead',
          'not.toHaveBeenCalledWith': 'Use not.toHaveBeenCalled() instead',
          'toBeFalsy()': 'Use toBe(false) instead.',
          'toBeTruthy()': 'Use toBe(true) instead.',
        },
      ],

      'vitest/no-standalone-expect': 'error',
      'vitest/no-test-return-statement': 'error',
      'vitest/prefer-called-with': 'error',
      'vitest/prefer-comparison-matcher': 'error',
      'vitest/prefer-each': 'error',
      'vitest/prefer-equality-matcher': 'error',
      'vitest/prefer-hooks-in-order': 'error',
      'vitest/prefer-hooks-on-top': 'error',
      'vitest/prefer-spy-on': 'error',
      'vitest/prefer-strict-equal': 'error',
      'vitest/prefer-to-be': 'error',
      'vitest/prefer-to-contain': 'error',
      'vitest/prefer-to-have-length': 'error',
      'vitest/prefer-todo': 'error',
      'vitest/require-to-throw-message': 'error',
      'vitest/valid-describe-callback': 'error',
      'vitest/valid-expect': 'error',
      'vitest/valid-title': 'error',
      '@stylistic/padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: testStatement, next: '*' },
        { blankLine: 'always', prev: '*', next: testStatement },
      ],
    },
  },

  /**
   * Package configs
   */
  {
    files: ['packages/app/**', 'packages/app/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [react, web],

    rules: {
      'formatjs/enforce-id': [
        'error',
        { idInterpolationPattern: 'app.[sha512:contenthash:base64:6]' },
      ],
      'react/prop-types': 'off',
      'unicorn/prefer-node-protocol': 'off',
    },
  },
  {
    files: ['packages/block-interaction-tests/vitest.setup.ts', 'blocks/list/vitest.setup.ts'],

    rules: {
      'no-useless-constructor': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      'class-methods-use-this': 'off',
    },
  },
  {
    files: ['packages/create-appsemble/templates/**'],

    rules: {
      'import-x/no-extraneous-dependencies': 'off',
    },
  },
  {
    plugins: { playwright },

    files: ['packages/e2e/**'],

    rules: {
      'playwright/no-standalone-expect': 'off',
      'playwright/no-conditional-in-test': 'off',
    },
  },
  {
    files: ['packages/preact/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['packages/preact-components/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
      'react/sort-comp': 'off',
    },
  },
  {
    files: ['packages/react-components/**', 'packages/react-components/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [react, web],

    rules: {
      'n/no-published-import': 'off',
      'formatjs/enforce-id': [
        'error',
        { idInterpolationPattern: 'react-components.[sha512:contenthash:base64:6]' },
      ],
      'formatjs/enforce-message-types': ['error', { generateTypes: true }],
      'react/prop-types': 'off',
      'react/require-default-props': 'off',
    },
  },
  {
    files: ['packages/scripts/**'],

    rules: {
      'no-console': 'off',
    },
  },
  {
    files: ['packages/server/migrations/**/*'],

    rules: {
      '@typescript-eslint/naming-convention': 'off',
    },
  },
  {
    files: ['packages/service-worker/**'],

    extends: [web],

    rules: {
      'n/no-published-import': 'off',
    },
  },
  {
    files: ['packages/service-worker/**/*.test.ts'],

    rules: {
      // The Response class of service-worker-mock has no static json method.
      'unicorn/prefer-response-static-json': 'off',
    },
  },
  {
    files: ['packages/studio/**', 'packages/studio/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [react, web],

    rules: {
      'formatjs/enforce-id': [
        'error',
        { idInterpolationPattern: 'studio.[sha512:contenthash:base64:6]' },
      ],
      'formatjs/enforce-message-types': ['error', { generateTypes: true }],
      'react/prop-types': 'off',
      'react/require-default-props': 'off',
    },
  },
  {
    files: ['packages/web-utils/**'],

    extends: [web],
  },
  {
    files: [
      'packages/server/utils/payments/stripe/**',
      'packages/utils/api/paths/payments/**',
      'packages/utils/api/paths/apps/appId/payments/**',
    ],

    rules: {
      '@typescript-eslint/naming-convention': 'off',
    },
  },

  /**
   * Block configs
   */
  {
    files: ['blocks/action-button/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/audio/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/button-list/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/cards/src/**'],

    extends: [web],

    rules: {
      'react/forbid-dom-props': 'off',
    },
  },
  {
    files: ['blocks/chart/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/control-buttons/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
      'react/no-unknown-property': 'off',
    },
  },
  {
    files: ['blocks/data-loader/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/data-notifier/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/detail-viewer/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/feed/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/filter/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/form/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/html/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/list/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/map/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/markdown/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/openai/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/paginator/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/stateful/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/stats/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/table/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
  {
    files: ['blocks/tiles/src/**'],

    extends: [web],

    rules: {
      'react/forbid-dom-props': 'off',
    },
  },
  {
    files: ['blocks/timer/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/video/src/**'],

    extends: [web],
  },
  {
    files: ['blocks/wordcloud/src/**/*.{js,mjs,cjs,jsx,mjsx,ts,tsx,mtsx}'],

    extends: [web, preact],

    rules: {
      'react/prop-types': 'off',
    },
  },
]);
