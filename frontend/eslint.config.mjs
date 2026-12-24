import parser from '@typescript-eslint/parser';
export default [{
  files: ['src/**/*.ts'],
  languageOptions: { parser, ecmaVersion: 2022, sourceType: 'module' },
  rules: {
    'no-debugger': 'error', 'no-dupe-keys': 'error', 'no-duplicate-case': 'error',
    'no-func-assign': 'error', 'no-unreachable': 'error', 'no-unsafe-finally': 'error',
    'no-eval': 'error', 'no-implied-eval': 'error', 'no-new-func': 'error',
    'no-constant-binary-expression': 'error', 'no-self-assign': 'error', 'no-sparse-arrays': 'error'
  }
}];
