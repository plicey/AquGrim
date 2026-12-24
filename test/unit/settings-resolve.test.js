const assert = require('assert');
const { resolveOption } = require('../../res/platform/settings-resolve.js');

test('resolveOption prefers top-level settings over plugins[id]', () => {
  const settings = {
    customUrl: 'https://top.example/swf',
    plugins: {
      'grimlite-parity': {
        customUrl: 'https://nested.example/swf',
        grimliteBank: 'Alt+B'
      }
    }
  };
  assert.strictEqual(resolveOption(settings, 'customUrl', 'grimlite-parity'), 'https://top.example/swf');
  assert.strictEqual(resolveOption(settings, 'grimliteBank', 'grimlite-parity'), 'Alt+B');
});

test('resolveOption falls back to nested plugin options when top-level missing', () => {
  const settings = {
    plugins: {
      'sample-plugin': {
        theme: 'dark'
      }
    }
  };
  assert.strictEqual(resolveOption(settings, 'theme', 'sample-plugin'), 'dark');
  assert.strictEqual(resolveOption(settings, 'theme', 'other-plugin'), undefined);
  assert.strictEqual(resolveOption(settings, 'missing', 'sample-plugin'), undefined);
});

test('resolveOption treats explicit top-level undefined as a win', () => {
  const settings = {
    customUrl: undefined,
    plugins: {
      'grimlite-parity': {
        customUrl: 'https://nested.example/swf'
      }
    }
  };
  assert.strictEqual(resolveOption(settings, 'customUrl', 'grimlite-parity'), undefined);
});

test('resolveOption tolerates null or non-object settings', () => {
  assert.strictEqual(resolveOption(null, 'x', 'p'), undefined);
  assert.strictEqual(resolveOption(undefined, 'x', 'p'), undefined);
  assert.strictEqual(resolveOption('bad', 'x', 'p'), undefined);
});
