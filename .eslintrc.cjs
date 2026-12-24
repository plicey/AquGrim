module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2021: true
  },
  extends: ['eslint:recommended', 'prettier'],
  parserOptions: {
    ecmaVersion: 2021,
    sourceType: 'script'
  },
  ignorePatterns: ['node_modules/', 'dist/', 'work/', 'swf2png-master/', 'res/ruffle/'],
  rules: {
    'no-console': 'off',
    'no-unused-vars': ['warn', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }]
  },
  overrides: [
    {
      files: ['test/**/*.js'],
      globals: { test: 'readonly' }
    }
  ]
};
