const assert = require('assert');
const fs = require('fs');
const path = require('path');

const platform = require('../../res/platform');
const repoRoot = path.join(__dirname, '../..');

test('Settings UI exposes only General and Keybinds, with no plugin management surface', () => {
  const html = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  const preload = fs.readFileSync(path.join(repoRoot, 'res/features/settings/preload_settings.js'), 'utf8');
  assert.ok(html.indexOf('data-tab="general"') !== -1);
  assert.ok(html.indexOf('data-tab="keybinds"') !== -1);
  assert.ok(html.indexOf('panel-general') !== -1);
  assert.ok(html.indexOf('panel-keybinds') !== -1);
  assert.ok(html.indexOf('visibleKeybindIds') !== -1);
  assert.ok(preload.indexOf('getKeybindings') !== -1);
  assert.ok(preload.indexOf('saveKeybindings') !== -1);
  assert.ok(preload.indexOf('getMessages') !== -1);
  assert.ok(preload.indexOf('getPluginList') === -1);
  assert.ok(preload.indexOf('getPluginSettings') === -1);
  assert.ok(preload.indexOf('getSettingsLayout') === -1);
  assert.strictEqual(/plugin/i.test(html), false, 'Settings UI must not mention plugins');
  assert.strictEqual(/plugin/i.test(preload), false, 'Settings preload must not expose plugin APIs');
});

test('platform locales omit plugin UI strings and copy that mentions plugins', () => {
  ['en-US', 'pt-BR'].forEach((code) => {
    const sourcePath = path.join(repoRoot, 'res/po', code + '.js');
    const catalog = require(sourcePath);
    const messages = catalog.settingsMessages;
    assert.ok(messages.tabGeneral);
    assert.ok(messages.tabKeybinds);
    assert.strictEqual(messages.tabPluginFallback, undefined);
    assert.strictEqual(messages.pluginSettingsEmpty, undefined);
    assert.strictEqual(messages.descriptionPlugin, undefined);
    [
      'pluginsHeading',
      'pluginsActiveLabel',
      'pluginsActiveHint',
      'pluginsRestartHint',
      'pluginsRestartPrompt',
      'pluginsEmptyLabel',
      'pluginsSourceBundled',
      'pluginsSourceLocal',
      'pluginsEnableLocalLabel',
      'pluginsEnableLocalHint',
      'pluginsAllowOverrideLabel',
      'pluginsAllowOverrideHint',
      'pluginsTrustHeading',
      'pluginsTrustHint',
      'pluginsTrustLabel',
      'pluginsLocalDirLabel',
      'pluginsCollisionLabel'
    ].forEach((key) => {
      assert.strictEqual(messages[key], undefined, code + ' must not define ' + key);
    });
    assert.strictEqual(
      /plugin/i.test(fs.readFileSync(sourcePath, 'utf8')),
      false,
      code + ' catalog source must not mention plugins'
    );
  });
  const client = require('../../src/client/locales/en-US.js');
  assert.strictEqual(client.settingsMessages.settingsSections, undefined);
});

test('plugin loader, manifest, host and runtime modules are removed', () => {
  [
    'plugin-loader.js',
    'plugin-host.js',
    'plugin-runtime.js',
    'manifest-schema.js',
    'settings-flags.js',
    'settings-resolve.js',
    'menu-registry.js',
    'preload-bridge.js',
    'preload-sandbox-template.js'
  ].forEach(function (file) {
    assert.strictEqual(fs.existsSync(path.join(repoRoot, 'res/platform', file)), false, file + ' must be removed');
  });
  [
    'pluginRuntime',
    'manifestSchema',
    'discoverPlugins',
    'activatePlugin',
    'activateSelected',
    'selectPlugin',
    'pickBundledDefault',
    'createPluginHost',
    'readSettingsObject',
    'resolveOption',
    'menuRegistry',
    'settingsRegistry',
    'legacyChannels',
    'isLocalTrusted',
    'resolvePluginFlags',
    'readPluginFlagsFromDisk'
  ].forEach(function (name) {
    assert.strictEqual(platform[name], undefined, 'platform.' + name + ' must be removed');
  });
});

test('bundled example plugin, starter template, sample fixture and plugins directory are removed', () => {
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins/example-companion')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins/_template')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'test/fixtures/sample-plugin')), false);
});

test('keybindings source has no plugin IPC/list/layout plumbing and keeps visibility and flat save', () => {
  const src = fs.readFileSync(path.join(repoRoot, 'res/keybindings.js'), 'utf8');
  assert.strictEqual(src.indexOf('getPluginList'), -1);
  assert.strictEqual(src.indexOf('getPluginSettings'), -1);
  assert.strictEqual(src.indexOf('getSettingsLayout'), -1);
  assert.strictEqual(src.indexOf('_readPluginSettingsFromDisk'), -1);
  assert.strictEqual(src.indexOf('pluginRuntime'), -1);
  assert.strictEqual(src.indexOf('getPluginInfo'), -1);
  assert.ok(src.indexOf("ipcMain.handle('getKeybindings'") !== -1);
  assert.ok(src.indexOf("ipcMain.handle('saveKeybindings'") !== -1);
  assert.ok(src.indexOf('setVisibleKeybindIds') !== -1);
  assert.ok(src.indexOf('visibleKeybindIds') !== -1);
  assert.ok(src.indexOf('splitSavePatch') !== -1);
});
