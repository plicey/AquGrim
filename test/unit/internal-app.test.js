// Compatibility and behavior for the integrated app runtime (ticket #95): old aquagrim.json
// values, exact legacy client store filenames, internal composition boot, runtime URL/origin
// rules, locale catalog merge and IPC channel registration.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const repoRoot = path.join(__dirname, '../..');

function tmp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('old aquagrim.json: top-level wins and legacy plugins["grimlite-parity"] is fallback', () => {
  const merge = require('../../res/platform/settings-merge.js');
  const existing = {
    activePluginId: 'adventure-quest-worlds',
    pluginSystem: false,
    enableLocalPlugins: true,
    allowLocalPluginOverride: true,
    trustedLocalPlugins: { 'local-probe': true },
    playerCharacter: 'Old Hero',
    featurePlayerName: 'Old Feature',
    autoSync: true,
    liveLoaderUrl: 'https://old.example/loader',
    localOrigin: true,
    settings: 'Alt+0',
    customUrl: 'https://top.example/swf',
    grimliteMaidUnfollow: 'Alt+Shift+N',
    wiki: 'Alt+W',
    account: 'Alt+A',
    design: 'Alt+D',
    charpage: 'Alt+C',
    newAqw: 'Alt+Q',
    newTest: 'Alt+T',
    dragon: 'Alt+R',
    reminders: 'Alt+M',
    todo: 'Alt+O',
    inventory: 'Alt+I',
    strategy: 'Alt+S',
    cpSshot: 'Alt+P',
    studio: 'Alt+U',
    unknownTopLevel: 'keep-me',
    plugins: {
      'grimlite-parity': {
        grimliteMaidUnfollow: 'Alt+Shift+Z',
        grimliteMaidStopAttack: 'Alt+Shift+Y',
        settings: 'NESTED_PLATFORM_MUST_LOSE',
        customUrl: 'https://nested.example/swf',
        appLanguage: 'pt-BR',
        showGameMenu: false,
        ruffleAutoUpdate: false
      },
      'adventure-quest-worlds': {
        reminders: 'Alt+Shift+M',
        pluginSystem: true
      }
    }
  };

  const merged = merge.mergeLoadedSettings({
    platformDefaults: {
      settings: 'Alt+9',
      appLanguage: 'system',
      customUrl: '',
      showGameMenu: true,
      ruffleAutoUpdate: true
    },
    clientDefaults: {
      grimliteMaidUnfollow: 'Alt+Shift+U',
      grimliteMaidStopAttack: 'Alt+Shift+X'
    },
    topLevel: existing,
    plugins: existing.plugins,
    ignoredKeys: require('../../src/client/legacy-settings.js')
  });

  // Top-level values win over the nested legacy slice.
  assert.strictEqual(merged.settings, 'Alt+0');
  assert.strictEqual(merged.customUrl, 'https://top.example/swf');
  assert.strictEqual(merged.grimliteMaidUnfollow, 'Alt+Shift+N');

  // Absent at top level: fall back to plugins["grimlite-parity"] (client keys only).
  assert.strictEqual(merged.grimliteMaidStopAttack, 'Alt+Shift+Y');

  // Platform keys never come from the nested slice.
  assert.strictEqual(merged.appLanguage, 'system');
  assert.strictEqual(merged.showGameMenu, true);
  assert.strictEqual(merged.ruffleAutoUpdate, true);

  // Removed plugin flags, AQW-only settings and old AQW keybind ids are ignored.
  [
    'activePluginId',
    'pluginSystem',
    'enableLocalPlugins',
    'allowLocalPluginOverride',
    'trustedLocalPlugins',
    'playerCharacter',
    'featurePlayerName',
    'autoSync',
    'liveLoaderUrl',
    'localOrigin',
    'wiki',
    'account',
    'design',
    'charpage',
    'newAqw',
    'newTest',
    'dragon',
    'reminders',
    'todo',
    'inventory',
    'strategy',
    'cpSshot',
    'studio',
    'plugins'
  ].forEach(function (key) {
    assert.strictEqual(merged[key], undefined, key + ' must be ignored');
  });
  assert.strictEqual(merged.unknownTopLevel, 'keep-me', 'unknown top-level values stay readable');
});

