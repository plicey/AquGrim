// Integration checks for the internal composition root (ticket #95): booting the client into
// the app context/runtime and the context's IPC channel contract. Settings, stores, locales and
// runtime rules are covered by their own unit seams.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoRoot = path.join(__dirname, '../..');

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('composition root boots the client into the internal context and runtime', async () => {
  const app = require('../../src/app');
  const runtime = require('../../res/platform/runtime.js');
  const directory = tmp('aquagrim-boot-');
  const started = [];
  const opened = [];
  let booted;
  try {
    booted = await app.boot({
      appVersion: '9.9.9',
      appRootPath: repoRoot,
      appDataDirectory: directory,
      persistentAppDataDirectory: directory,
      log: function () {},
      deps: {
        startGameOrigin: function (declaration) {
          started.push(declaration);
          return Promise.resolve('http://127.0.0.1:41234');
        },
        openFeatureWindow: function (id) {
          opened.push(id);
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

    const state = booted.context.getState();
    assert.strictEqual(booted.runtime, runtime);
    assert.strictEqual(runtime.getState(), state);
    assert.strictEqual(runtime.getClientId(), 'grimlite-parity');
    assert.strictEqual(booted.context.pluginId, 'grimlite-parity');
    assert.strictEqual(booted.context.appVersion, '9.9.9');
    assert.strictEqual(started.length, 1);
    assert.ok(started[0].routes.length >= 1);
    assert.ok(started[0].files['/game/aqua-bridge.swf']);
    assert.strictEqual(state.gameOrigin.baseUrl, 'http://127.0.0.1:41234');
    const primaryUrl = state.primaryGame.getUrl();
    assert.strictEqual(primaryUrl, 'http://127.0.0.1:41234/game/aqua-bridge.swf');
    assert.strictEqual(state.primaryGame.wrap.ruffleEligible, true);
    assert.strictEqual(state.primaryGame.wrap.ruffle.socket.serversApi, 'http://127.0.0.1:41234/game/api/data/servers');
    assert.strictEqual(state.primaryGame.isGameUrl(primaryUrl), true);
    assert.strictEqual(state.primaryGame.isGameUrl('https://example.com/other'), false);

    assert.strictEqual(state.packetSteering.length, 1);
    assert.deepStrictEqual(state.packetSteering[0].urls, [
      '*://game.aq.com/game/api/login/now*',
      '*://game.aq.com/game/api/data/servers*'
    ]);
    assert.ok(state.featureWindows.length >= 15);
    const botManager = state.featureWindows.filter(function (w) {
      return w.id === 'grimlite-parity-bot-manager';
    })[0];
    assert.ok(botManager);
    assert.strictEqual(botManager.config.webPreferences.sandbox, true);
    assert.strictEqual(botManager.config.webPreferences.plugins, false);
    assert.strictEqual(botManager.config.webPreferences.contextIsolation, true);
    assert.strictEqual(botManager.config.webPreferences.nodeIntegration, false);
    assert.ok(state.menus.length >= 1);
    assert.ok(state.locales && state.locales['en-US']);
    assert.strictEqual(state.keybindDefaults.grimliteMaidUnfollow, 'Alt+Shift+U');
    assert.strictEqual(state.keybindDefaults.grimliteMaidStopAttack, 'Alt+Shift+X');
    [
      'grimliteEyedropper',
      'grimliteNotepad',
      'grimliteAbout',
      'grimliteBotManager',
      'grimliteParityDevTest',
      'grimliteBank',
      'grimliteLoaders',
      'grimliteCosmetics',
      'grimliteOptions',
      'grimliteHotkeys',
      'grimliteDrop',
      'grimliteFastTravels',
      'grimliteMaid'
    ].forEach(function (id) {
      assert.ok(
        state.keybinds.some(function (b) {
          return b.id === id;
        }),
        'missing keybind ' + id
      );
    });
    const channels = state.ipcHandlers.map(function (entry) {
      return entry.channel;
    });
    assert.ok(channels.indexOf('plugin:grimlite-parity:aboutInfo') !== -1);
    assert.ok(channels.indexOf('plugin:grimlite-parity:botManagerSheet') !== -1);
    assert.strictEqual(channels.indexOf('plugin:grimlite-parity:openBot'), -1);
    assert.strictEqual(typeof booted.context.registerFeatureWindows, 'function');
    assert.strictEqual(typeof booted.context.getLocaleStrings, 'function');
    assert.strictEqual(typeof booted.context.getAppIconPath, 'function');
    assert.ok(String(booted.context.getAppIconPath()).indexOf('Icon') !== -1);
    assert.ok(runtime.getIgnoredSettingKeys().indexOf('charpage') !== -1);
    booted.context.getStore('options').write({ gameQuality: 'high' });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.grimlite-parity.options.json')));

    // The runtime asks the same primary-game entry about windows and exports the deps.
    assert.strictEqual(runtime.isGameUrl(primaryUrl), true);
    assert.strictEqual(runtime.getWrapForUrl(primaryUrl).preferDirectWmode, true);
    assert.strictEqual(runtime.getFeatureWindow('grimlite-parity-bot-manager').id, 'grimlite-parity-bot-manager');
    assert.strictEqual(runtime.getGameChrome().height, 27);
    assert.ok(runtime.getGamePage().script.length > 0);
    assert.strictEqual(typeof runtime.getKeybindAction('grimliteBank'), 'function');
    booted.context.windows.openFeatureWindow('grimlite-parity-bank');
    assert.deepStrictEqual(opened, ['grimlite-parity-bank']);
  } finally {
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('context IPC keeps plugin:grimlite-parity channel names and refuses duplicates', () => {
  const platform = require('../../res/platform');
  const recorded = [];
  const directory = tmp('aquagrim-context-ipc-');
  const context = platform.createAppContext({
    clientId: 'grimlite-parity',
    appVersion: '1.0.0',
    appDataDirectory: directory,
    bridgeCallbacks: require('../../src/client/bridge-callbacks.js'),
    log: function () {},
    deps: {
      ipcHandle: function (channel, listener) {
        recorded.push({ kind: 'handle', channel: channel, listener: listener });
      },
      ipcOn: function (channel, listener) {
        recorded.push({ kind: 'on', channel: channel, listener: listener });
      },
      ipcRemoveHandler: function (channel) {
        recorded.push({ kind: 'remove', channel: channel });
      }
    }
  });
  const listener = function () {
    return 'ok';
  };
  context.ipc.handle('demoChannel', listener);
  assert.strictEqual(recorded[0].channel, 'plugin:grimlite-parity:demoChannel');
  assert.throws(function () {
    context.ipc.handle('demoChannel', listener);
  }, /duplicate/i);
  assert.throws(function () {
    context.ipc.on('demoChannel', listener);
  }, /duplicate/i);
  context.ipc.on('demoEvent', listener);
  assert.strictEqual(recorded[recorded.length - 1].channel, 'plugin:grimlite-parity:demoEvent');
  assert.throws(function () {
    context.ipc.on('demoEvent', listener);
  }, /duplicate/i);
  context.ipc.removeHandler('demoChannel');
  assert.strictEqual(recorded[recorded.length - 1].channel, 'plugin:grimlite-parity:demoChannel');
  assert.strictEqual(recorded[recorded.length - 1].kind, 'remove');
  context.ipc.handle('demoChannel', listener, { raw: true });
  assert.strictEqual(recorded[recorded.length - 1].channel, 'demoChannel');
  assert.strictEqual(context.bridge.callbacks().length, 20);
  assert.strictEqual(context.bridge.callbacks()[0], 'getGameObject');
  fs.rmSync(directory, { recursive: true, force: true });
});
