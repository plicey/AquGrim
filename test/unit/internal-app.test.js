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
