const assert = require('assert');
const path = require('path');

const locale = require('../../res/locale.js');

test('platform locale catalogs keep chrome and omit removed companion feature namespaces', () => {
  ['en-US', 'pt-BR'].forEach((code) => {
    const platform = require(path.join(__dirname, '../../res/po', code + '.js'));
    assert.ok(platform.dialogMessages && platform.dialogMessages.aboutTitle);
    assert.ok(platform.dialogMessages.helpTitle);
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

test('mergeClientLocales applies the client catalog without clobbering platformMessages', () => {
  locale.mergeClientLocales({
    'en-US': require('../../src/client/locales/en-US.js')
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
  locale.mergeClientLocales({
    'en-US': {
      platformMessages: { keep: false, evil: true },
      extraMessages: { title: 'Merged' }
    }
  });
  assert.deepStrictEqual(locale.strings.platformMessages, { keep: true });
  assert.strictEqual(locale.strings.extraMessages.title, 'Merged');
});

test('client helpDetail overrides platform help text and receives display keybinds', () => {
  locale.mergeClientLocales({
    'en-US': {
      dialogMessages: {
        helpDetail: function (keys) {
          return 'CLIENT HELP: ' + keys.help + ' / ' + keys.settings;
        }
      }
    }
  });
  locale.detectLang('en-US', { help: 'F1', settings: 'Alt+9' });
  const detail = String(locale.strings.dialogMessages.helpDetail);
  assert.strictEqual(detail, 'CLIENT HELP: F1 / Alt+9');
  assert.strictEqual(detail.indexOf('AquGrim (app)'), -1, 'platform copy must not replace a client override');
});

test('pt-BR platform strings combine with client en-US fallback and client pt-BR overrides', () => {
  locale.mergeClientLocales({
    'en-US': {
      dialogMessages: {
        helpDetailExtra: function () {
          return 'CLIENT EXTRA';
        }
      },
      menuMessages: { grimliteMenu: 'Client', packetsMenu: 'Packets' },
      logsMessages: { title: 'Debug Log' },
      settingsMessages: { labels: { extra: 'Extra' } }
    },
    'pt-BR': {
      menuMessages: { grimliteMenu: 'Cliente' }
    }
  });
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
  assert.ok(locale.strings.dialogMessages.helpTitle.indexOf('Ajuda') !== -1);
  assert.strictEqual(locale.strings.menuMessages.grimliteMenu, 'Cliente');
  assert.strictEqual(
    locale.strings.menuMessages.packetsMenu,
    'Packets',
    'missing pt-BR client keys fall back to en-US'
  );
  assert.strictEqual(locale.strings.menuMessages.menuSettings, 'Configurações');
  assert.strictEqual(locale.strings.logsMessages.title, 'Debug Log');
  assert.strictEqual(locale.strings.settingsMessages.labels.extra, 'Extra');
  const detail = String(locale.strings.dialogMessages.helpDetail);
  assert.ok(detail.indexOf('AquGrim (app)') !== -1);
  assert.ok(detail.indexOf('CLIENT EXTRA') !== -1);
});

test('About and Help copy mention neither plugins nor companion features', () => {
  const words = require('../../src/client/locales/en-US.js');
  const about = require('../../src/client/features/about/credits.js');
  const clientCopy = [
    JSON.stringify(words),
    words.dialogMessages.helpDetailExtra({}),
    about.ABOUT_SUMMARY,
    about.CREDITS_PROSE,
    JSON.stringify(about.teams()),
    JSON.stringify(about.creditLinks())
  ].join('\n');
  assert.strictEqual(/\bplugins?\b/i.test(clientCopy), false, 'client copy must not mention plugins');
  assert.strictEqual(/\bcompanion\b/i.test(clientCopy), false, 'client copy must not mention companion features');
  ['en-US', 'pt-BR'].forEach(function (code) {
    const platform = require('../../res/po/' + code + '.js');
    assert.strictEqual(
      /\bplugins?\b/i.test(JSON.stringify(platform)),
      false,
      code + ' platform copy must not mention plugins'
    );
    assert.strictEqual(
      /\bcompanion\b/i.test(JSON.stringify(platform)),
      false,
      code + ' platform copy must not mention companion features'
    );
  });
});
