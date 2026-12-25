// Removed companion/local-plugin surfaces and their data compatibility: orphaned files are left
// on disk untouched and nothing loads the old companion anymore.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const platform = require('../../res/platform');
const { bootClient } = require('../helpers/client-context.js');
const { REMOVED_PLATFORM_EXPORTS } = require('../helpers/removed-plugin-machinery.js');

const repoRoot = path.join(__dirname, '../..');

test('the companion plugin and plugin directory are gone, and the client is still the only client', () => {
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins/adventure-quest-worlds')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins/grimlite-parity')), false);
  assert.strictEqual(platform.discoverPlugins, undefined);
  assert.strictEqual(platform.activatePlugin, undefined);
  const client = require('../../src/client/main.js');
  assert.strictEqual(typeof client.register, 'function');
  assert.strictEqual(client.CLIENT_ID, 'grimlite-parity');
});

test('booting the client leaves existing companion data files and the plugins folder untouched', async () => {
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), 'aquagrim-companion-data-'));
  const orphaned = [
    'aquagrim_reminders.json',
    'aquagrim_todo.json',
    'aquagrim_strategy.json',
    'aquagrim_inventory.json',
    'aquagrim.adventure-quest-worlds.launcher-config.json'
  ];
  try {
    orphaned.forEach(function (name) {
      fs.writeFileSync(path.join(appData, name), JSON.stringify({ keep: name }));
    });
    fs.mkdirSync(path.join(appData, 'plugins', 'local-plugin'), { recursive: true });
    const localFile = path.join(appData, 'plugins', 'local-plugin', 'plugin.json');
    fs.writeFileSync(localFile, '{"keep":true}');

    const booted = await bootClient({ appDataDirectory: appData });
    assert.ok(booted && booted.context);

    orphaned.forEach(function (name) {
      assert.strictEqual(
        fs.readFileSync(path.join(appData, name), 'utf8'),
        JSON.stringify({ keep: name }),
        name + ' must be left untouched by the app'
      );
    });
    assert.strictEqual(fs.readFileSync(localFile, 'utf8'), '{"keep":true}');
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test('the removed manifest schema and web capability contract are gone', () => {
  assert.strictEqual(platform.manifestSchema, undefined);
  REMOVED_PLATFORM_EXPORTS.forEach(function (name) {
    assert.strictEqual(platform[name], undefined, 'platform.' + name + ' must be removed');
  });
  const settingsMerge = require('../../res/platform/settings-merge.js');
  assert.strictEqual(settingsMerge.LEGACY_PLATFORM_SETTING_KEYS.localOrigin, undefined);
  ['en-US', 'pt-BR'].forEach(function (code) {
    const messages = require('../../res/po/' + code + '.js').settingsMessages;
    assert.strictEqual(messages.optionLabels.localOrigin, undefined);
    assert.strictEqual(messages.optionHints.localOrigin, undefined);
  });
});

test('orphaned browser-preload and screenshot helpers are gone', () => {
  const context = platform.createAppContext({
    clientId: 'removal-probe',
    appVersion: '1.0.0',
    appDataDirectory: repoRoot,
    bridgeCallbacks: [],
    deps: {}
  });
  assert.strictEqual(typeof context.registerBrowserPreload, 'undefined');
  assert.strictEqual(typeof platform.runtime.getBrowserPreload, 'undefined');
  const chrome = require('../../res/windows/game-chrome.js');
  assert.strictEqual(typeof chrome.captureRect, 'undefined');
});

test('orphaned channel inventory, Flash bootstrap and trust API are gone', () => {
  assert.strictEqual(platform.legacyChannels, undefined);
  assert.strictEqual(typeof platform.runtime.applyFlashTrust, 'undefined');
  assert.strictEqual(typeof platform.runtime.getTrustedFlashUrls, 'undefined');
  const flash = require('../../res/flash.js');
  assert.strictEqual(typeof flash.flashManager, 'undefined');
  assert.strictEqual(typeof flash.refreshTrust, 'undefined');
});

test('helper-process dispatch and its permission are gone', () => {
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'res/platform/helper-process.js')), false);
  assert.strictEqual(platform.manifestSchema, undefined);
  const helpers = fs.readdirSync(path.join(repoRoot, 'res/platform'));
  assert.strictEqual(
    helpers.some(function (name) {
      return /manifest|settings-flags|settings-resolve/.test(name);
    }),
    false
  );
});
