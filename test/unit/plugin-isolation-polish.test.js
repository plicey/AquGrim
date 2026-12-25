const assert = require('assert');
const fs = require('fs');
const path = require('path');
const platform = require('../../res/platform');

test('instances titles come from the client game entry, never hard-coded', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../res/instances.js'), 'utf8');
  assert.ok(src.indexOf('_titleForGameEntry') !== -1);
  assert.ok(src.indexOf('entry.title(') !== -1);
  assert.strictEqual(src.indexOf('Adventure Quest Worlds'), -1);
  assert.strictEqual(src.indexOf('DragonFable'), -1);
});

test('the internal context exposes locale strings and the app icon path', () => {
  const context = platform.createAppContext({
    clientId: 'sample-client',
    appVersion: '1.0.0',
    appRootPath: path.join(__dirname, '../..'),
    appDataDirectory: path.join(__dirname, '../tmp-plugin-data'),
    bridgeCallbacks: [],
    deps: {}
  });
  assert.strictEqual(typeof context.getLocaleStrings, 'function');
  assert.strictEqual(typeof context.getLocaleStrings('missingMessages'), 'object');
  assert.strictEqual(typeof context.getAppIconPath, 'function');
  const icon = context.getAppIconPath();
  assert.ok(typeof icon === 'string' && icon.indexOf('Icon') !== -1);
  assert.strictEqual(typeof context.readPluginText, 'undefined');
  assert.strictEqual(typeof context.requirePermission, 'undefined');
  assert.strictEqual(typeof context.registerNavigationHooks, 'undefined');
  assert.strictEqual(typeof context.registerLaunches, 'undefined');
  assert.strictEqual(typeof context.net, 'undefined');
});

test('menu templates force registerAccelerator false to avoid double keybind fire', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../res/windows/menu.js'), 'utf8');
  assert.ok(src.indexOf('sanitizeMenuAccelerators') !== -1);
  assert.ok(src.indexOf('return sanitizeMenuAccelerators(template)') !== -1);
});

test('internal runtime dedupes duplicate window/external opens', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../res/platform/runtime.js'), 'utf8');
  assert.ok(src.indexOf('shouldSkipDuplicate') !== -1);
  assert.ok(src.indexOf('ACTION_DEDUP_MS') !== -1);
});

test('instances assigns per-window menus and suppresses duplicate opens', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../res/instances.js'), 'utf8');
  assert.ok(src.indexOf('_windowOpenGate') !== -1);
  assert.ok(src.indexOf('Suppressed duplicate newBrowserWindow') !== -1);
  assert.ok(src.indexOf('function applyWindowMenu') !== -1);
  assert.ok(src.indexOf('exports.applyWindowMenu') !== -1);
  const mainSrc = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
  assert.ok(mainSrc.indexOf('applyWindowMenu(win, bootGameUrl)') !== -1);
  assert.strictEqual(mainSrc.indexOf('activatePlugins'), -1);
});

test('locale resolveLangFile maps pt to pt-BR', () => {
  const locale = require('../../res/locale.js');
  locale.detectLang('pt', {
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
});
