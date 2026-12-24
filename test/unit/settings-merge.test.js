const assert = require('assert');
const merge = require('../../res/platform/settings-merge.js');
const clientIgnoredKeys = require('../../src/client/legacy-settings.js');

test('mergeLoadedSettings: top-level wins and legacy nested slice is fallback only', () => {
  const merged = merge.mergeLoadedSettings({
    legacyClientId: 'grimlite-parity',
    activePluginId: 'adventure-quest-worlds',
    platformDefaults: {
      settings: 'Alt+9',
      fullscreen: 'F11',
      appLanguage: 'system',
      customUrl: '',
      showGameMenu: true
    },
    clientDefaults: {
      grimliteMaidUnfollow: 'Alt+Shift+U',
      grimliteMaidStopAttack: 'Alt+Shift+X'
    },
    topLevel: {
      settings: 'Alt+0',
      grimliteMaidUnfollow: 'Alt+Shift+U',
      grimliteMaidStopAttack: 'LegacyStop',
      plugins: {
        'grimlite-parity': {
          grimliteMaidUnfollow: 'Alt+Shift+N',
          grimliteMaidStopAttack: 'PluginStop',
          settings: 'SHOULD_IGNORE',
          customUrl: 'https://nested.example/swf',
          appLanguage: 'pt-BR'
        }
      }
    },
    plugins: {
      'grimlite-parity': {
        grimliteMaidUnfollow: 'Alt+Shift+N',
        grimliteMaidStopAttack: 'PluginStop',
        settings: 'SHOULD_IGNORE',
        customUrl: 'https://nested.example/swf',
        appLanguage: 'pt-BR'
      }
    }
  });
  assert.strictEqual(merged.settings, 'Alt+0', 'top-level platform key wins');
  assert.strictEqual(merged.customUrl, '', 'nested platform keys are ignored');
  assert.strictEqual(merged.appLanguage, 'system');
  assert.strictEqual(merged.showGameMenu, true);
  assert.strictEqual(merged.grimliteMaidUnfollow, 'Alt+Shift+U', 'top-level client key wins');
  assert.strictEqual(merged.grimliteMaidStopAttack, 'LegacyStop', 'top-level wins even over nested fallback');
  assert.strictEqual(merged.fullscreen, 'F11');
  assert.strictEqual(merged.plugins, undefined);
});

test('mergeLoadedSettings falls back to nested client keys when absent at top level', () => {
  const merged = merge.mergeLoadedSettings({
    legacyClientId: 'grimlite-parity',
    platformDefaults: { fullscreen: 'F11', appLanguage: 'system' },
    clientDefaults: { grimliteMaidStopAttack: 'Alt+Shift+X' },
    topLevel: { plugins: { 'grimlite-parity': { grimliteMaidStopAttack: 'Alt+Shift+Y' } } }
  });
  assert.strictEqual(merged.grimliteMaidStopAttack, 'Alt+Shift+Y');
  assert.strictEqual(merged.fullscreen, 'F11');
  assert.strictEqual(merged.appLanguage, 'system');
});

test('legacy plugin flags, AQW keys and old keybind ids are ignored on read', () => {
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
    settings: 'Alt+9',
    customUrl: 'https://top.example/swf',
    unknownTopLevel: 'keep-me',
    plugins: {
      'grimlite-parity': { grimliteMaidUnfollow: 'Alt+Shift+N' },
      'adventure-quest-worlds': { pluginSystem: true }
    }
  };
  const merged = merge.mergeLoadedSettings({
    legacyClientId: 'grimlite-parity',
    platformDefaults: { fullscreen: 'F11' },
    clientDefaults: { grimliteMaidUnfollow: 'Alt+Shift+U' },
    topLevel: existing,
    plugins: existing.plugins,
    ignoredKeys: clientIgnoredKeys
  });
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
    assert.strictEqual(merged[key], undefined, key + ' must be ignored on read');
  });
  assert.strictEqual(merged.grimliteMaidUnfollow, 'Alt+Shift+N');
  assert.strictEqual(merged.customUrl, 'https://top.example/swf');
  assert.strictEqual(merged.unknownTopLevel, 'keep-me');
});

test('save writes flat top-level only, preserves unknown keys and the plugins block untouched', () => {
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
      'grimlite-parity': { grimliteMaidUnfollow: 'Old' },
      'adventure-quest-worlds': { pluginSystem: true }
    }
  };
  const next = merge.splitSavePatch(
    {
      settings: 'Alt+0',
      grimliteMaidUnfollow: 'Alt+Shift+Y',
      grimliteMaidStopAttack: 'Alt+Shift+N',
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
    clientIgnoredKeys
  );
  assert.strictEqual(next.settings, 'Alt+0');
  assert.strictEqual(next.grimliteMaidUnfollow, 'Alt+Shift+Y');
  assert.strictEqual(next.grimliteMaidStopAttack, 'Alt+Shift+N');
  assert.strictEqual(next.unknownTopLevel, 'updated');
  assert.strictEqual(next.activePluginId, 'adventure-quest-worlds');
  assert.strictEqual(next.pluginSystem, false);
  assert.strictEqual(next.enableLocalPlugins, true);
  assert.strictEqual(next.allowLocalPluginOverride, true);
  assert.deepStrictEqual(next.trustedLocalPlugins, { 'local-probe': true });
  assert.strictEqual(next.localOrigin, undefined);
  assert.strictEqual(next.playerCharacter, 'Old Hero');
  assert.strictEqual(next.wiki, 'Alt+W');
  assert.deepStrictEqual(next.plugins, existing.plugins, 'the legacy plugins block is preserved untouched');
  assert.strictEqual(next.plugins.evil, undefined);
  // No dual-write into the old nested client slice.
  assert.strictEqual(next.plugins['grimlite-parity'].grimliteMaidUnfollow, 'Old');
  assert.strictEqual(next.plugins['grimlite-parity'].grimliteMaidStopAttack, undefined);
});

test('save never adds removed plugin flags or keys to a fresh file', () => {
  const next = merge.splitSavePatch(
    {
      settings: 'Alt+1',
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
    clientIgnoredKeys
  );
  assert.deepStrictEqual(next, { settings: 'Alt+1' });
});

test('PLATFORM_OPTION_KEYS has no removed companion localOrigin key', () => {
  assert.strictEqual(merge.PLATFORM_OPTION_KEYS.localOrigin, undefined);
});
