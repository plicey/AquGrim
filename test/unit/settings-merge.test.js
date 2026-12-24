const assert = require('assert');
const merge = require('../../res/platform/settings-merge.js');

test('mergeLoadedSettings: plugin slice overlays plugin keys; platform top-level wins', () => {
  const merged = merge.mergeLoadedSettings({
    activePluginId: 'adventure-quest-worlds',
    platformDefaults: {
      settings: 'Alt+9',
      fullscreen: 'F11',
      newAqw: 'Alt+N'
    },
    pluginDefaults: {
      newAqw: 'Alt+N',
      playerCharacter: '',
      autoSync: false
    },
    topLevel: {
      settings: 'Alt+0',
      newAqw: 'Alt+N',
      playerCharacter: 'LegacyHero',
      plugins: {
        'adventure-quest-worlds': {
          newAqw: 'Alt+Shift+N',
          playerCharacter: 'PluginHero',
          settings: 'SHOULD_IGNORE'
        }
      }
    },
    plugins: {
      'adventure-quest-worlds': {
        newAqw: 'Alt+Shift+N',
        playerCharacter: 'PluginHero',
        settings: 'SHOULD_IGNORE'
      }
    }
  });
  assert.strictEqual(merged.settings, 'Alt+0');
  assert.strictEqual(merged.newAqw, 'Alt+Shift+N');
  assert.strictEqual(merged.playerCharacter, 'PluginHero');
  assert.strictEqual(merged.fullscreen, 'F11');
});

test('mergeLoadedSettings falls back to top-level plugin keys when slice empty', () => {
  const merged = merge.mergeLoadedSettings({
    activePluginId: 'adventure-quest-worlds',
    platformDefaults: { fullscreen: 'F11' },
    pluginDefaults: { playerCharacter: '' },
    topLevel: { playerCharacter: 'OnlyTop' },
    plugins: {}
  });
  assert.strictEqual(merged.playerCharacter, 'OnlyTop');
});

test('splitSavePatch dual-writes plugin keys and keeps platform top-level', () => {
  const next = merge.splitSavePatch(
    {
      settings: 'Alt+0',
      playerCharacter: 'Hero',
      newAqw: 'Alt+N'
    },
    'adventure-quest-worlds',
    {
      settings: 'Alt+9',
      playerCharacter: 'Old'
    }
  );
  assert.strictEqual(next.settings, 'Alt+0');
  assert.strictEqual(next.playerCharacter, 'Hero');
  assert.strictEqual(next.plugins['adventure-quest-worlds'].playerCharacter, 'Hero');
  assert.strictEqual(next.plugins['adventure-quest-worlds'].newAqw, 'Alt+N');
  assert.strictEqual(next.plugins['adventure-quest-worlds'].settings, undefined);
});
