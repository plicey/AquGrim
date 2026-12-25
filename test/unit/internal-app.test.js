// Integration checks for the internal composition root (ticket #95): booting the client into
// the app context/runtime and the context's IPC channel contract. Settings, stores, locales and
// runtime rules are covered by their own unit seams.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const { bootClient } = require('../helpers/client-context.js');

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('composition root boots the client into the internal context and runtime', async () => {
  const runtime = require('../../res/platform/runtime.js');
  const directory = tmp('aquagrim-boot-');
  const started = [];
  const opened = [];
  try {
    const booted = await bootClient({
      appVersion: '9.9.9',
      appDataDirectory: directory,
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
    assert.strictEqual(booted.context.clientId, 'grimlite-parity');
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

test('getPlatformSettings resolves merged settings during client registration', async () => {
  const runtime = require('../../res/platform/runtime.js');
  const keybPath = require.resolve('../../res/keybindings.js');
  const previous = require.cache[keybPath];
  const defaultsSeen = [];
  const bootIdentity = [];
  const fakeKeybindings = {
    keybinds: null,
    resolveKeybindSettings: function (defaults) {
      defaultsSeen.push(Object.assign({}, defaults));
      bootIdentity.push({
        clientId: runtime.getClientId(),
        ignored: runtime.getIgnoredSettingKeys().slice()
      });
      return Object.assign({ legacyFallback: 'Alt+Shift+Z' }, defaults);
    }
  };
  require.cache[keybPath] = {
    id: keybPath,
    filename: keybPath,
    loaded: true,
    exports: fakeKeybindings
  };
  const directory = tmp('aquagrim-settings-');
  try {
    const booted = await bootClient({ appDataDirectory: directory });
    assert.ok(defaultsSeen.length > 0, 'registration must read merged settings');
    assert.ok(
      defaultsSeen.some(function (defaults) {
        return defaults.grimliteMaidStopAttack === 'Alt+Shift+X';
      }),
      'registered client defaults are part of the merged view'
    );
    assert.ok(
      bootIdentity.every(function (entry) {
        return (
          entry.clientId === 'grimlite-parity' &&
          entry.ignored.indexOf('charpage') !== -1 &&
          entry.ignored.indexOf('localOrigin') !== -1
        );
      }),
      'runtime identity and ignored keys are published before registration'
    );
    assert.strictEqual(booted.context.getPlatformSettings().legacyFallback, 'Alt+Shift+Z');
    fakeKeybindings.keybinds = { final: true };
    assert.deepStrictEqual(booted.context.getPlatformSettings(), { final: true });
  } finally {
    if (previous === undefined) delete require.cache[keybPath];
    else require.cache[keybPath] = previous;
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('malformed settings report one dialog across registration resolves and shortcut setup', () => {
  const source = fs.readFileSync(path.join(__dirname, '../../res/keybindings.js'), 'utf8');
  const start = source.indexOf('function loadKeybindSettings(');
  const end = source.indexOf('async function reloadIgnoringCache(');
  assert.ok(start !== -1 && end > start, 'keybind settings functions must be discoverable');
  const directory = tmp('aquagrim-malformed-');
  const settingsPath = path.join(directory, 'aquagrim.json');
  fs.writeFileSync(settingsPath, '{"settings": "Alt+9",');
  const dialogs = [];
  const context = {
    constant: {
      listValidKeybindLocations: [settingsPath],
      originalKeybinds: { settings: 'Alt+9' },
      originalOptions: { appLanguage: 'system' }
    },
    platform: {
      runtime: {
        getKeybindDefaults: function () {
          return {};
        },
        getClientId: function () {
          return 'grimlite-parity';
        },
        getIgnoredSettingKeys: function () {
          return [];
        }
      },
      settingsMerge: require('../../res/platform/settings-merge.js')
    },
    fs: fs,
    finalKeybinds: {},
    _keybindSaveTarget: function () {
      return path.join(directory, 'saved.json');
    },
    require: function (id) {
      if (id === 'electron') {
        return {
          dialog: {
            showMessageBox: function (win, options) {
              dialogs.push(options);
            }
          }
        };
      }
      return require(id);
    },
    console: { log: function () {} }
  };
  try {
    vm.runInNewContext(source.slice(start, end), context);
    // getPlatformSettings resolves during client registration and while attaching.
    context.resolveKeybindSettings({});
    context.resolveKeybindSettings({});
    assert.strictEqual(dialogs.length, 0, 'registration resolves stay silent');
    // Startup shortcut setup is the one user-facing report.
    const merged = context.customKeybinds();
    assert.strictEqual(dialogs.length, 1, 'malformed settings must show one startup dialog');
    assert.strictEqual(merged.settings, 'Alt+9');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
