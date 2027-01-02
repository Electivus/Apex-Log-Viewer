import path from 'node:path';
import { fileURLToPath } from 'node:url';

import typescriptEslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import eslintConfigPrettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

import { PROJECTS } from './scripts/check-types.mjs';

const tsconfigRootDir = path.dirname(fileURLToPath(import.meta.url));
const untranslatedWebviewText =
  'Text a user reads comes from the webview messages: add the key with its English and pt-BR text to Messages in packages/webview/src/i18n.ts (or its table under packages/webview/src/i18n/) and render it from t.';
const untranslatedHostText =
  "Text a user reads goes through localize('<key>', '<English text>', ...args) from apps/vscode-extension/src/host/utils/localize.ts. Add its pt-BR text to ptBrByLegacyKey in scripts/gen-l10n.cjs, then run pnpm run l10n:write.";
const untranslatedValue = '/^(Literal|TemplateLiteral|BinaryExpression)$/';
const runtimeGlobals = Object.fromEntries(
  [...Object.getOwnPropertyNames(globalThis), 'require', 'module', 'exports', '__dirname', '__filename'].map(name => [
    name,
    'readonly'
  ])
);
// ESLint applies only the last `no-restricted-syntax` that matches a file, so every block that sets it starts from these.
const repoWideSyntax = [
  {
    selector:
      "CallExpression[callee.property.name='test'][callee.object.regex.pattern=/true/i]:has(MemberExpression[object.property.name='env'], MemberExpression[object.name='env'])",
    message:
      "Read an on/off environment variable with envFlag(name, env) from scripts/env-flag.js. A hand-written pattern such as /^1|true$/ also matches '10' and 'xtrue'."
  },
  // A test may assert the cmd.exe line that cross-spawn builds, so a match inside an assertion is allowed.
  ...[
    "MemberExpression:matches([property.name=/^comspec$/i], [property.value=/^comspec$/i]):not(AssignmentExpression > .left, UnaryExpression[operator='delete'] > .argument)",
    'Literal[value=/^cmd(\\.exe)?(\\s+\\/.*)?$/i]',
    'ArrayExpression > Literal[value=/^\\/[ck]$/i]'
  ].map(selector => ({
    selector: `${selector}:not(CallExpression[callee.object.name='assert'] *, CallExpression[callee.property.name=/^to(Be|Equal|StrictEqual|Contain|Match|Have|Throw)/] *)`,
    message:
      "Start a Windows program with cross-spawn (`require('cross-spawn')`, `.sync` or `._parse`; `execFileImpl` in the extension host). It runs a .cmd or .bat shim through cmd.exe with the program and every argument escaped, and runs an .exe such as `where` with no shell. A hand-built `cmd.exe /d /s /c` line splits paths with spaces, lets cmd.exe act on & | % ^, and /s strips its quotes."
  })),
  ...[
    "LogicalExpression[operator='??'][right.value=0][left.name=/^(code|status|exitCode)$/]",
    "LogicalExpression[operator='??'][right.value=0][left.property.name=/^(code|status|exitCode)$/]:not([left.object.name='process'])"
  ].map(selector => ({
    selector,
    message:
      'A child process that a signal ends has a null exit code and status, and `?? 0` reports it as a success. Treat null as a failure (`?? 1`, or `status !== 0`) or report the signal.'
  }))
];
const restrictSyntax = (...entries) => ({ 'no-restricted-syntax': ['error', ...repoWideSyntax, ...entries] });
const untranslatedHostSyntax = [
  `CallExpression[callee.property.name=/^show(Information|Warning|Error)Message$/][arguments.0.type=${untranslatedValue}]`,
  `CallExpression[callee.property.name=/^(withProgress|showQuickPick|showInputBox)$/] Property[key.name=/^(title|placeHolder|prompt)$/][value.type=${untranslatedValue}]`
].map(selector => ({ selector, message: untranslatedHostText }));
const editorWebviewOwner = 'apps/vscode-extension/src/host/utils/editorTabs.ts';

export default [
  {
    ignores: [
      'plugins/**',
      // Kept as it is in the repository it was copied from. Its SOURCE.md names the commit.
      '.agents/skills/statechart/**',
      'apps/vscode-extension/src/test/fixtures/eslintTypeAware.fixture.ts'
    ]
  },
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: { parser: tsParser, ecmaVersion: 'latest', sourceType: 'module' }
  },
  {
    files: ['**/*.{js,cjs}'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'commonjs', globals: runtimeGlobals }
  },
  {
    files: ['**/*.mjs', 'packages/sf-plugin/**/*.js'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: runtimeGlobals }
  },
  {
    files: ['**/*.{js,cjs,mjs}'],
    rules: {
      'no-undef': 'error',
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' }
      ]
    }
  },
  {
    // check-types fails on a tracked TypeScript file that none of PROJECTS includes, so every file here has its types.
    files: ['**/*.{ts,tsx,mts,cts}'],
    plugins: {
      '@typescript-eslint': typescriptEslint
    },
    languageOptions: {
      parserOptions: {
        project: PROJECTS,
        tsconfigRootDir
      }
    },
    rules: {
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          // node:test's test() returns a promise that the runner awaits.
          allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'it', 'describe', 'suite'] }]
        }
      ],
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/naming-convention': [
        'warn',
        {
          selector: 'import',
          format: ['camelCase', 'PascalCase']
        }
      ],
      curly: 'warn',
      eqeqeq: 'warn',
      'no-throw-literal': 'warn'
    }
  },
  {
    // Only these two: the plugin's recommended preset also turns on the React Compiler rules.
    files: ['packages/webview/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error'
    }
  },
  {
    files: ['packages/core/src/**/*.ts', 'apps/vscode-extension/src/**/*.ts'],
    ignores: ['apps/vscode-extension/src/test/**', 'apps/vscode-extension/src/node-test/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@salesforce/core',
              message:
                'Only the sf CLI reads and writes Salesforce auth. Get sessions through the OrgAuthSource of @alv/core.'
            }
          ],
          patterns: [{ group: ['@salesforce/core/*'], message: 'Only the sf CLI reads and writes Salesforce auth.' }]
        }
      ]
    }
  },
  {
    files: ['**/*.{js,cjs,mjs,ts,tsx,mts,cts}'],
    rules: restrictSyntax()
  },
  {
    files: ['packages/webview/src/**/*.tsx'],
    ignores: ['packages/webview/src/__tests__/**'],
    rules: restrictSyntax(
      ...[
        'JSXText[value=/[A-Za-z]{2,}/]',
        'JSXElement > JSXExpressionContainer > Literal[value=/[A-Za-z]{2,}/]',
        'JSXAttribute[name.name=/^(title|aria-label|placeholder|alt|label)$/] > Literal[value=/[A-Za-z]{2,}/]'
      ].map(selector => ({ selector, message: untranslatedWebviewText }))
    )
  },
  {
    files: ['apps/vscode-extension/src/**/*.ts'],
    ignores: ['apps/vscode-extension/src/test/**', 'apps/vscode-extension/src/node-test/**', editorWebviewOwner],
    rules: restrictSyntax(...untranslatedHostSyntax, {
      selector: "MemberExpression[property.name='createWebviewPanel']",
      message: `Open an editor webview with createEditorWebviewPanel from ${editorWebviewOwner}. Its list of editor webviews is what closes the tabs an earlier extension host left.`
    })
  },
  {
    files: [editorWebviewOwner],
    rules: restrictSyntax(...untranslatedHostSyntax)
  },
  // Disable rules that conflict with Prettier formatting
  eslintConfigPrettier
];