test('old aquagrim.json save is flat, preserves unknown keys and leaves plugins block untouched', () => {
  const merge = require('../../res/platform/settings-merge.js');
  const existing = {
    activePluginId: 'adventure-quest-worlds',
    pluginSystem: false,
    enableLocalPlugins: true,
    allowLocalPluginOverride: true,
    trustedLocalPlugins: { 'local-probe': true },
    wiki: 'Alt+W',
    playerCharacter: 'Old Hero',
    unknownTopLevel: 'keep-me',
    settings: 'Alt+9',
    plugins: {
      'grimlite-parity': { grimliteMaidUnfollow: 'OldNested' },
      'adventure-quest-worlds': { pluginSystem: true }
    }
  };
  const pluginsBefore = JSON.stringify(existing.plugins);
  const next = merge.splitSavePatch(
    {
      settings: 'Alt+1',
      grimliteMaidStopAttack: 'Alt+Shift+W',
      unknownTopLevel: 'updated',
      activePluginId: 'changed',
      pluginSystem: true,
      enableLocalPlugins: false,
      allowLocalPluginOverride: false,
      trustedLocalPlugins: {},
      localOrigin: true,
      playerCharacter: 'Changed',
      wiki: 'Alt+Shift+W',
      plugins: { evil: { injected: true } }
    },
    existing,
    require('../../src/client/legacy-settings.js')
  );
  assert.strictEqual(next.settings, 'Alt+1');
  assert.strictEqual(next.grimliteMaidStopAttack, 'Alt+Shift+W');
  assert.strictEqual(next.unknownTopLevel, 'updated');
  assert.strictEqual(next.activePluginId, 'adventure-quest-worlds', 'existing legacy flag stays untouched');
  assert.strictEqual(next.pluginSystem, false);
  assert.strictEqual(next.enableLocalPlugins, true);
  assert.strictEqual(next.allowLocalPluginOverride, true);
  assert.deepStrictEqual(next.trustedLocalPlugins, { 'local-probe': true });
  assert.strictEqual(next.localOrigin, undefined, 'removed localOrigin is never written');
  assert.strictEqual(next.playerCharacter, 'Old Hero', 'existing AQW option stays untouched on disk');
  assert.strictEqual(next.wiki, 'Alt+W', 'existing old keybind id stays untouched on disk');
  assert.strictEqual(JSON.stringify(next.plugins), pluginsBefore, 'plugins block is preserved untouched');

  const fresh = merge.splitSavePatch(
    {
      settings: 'Alt+2',
      activePluginId: 'x',
      pluginSystem: false,
      enableLocalPlugins: true,
      allowLocalPluginOverride: false,
      trustedLocalPlugins: {},
      localOrigin: true,
      wiki: 'Alt+W',
      playerCharacter: 'P',
      plugins: { evil: {} }
    },
    {},
    require('../../src/client/legacy-settings.js')
  );
  assert.deepStrictEqual(fresh, { settings: 'Alt+2' }, 'removed keys are never added to a fresh file');
});

