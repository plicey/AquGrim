const assert = require('assert');
const fs = require('fs');
const path = require('path');

const platform = require('../../res/platform');

test('settings registry exposes adopted plugin sections and fields', () => {
  platform.settingsRegistry.clear();
  platform.settingsRegistry.adoptHostState(
    {
      settingsSections: [
        {
          id: 'sample-account',
          title: 'Sample Account',
          titleKey: 'account',
          order: 10,
          fields: [
            { key: 'sampleText', type: 'text' },
            { key: 'sampleFlag', type: 'boolean' }
          ]
        }
      ]
    },
    { id: 'grimlite-parity', name: 'AquGrim' }
  );

  const layout = platform.settingsRegistry.buildSettingsLayout();
  assert.strictEqual(layout.plugin.id, 'grimlite-parity');
  assert.strictEqual(layout.pluginSections.length, 1);
  assert.strictEqual(layout.pluginSections[0].id, 'sample-account');
  const keys = layout.pluginSections[0].fields.map((f) => f.key);
  assert.deepStrictEqual(keys, ['sampleText', 'sampleFlag']);
});

test('settings registry has no built-in sections: empty means empty', () => {
  platform.settingsRegistry.clear();
  const layout = platform.settingsRegistry.buildSettingsLayout();
  assert.deepStrictEqual(layout.pluginSections, []);
});

test('Settings UI uses tabs and plugin section rendering', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../res/features/settings/settings.html'), 'utf8');
  const preload = fs.readFileSync(path.join(__dirname, '../../res/features/settings/preload_settings.js'), 'utf8');
  assert.ok(html.indexOf('data-tab="general"') !== -1);
  assert.ok(html.indexOf('data-tab="plugin"') !== -1);
  assert.ok(html.indexOf('data-tab="keybinds"') !== -1);
  assert.ok(html.indexOf('panel-general') !== -1);
  assert.ok(html.indexOf('buildPluginSectionsPanel') !== -1);
  assert.ok(html.indexOf('PLATFORM_OPTION_TYPES') !== -1);
  assert.ok(preload.indexOf('getSettingsLayout') !== -1);
});

test('platform locales include settings tab strings and generic SWF copy', () => {
  ['en-US', 'pt-BR'].forEach((code) => {
    const messages = require('../../res/po/' + code + '.js').settingsMessages;
    assert.ok(messages.tabGeneral);
    assert.ok(messages.tabKeybinds);
    assert.ok(messages.pluginSettingsEmpty);
    assert.ok(messages.customSwfHeading);
    assert.ok(messages.customSwfHint);
    assert.ok(messages.customSwfInactiveLabel);
    assert.ok(messages.heading.indexOf('Keybind') === -1);
    assert.ok(messages.descriptionKeybinds);
    assert.ok(messages.descriptionGeneral);
  });
});

test('Settings header description switches per tab', () => {
  const html = fs.readFileSync(path.join(__dirname, '../../res/features/settings/settings.html'), 'utf8');
  assert.ok(html.indexOf('descriptionForTab') !== -1);
  assert.ok(html.indexOf('setActiveTab') !== -1);
  assert.ok(html.indexOf('descriptionKeybinds') !== -1);
});
