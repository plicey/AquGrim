const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const platform = require('../../res/platform');

const repoRoot = path.join(__dirname, '../..');
const appVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

test('the AQW companion plugin is no longer discovered while the client stays the default', () => {
  const discovered = platform.discoverPlugins({
    bundledDir: path.join(repoRoot, 'plugins'),
    appVersion: appVersion,
    log: function () {}
  });
  assert.deepStrictEqual(discovered.errors, []);
  const ids = discovered.plugins.map(function (plugin) {
    return plugin.manifest.id;
  });
  assert.strictEqual(ids.indexOf('adventure-quest-worlds'), -1);
  assert.ok(ids.indexOf('grimlite-parity') !== -1);
  assert.strictEqual(platform.pickBundledDefault(discovered.plugins).manifest.id, 'grimlite-parity');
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

    const plugin = {
      source: 'bundled',
      root: path.join(repoRoot, 'plugins/grimlite-parity'),
      manifest: JSON.parse(fs.readFileSync(path.join(repoRoot, 'plugins/grimlite-parity/plugin.json'), 'utf8'))
    };
    const activated = await platform.activatePlugin(plugin, {
      appVersion: appVersion,
      appDataDirectory: appData,
      persistentAppDataDirectory: appData,
      clearRequireCache: true,
      log: function () {},
      deps: {
        startGameOrigin: function () {
          return Promise.resolve('http://127.0.0.1:41234');
        },
        openFeatureWindow: function () {
          return {};
        },
        getGameWindow: function () {
          return null;
        },
        executeJavaScript: function () {
          return Promise.resolve(null);
        }
      }
    });
    assert.ok(activated && activated.host);

    orphaned.forEach(function (name) {
      assert.strictEqual(
        fs.readFileSync(path.join(appData, name), 'utf8'),
        JSON.stringify({ keep: name }),
        name + ' must not be read or changed'
      );
    });
    assert.strictEqual(fs.readFileSync(localFile, 'utf8'), '{"keep":true}');
  } finally {
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

test('the removed web-tools manifest contract is gone', () => {
  assert.strictEqual(platform.manifestSchema.KNOWN_CAPABILITIES.web, undefined);
  const result = platform.manifestSchema.validateManifest(
    {
      id: 'web-probe',
      name: 'Web probe',
      version: '1.0.0',
      apiVersion: 1,
      main: 'main.js',
      minAppVersion: '0.0.0',
      capabilities: ['web'],
      web: { contribute: 'web/contribute.js' }
    },
    { appVersion: appVersion }
  );
  assert.strictEqual(result.ok, false);
  assert.ok(
    result.errors.some(function (error) {
      return /Unknown capability: web/.test(error);
    })
  );
});

test('the removed companion local-origin opt-in setting is gone', () => {
  const constantSrc = fs.readFileSync(path.join(repoRoot, 'res/const.js'), 'utf8');
  assert.strictEqual(constantSrc.indexOf('localOrigin'), -1);
  const settingsHtml = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  assert.strictEqual(settingsHtml.indexOf('localOrigin'), -1);
  ['en-US', 'pt-BR'].forEach(function (code) {
    const messages = require('../../res/po/' + code + '.js').settingsMessages;
    assert.strictEqual(messages.optionLabels.localOrigin, undefined);
    assert.strictEqual(messages.optionHints.localOrigin, undefined);
  });
});

test('orphaned browser-preload and screenshot helpers are gone', () => {
  const host = platform.createPluginHost({
    manifest: {
      id: 'removal-probe',
      name: 'Removal probe',
      version: '1.0.0',
      apiVersion: 1,
      main: 'main.js',
      minAppVersion: '0.0.0',
      permissions: ['inject-scripts'],
      injectHostPatterns: ['example.com']
    },
    pluginRoot: path.join(repoRoot, 'test/fixtures/sample-plugin'),
    deps: {}
  });
  assert.strictEqual(typeof host.registerBrowserPreload, 'undefined');
  assert.strictEqual(typeof platform.pluginRuntime.getBrowserPreload, 'undefined');

  const configSrc = fs.readFileSync(path.join(repoRoot, 'res/windows/config.js'), 'utf8');
  assert.strictEqual(configSrc.indexOf('getBrowserPreload'), -1);
  const instancesSrc = fs.readFileSync(path.join(repoRoot, 'res/instances.js'), 'utf8');
  assert.strictEqual(instancesSrc.indexOf('takeSS'), -1);
  assert.strictEqual(instancesSrc.indexOf('notifyWin'), -1);
  const chromeSrc = fs.readFileSync(path.join(repoRoot, 'res/windows/game-chrome.js'), 'utf8');
  assert.strictEqual(chromeSrc.indexOf('captureRect'), -1);
});

test('orphaned channel inventory and Flash bootstrap are gone', () => {
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'res/platform/legacy-channels.js')), false);
  assert.strictEqual(platform.legacyChannels, undefined);
  const flash = require('../../res/flash.js');
  assert.strictEqual(typeof flash.flashManager, 'undefined');
});

test('helper-process dispatch and its permission are gone', () => {
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'res/platform/helper-process.js')), false);
  const main = fs.readFileSync(path.join(repoRoot, 'main.js'), 'utf8');
  assert.strictEqual(main.indexOf('aquastar-helper'), -1);
  assert.strictEqual(main.indexOf('helper-process'), -1);
  assert.strictEqual(platform.manifestSchema.KNOWN_PERMISSIONS['spawn-helper-process'], undefined);
  const schema = platform.manifestSchema.validateManifest(
    {
      id: 'helper-probe',
      name: 'Helper probe',
      version: '1.0.0',
      apiVersion: 1,
      main: 'main.js',
      minAppVersion: '0.0.0',
      permissions: ['spawn-helper-process']
    },
    { appVersion: appVersion }
  );
  assert.strictEqual(schema.ok, false);
  assert.ok(
    schema.errors.some(function (error) {
      return /Unknown permission: spawn-helper-process/.test(error);
    })
  );
});