test('client stores resolve to exact legacy filenames and ignore manifest aliases', () => {
  const store = require('../../res/platform/storage/namespaced-store.js');
  const namespaces = ['options', 'hotkeys', 'login', 'sets', 'spammer', 'bots', 'botManager', 'auto-attack'];
  namespaces.forEach(function (ns) {
    assert.strictEqual(store.resolveStoreFileName('grimlite-parity', ns), 'aquagrim.grimlite-parity.' + ns + '.json');
    assert.strictEqual(
      store.resolveStoreFileName('grimlite-parity', ns, { [ns]: 'wildcard.json' }),
      'aquagrim.grimlite-parity.' + ns + '.json',
      'aliases are not part of the internal resolver'
    );
  });
  assert.strictEqual(store.resolveStoreFileName('other-client', 'meta'), 'aquagrim.other-client.meta.json');

  const directory = tmp('aquagrim-client-store-');
  try {
    const resolver = store.createClientStore({
      appDataDirectory: directory,
      clientId: 'grimlite-parity',
      aliases: { options: 'ignored.json' }
    });
    namespaces.forEach(function (ns) {
      assert.strictEqual(
        resolver.resolveStorePath(ns),
        path.join(directory, 'aquagrim.grimlite-parity.' + ns + '.json')
      );
    });
    const options = resolver.getStore('options');
    assert.deepStrictEqual(
      options.readOrCreate(() => ({ gameQuality: 'high' })),
      { gameQuality: 'high' }
    );
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.grimlite-parity.options.json')));
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('composition root boots the client into the internal context and runtime', async () => {
  const app = require('../../src/app');
  const runtime = require('../../res/platform/runtime.js');
  const directory = tmp('aquagrim-boot-');
  const orphaned = [
    'aquagrim_reminders.json',
    'aquagrim_todo.json',
    'aquagrim_strategy.json',
    'aquagrim_inventory.json',
    'aquagrim.adventure-quest-worlds.launcher-config.json'
  ];
  orphaned.forEach(function (name) {
    fs.writeFileSync(path.join(directory, name), JSON.stringify({ keep: name }));
  });
  fs.mkdirSync(path.join(directory, 'plugins', 'local-probe'), { recursive: true });
  const localFile = path.join(directory, 'plugins', 'local-probe', 'plugin.json');
  fs.writeFileSync(localFile, '{"keep":true}');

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
  } finally {
    // Assertions below inspect the booted state; cleanup happens after this test.
  }
  try {
    const state = booted.context.getState();
    assert.strictEqual(booted.runtime, runtime);
    assert.strictEqual(runtime.getState(), state);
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
    assert.strictEqual(
      channels.indexOf('plugin:grimlite-parity:openBot'),
      -1,
      'the bot-file window is not a visible registered surface'
    );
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

    orphaned.forEach(function (name) {
      assert.strictEqual(
        fs.readFileSync(path.join(directory, name), 'utf8'),
        JSON.stringify({ keep: name }),
        name + ' must be left untouched'
      );
    });
    assert.strictEqual(fs.readFileSync(localFile, 'utf8'), '{"keep":true}');
  } finally {
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('context IPC keeps plugin:grimlite-parity channel names and refuses duplicates', () => {
  const platform = require('../../res/platform');
  const recorded = [];
  const context = platform.createAppContext({
    clientId: 'grimlite-parity',
    appVersion: '1.0.0',
    appDataDirectory: tmp('aquagrim-context-ipc-'),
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
});

test('runtime preserves custom SWF and customUrl precedence over the primary game', () => {
  const runtime = require('../../res/platform/runtime.js');
  const primary = {
    id: 'primary',
    getUrl: function () {
      return 'http://127.0.0.1:41234/game/aqua-bridge.swf';
    },
    isGameUrl: function (url) {
      return url === 'http://127.0.0.1:41234/game/aqua-bridge.swf';
    }
  };
  runtime.setDependencies({
    constant: { customSwfUrl: 'file:///data/custom-game.swf', activeCustomSwfPath: '/data/custom-game.swf' }
  });
  runtime.setState({ primaryGame: primary, keybindDefaults: {}, keybinds: [], featureWindows: [] });
  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///data/custom-game.swf');
  assert.strictEqual(runtime.isGameUrl('file:///data/custom-game.swf'), true);
  runtime.setDependencies({
    constant: { customSwfUrl: '', activeCustomSwfPath: '' }
  });
  assert.strictEqual(runtime.getPrimaryUrl(), 'http://127.0.0.1:41234/game/aqua-bridge.swf');
  runtime.clear();
});

test('client locale catalog merges under platform catalogs with pt-BR fallback', () => {
  const locale = require('../../res/locale.js');
  const clientCatalog = {
    'en-US': {
      dialogMessages: {
        helpDetailExtra: function () {
          return 'CLIENT EXTRA';
        }
      },
      menuMessages: { grimliteMenu: 'Client' },
      logsMessages: { title: 'Debug Log' },
      settingsMessages: { labels: { extra: 'Extra' } },
      platformMessages: { hijack: true }
    },
    'pt-BR': {
      menuMessages: { grimliteMenu: 'Cliente' }
    }
  };
  assert.strictEqual(typeof locale.mergeClientLocales, 'function');
  locale.mergeClientLocales(clientCatalog);
  locale.detectLang('pt-BR', {
    help: 'F1',
    settings: 'Alt+9',
    about: 'F9',
    fullscreen: 'F11',
    reload: 'F5',
    reloadCache: 'Ctrl+F5',
    forward: 'Alt+F',
    backward: 'Alt+B'
  });
  assert.strictEqual(locale.getLang(), 'pt-BR');
  // Platform pt-BR strings apply, and missing client pt-BR keys fall back to client en-US.
  assert.ok(locale.strings.dialogMessages.helpTitle.indexOf('Ajuda') !== -1);
  assert.strictEqual(locale.strings.menuMessages.grimliteMenu, 'Cliente');
  assert.strictEqual(locale.strings.menuMessages.menuSettings, 'Configurações');
  assert.strictEqual(locale.strings.logsMessages.title, 'Debug Log');
  assert.strictEqual(locale.strings.settingsMessages.labels.settings, 'Abrir Configurações (esta tela)');
  assert.strictEqual(locale.strings.settingsMessages.labels.extra, 'Extra');
  assert.strictEqual(locale.strings.platformMessages, undefined, 'platformMessages are protected from client catalogs');
  const detail = String(locale.strings.dialogMessages.helpDetail);
  assert.ok(detail.indexOf('AquGrim (app)') !== -1);
  assert.ok(detail.indexOf('CLIENT EXTRA') !== -1);
});
