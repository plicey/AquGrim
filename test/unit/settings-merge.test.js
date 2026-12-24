const assert = require('assert');
const merge = require('../../res/platform/settings-merge.js');

test('mergeLoadedSettings: plugin slice overlays plugin keys; platform top-level wins', () => {
  const merged = merge.mergeLoadedSettings({
    activePluginId: 'grimlite-parity',
    platformDefaults: {
      settings: 'Alt+9',
      fullscreen: 'F11'
    },
    pluginDefaults: {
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
          settings: 'SHOULD_IGNORE'
        }
      }
    },
    plugins: {
      'grimlite-parity': {
        grimliteMaidUnfollow: 'Alt+Shift+N',
        grimliteMaidStopAttack: 'PluginStop',
        settings: 'SHOULD_IGNORE'
      }
    }
  });
  assert.strictEqual(merged.settings, 'Alt+0');
  assert.strictEqual(merged.grimliteMaidUnfollow, 'Alt+Shift+N');
  assert.strictEqual(merged.grimliteMaidStopAttack, 'PluginStop');
  assert.strictEqual(merged.fullscreen, 'F11');
});

test('mergeLoadedSettings falls back to top-level plugin keys when slice empty', () => {
  const merged = merge.mergeLoadedSettings({
    activePluginId: 'grimlite-parity',
    platformDefaults: { fullscreen: 'F11' },
    pluginDefaults: { grimliteMaidStopAttack: 'Alt+Shift+X' },
    topLevel: { grimliteMaidStopAttack: 'OnlyTop' },
    plugins: {}
  });
  assert.strictEqual(merged.grimliteMaidStopAttack, 'OnlyTop');
});

test('splitSavePatch dual-writes plugin keys and keeps platform top-level', () => {
  const next = merge.splitSavePatch(
    {
      settings: 'Alt+0',
      grimliteMaidUnfollow: 'Alt+Shift+Y',
      grimliteMaidStopAttack: 'Alt+Shift+N'
    },
    'grimlite-parity',
    {
      settings: 'Alt+9',
      grimliteMaidUnfollow: 'Old'
    }
  );
  assert.strictEqual(next.settings, 'Alt+0');
  assert.strictEqual(next.grimliteMaidUnfollow, 'Alt+Shift+Y');
  assert.strictEqual(next.plugins['grimlite-parity'].grimliteMaidUnfollow, 'Alt+Shift+Y');
  assert.strictEqual(next.plugins['grimlite-parity'].grimliteMaidStopAttack, 'Alt+Shift+N');
  assert.strictEqual(next.plugins['grimlite-parity'].settings, undefined);
});
