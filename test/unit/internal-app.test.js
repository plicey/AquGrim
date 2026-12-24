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
  try {
    const booted = await app.boot({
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
    assert.strictEqual(state.packetSteering.length, 1);

    const channels = state.ipcHandlers.map(function (entry) {
      return entry.channel;
    });
    assert.ok(channels.indexOf('plugin:grimlite-parity:aboutInfo') !== -1);
    assert.ok(channels.indexOf('plugin:grimlite-parity:botManagerSheet') !== -1);
    assert.strictEqual(channels.indexOf('plugin:grimlite-parity:openBot'), -1);
    assert.ok(runtime.getIgnoredSettingKeys().indexOf('charpage') !== -1);
    booted.context.getStore('options').write({ gameQuality: 'high' });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.grimlite-parity.options.json')));

    // The context windows route to the injected runtime window helpers.
    booted.context.windows.openFeatureWindow('grimlite-parity-bank');
    assert.deepStrictEqual(opened, ['grimlite-parity-bank']);
  } finally {
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('composition root publishes the context client id to the runtime', async () => {
  const app = require('../../src/app');
  const runtime = require('../../res/platform/runtime.js');
  const directory = tmp('aquagrim-boot-id-');
  try {
    const booted = await app.boot({
      clientId: 'probe-client',
      appVersion: '1.0.0',
      appRootPath: repoRoot,
      appDataDirectory: directory,
      persistentAppDataDirectory: directory,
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
    assert.strictEqual(booted.context.clientId, 'probe-client');
    assert.strictEqual(runtime.getClientId(), 'probe-client');
    assert.ok(
      booted.context.getState().ipcHandlers.some(function (entry) {
        return entry.channel === 'plugin:probe-client:aboutInfo';
      })
    );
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
