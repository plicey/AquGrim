const assert = require('assert');
const { createDispatcher, PLATFORM_RESERVED } = require('../../res/platform/keybind-dispatcher.js');

test('keybind dispatcher runs platform reserved before plugin', () => {
  const calls = [];
  const d = createDispatcher({
    platformActions: {
      settings: function () {
        calls.push('platform-settings');
      },
      fullscreen: function () {
        calls.push('platform-fullscreen');
      }
    },
    pluginBindings: [
      {
        id: 'settings',
        action: function () {
          calls.push('plugin-settings');
        }
      },
      {
        id: 'grimliteBank',
        action: function () {
          calls.push('plugin-bank');
        }
      }
    ]
  });
  d.run('settings');
  d.run('grimliteBank');
  d.run('fullscreen');
  assert.deepStrictEqual(calls, ['platform-settings', 'plugin-bank', 'platform-fullscreen']);
  assert.ok(PLATFORM_RESERVED.settings);
  assert.ok(d.listPluginIds().indexOf('grimliteBank') !== -1);
  assert.ok(d.listPluginIds().indexOf('settings') === -1);
});

test('keybindings.js uses internal runtime bindings when present', () => {
  const fs = require('fs');
  const path = require('path');
  const { PLATFORM_RESERVED_KEYBIND_IDS } = require('../../res/platform/keybind-dispatcher.js');
  const src = fs.readFileSync(path.join(__dirname, '../../res/keybindings.js'), 'utf8');
  assert.ok(src.indexOf('runtime.listKeybindBindings') !== -1);
  assert.ok(src.indexOf('activeDispatcher') !== -1);
  assert.strictEqual(src.indexOf('pluginRuntime'), -1);
  assert.strictEqual(PLATFORM_RESERVED_KEYBIND_IDS.settings, true);
  assert.strictEqual(PLATFORM_RESERVED.settings, true);
});
