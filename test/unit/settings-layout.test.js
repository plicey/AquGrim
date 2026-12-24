const assert = require('assert');
const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '../..');

test('Settings UI uses General and Keybinds tabs without a plugin tab', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  const preload = fs.readFileSync(path.join(repoRoot, 'res/features/settings/preload_settings.js'), 'utf8');
  assert.ok(html.indexOf('data-tab="general"') !== -1);
  assert.ok(html.indexOf('data-tab="keybinds"') !== -1);
  assert.strictEqual(html.indexOf('data-tab="plugin"'), -1);
  assert.strictEqual(html.indexOf('panel-plugin'), -1);
  assert.ok(html.indexOf('panel-general') !== -1);
  assert.strictEqual(html.indexOf('buildPluginSectionsPanel'), -1);
  assert.ok(html.indexOf('PLATFORM_OPTION_TYPES') !== -1);
  assert.strictEqual(preload.indexOf('getSettingsLayout'), -1);
  assert.strictEqual(preload.indexOf('getPluginSettings'), -1);
});

test('platform locales keep the remaining settings tabs and generic SWF copy', () => {
  ['en-US', 'pt-BR'].forEach((code) => {
    const messages = require(path.join(repoRoot, 'res/po', code + '.js')).settingsMessages;
    assert.ok(messages.tabGeneral);
    assert.ok(messages.tabKeybinds);
    assert.strictEqual(messages.pluginSettingsEmpty, undefined);
    assert.ok(messages.customSwfHeading);
    assert.ok(messages.customSwfHint);
    assert.ok(messages.customSwfInactiveLabel);
    assert.ok(messages.heading.indexOf('Keybind') === -1);
    assert.ok(messages.descriptionKeybinds);
    assert.ok(messages.descriptionGeneral);
  });
});

test('Settings header description switches per tab', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  assert.ok(html.indexOf('descriptionForTab') !== -1);
  assert.ok(html.indexOf('setActiveTab') !== -1);
  assert.ok(html.indexOf('descriptionKeybinds') !== -1);
});

test('Settings keybinds tab builds its groups and rows from visible ids', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  assert.ok(html.indexOf('function buildKeybindPanels(visibleIds)') !== -1);
  assert.ok(html.indexOf('appendNodes(keybindsEl, buildKeybindPanels(visibleIds))') !== -1);
  assert.ok(html.indexOf('function buildRow(key)') !== -1);
  assert.ok(html.indexOf('PLATFORM_RESERVED_KEYBIND_IDS.has(key)') !== -1);
});

test('plugin settings layout plumbing has no remaining consumer or producer', () => {
  const repoRoot = path.join(__dirname, '../..');
  const platform = require('../../res/platform');
  assert.strictEqual(platform.settingsRegistry, undefined);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'res/platform/settings-registry.js')), false);
  const { createPluginHost } = require('../../res/platform/plugin-host.js');
  const host = createPluginHost({
    manifest: {
      id: 'settings-probe',
      name: 'Settings probe',
      version: '1.0.0',
      apiVersion: 2,
      main: 'main.js',
      minAppVersion: '0.0.0'
    },
    pluginRoot: repoRoot,
    deps: {}
  });
  assert.strictEqual(typeof host.registerSettingsSection, 'undefined');
  assert.strictEqual(typeof host.registerOptionDefaults, 'undefined');
  assert.strictEqual(host._getState().settingsSections, undefined);
  assert.strictEqual(host._getState().optionDefaults, undefined);
});
