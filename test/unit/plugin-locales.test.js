const assert = require('assert');
const path = require('path');

const locale = require('../../res/locale.js');

test('platform locale catalogs keep chrome and omit removed companion feature namespaces', () => {
  ['en-US', 'pt-BR'].forEach((code) => {
    const platform = require(path.join(__dirname, '../../res/po', code + '.js'));
    assert.ok(platform.titleMessages && platform.titleMessages.doneSavedAs);
    assert.ok(platform.dialogMessages && platform.dialogMessages.aboutTitle);
    assert.ok(platform.settingsMessages && platform.settingsMessages.optionLabels.gameQuality);
    assert.ok(platform.settingsMessages.optionLabels.renderMode);
    assert.ok(platform.settingsMessages.labels.settings);
    assert.strictEqual(platform.remindersMessages, undefined);
    assert.strictEqual(platform.todoMessages, undefined);
    assert.strictEqual(platform.strategyMessages, undefined);
    assert.strictEqual(platform.inventoryMessages, undefined);
    assert.strictEqual(platform.wikiMessages, undefined);
    assert.strictEqual(platform.charPageStudioMessages, undefined);
  });
});

test('mergePluginLocales applies the client catalog without clobbering platformMessages', () => {
  locale.mergePluginLocales({
    'en-US': require('../../plugins/grimlite-parity/locales/en-US.js')
  });
  locale.detectLang('en-US', {
    help: 'F1',
    settings: 'Alt+9',
    about: 'Alt+F1',
    fullscreen: 'F11',
    reload: 'F5',
    reloadCache: 'Ctrl+F5',
    grimliteBank: 'Alt+B',
    grimliteBotManager: 'Alt+Shift+M',
    grimliteLoaders: 'Alt+Shift+L'
  });

  assert.strictEqual(locale.strings.logsMessages.title, 'Debug Log');
  assert.ok(locale.strings.settingsMessages.optionLabels.gameQuality);
  assert.ok(locale.strings.settingsMessages.labels.settings);
  assert.strictEqual(locale.strings.menuMessages.grimliteMenu, 'Client');
  assert.strictEqual(locale.strings.menuMessages.menuSettings, 'Settings');
  assert.ok(String(locale.strings.dialogMessages.helpDetail).indexOf('AquGrim (app)') !== -1);
  assert.ok(String(locale.strings.dialogMessages.helpDetail).indexOf('Bot - Bot Manager') !== -1);

  locale.strings.platformMessages = { keep: true };
  locale.mergePluginLocales({
    'en-US': {
      platformMessages: { keep: false, evil: true },
      extraMessages: { title: 'Merged' }
    }
  });
  assert.deepStrictEqual(locale.strings.platformMessages, { keep: true });
  assert.strictEqual(locale.strings.extraMessages.title, 'Merged');
});
