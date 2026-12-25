const assert = require('assert');
const fs = require('fs');
const path = require('path');
const merge = require('../../res/platform/settings-merge.js');
const { PLATFORM_RESERVED_KEYBIND_IDS } = require('../../res/platform/keybind-dispatcher.js');
const clientIgnoredKeys = require('../../src/client/legacy-settings.js');

const repoRoot = path.join(__dirname, '../..');

function blockKeys(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start !== -1 && end > start, startMarker + ' block must exist');
  return Array.from(source.slice(start, end).matchAll(/^\s{4}([A-Za-z_$][\w$]*)\s*:/gm), function (match) {
    return match[1];
  });
}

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
      grimliteMaidStopAttack: 'LegacyStop'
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
    topLevel: { settings: 'Alt+0' },
    plugins: { 'grimlite-parity': { grimliteMaidStopAttack: 'Alt+Shift+Y' } }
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

test('hidden legacy platform keys are explicit across keybinds and removed keys', () => {
  const hidden = merge.LEGACY_PLATFORM_SETTING_KEYS;
  const constants = fs.readFileSync(path.join(repoRoot, 'res/const.js'), 'utf8');
  const keybinds = fs.readFileSync(path.join(repoRoot, 'res/keybindings.js'), 'utf8');
  const optionKeys = blockKeys(constants, 'const originalOptions = {', 'exports.originalOptions');
  Object.keys(hidden).forEach(function (key) {
    assert.strictEqual(hidden[key], true, key + ' must stay protected');
    assert.ok(keybinds.indexOf(key) !== -1, key + ' must still be read by keybindings');
    assert.strictEqual(optionKeys.indexOf(key), -1, key + ' must stay hidden from originalOptions');
  });
  assert.strictEqual(hidden.localOrigin, undefined);
});

test('platform defaults stay synchronized with keybinds, options and Settings UI', () => {
  const constants = fs.readFileSync(path.join(repoRoot, 'res/const.js'), 'utf8');
  const html = fs.readFileSync(path.join(repoRoot, 'res/features/settings/settings.html'), 'utf8');
  const keybindKeys = blockKeys(constants, 'const originalKeybinds = {', 'exports.originalKeybinds');
  const optionKeys = blockKeys(constants, 'const originalOptions = {', 'exports.originalOptions');
  const optionTypeKeys = blockKeys(html, 'const PLATFORM_OPTION_TYPES = {', '};');

  Object.keys(PLATFORM_RESERVED_KEYBIND_IDS).forEach(function (id) {
    assert.ok(keybindKeys.indexOf(id) !== -1, id + ' must have an originalKeybinds default');
  });
  optionTypeKeys.forEach(function (key) {
    assert.ok(optionKeys.indexOf(key) !== -1, key + ' must have an originalOptions default');
  });

  const defaults = {};
  keybindKeys.concat(optionKeys).forEach(function (key) {
    defaults[key] = 'platform-default';
  });
  const nested = {};
  Object.keys(defaults).forEach(function (key) {
    nested[key] = 'stale-nested';
  });
  const merged = merge.mergeLoadedSettings({
    legacyClientId: 'grimlite-parity',
    platformDefaults: defaults,
    topLevel: {},
    plugins: { 'grimlite-parity': nested }
  });
  Object.keys(defaults).forEach(function (key) {
    assert.strictEqual(merged[key], 'platform-default', key + ' must stay platform-owned');
  });
});

test('mergeLoadedSettings derives platform ownership from platformDefaults', () => {
  const merged = merge.mergeLoadedSettings({
    legacyClientId: 'grimlite-parity',
    platformDefaults: { futurePlatformOption: 'default', fullscreen: 'F11' },
    clientDefaults: { grimliteMaidUnfollow: 'Alt+Shift+U' },
    topLevel: {},
    plugins: {
      'grimlite-parity': {
        futurePlatformOption: 'stale-nested',
        fullscreen: 'stale-nested',
        swfLog: true,
        grimliteMaidUnfollow: 'Alt+Shift+N'
      }
    }
  });
  assert.strictEqual(merged.futurePlatformOption, 'default');
  assert.strictEqual(merged.fullscreen, 'F11');
  assert.strictEqual(merged.swfLog, undefined);
  assert.strictEqual(merged.grimliteMaidUnfollow, 'Alt+Shift+N');
});
