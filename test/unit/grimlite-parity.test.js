// The integrated AquGrim client: booted through the internal composition root, it owns the
// loopback bridge primary game, its feature windows, menus, keybinds and locales.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { bootClient } = require('../helpers/client-context.js');

const repoRoot = path.join(__dirname, '../..');
const clientRoot = path.join(repoRoot, 'src/client');
const appVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;

test('the client lives in src/client and there is no plugin directory or shim', () => {
  const entry = path.join(clientRoot, 'main.js');
  assert.ok(fs.existsSync(entry), 'the client entry must live in src/client');
  const client = require(entry);
  assert.strictEqual(typeof client.register, 'function');
  assert.strictEqual(client.CLIENT_ID, 'grimlite-parity');
  assert.ok(Array.isArray(client.BRIDGE_CALLBACKS) && client.BRIDGE_CALLBACKS.length === 20);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins')), false);
  assert.strictEqual(fs.existsSync(path.join(repoRoot, 'plugins/grimlite-parity/plugin.json')), false);
  ['bot', 'features', 'locales', 'bridge', 'assets', 'scripts', 'windows.js', 'bridge.js', 'game-origin.js'].forEach(
    function (name) {
      assert.ok(fs.existsSync(path.join(clientRoot, name)), name + ' must live in src/client');
    }
  );
});

test('the unused placeholder feature page and its locale title are gone', () => {
  assert.strictEqual(
    fs.existsSync(path.join(clientRoot, 'features', 'placeholder')),
    false,
    'the unused placeholder page must be deleted'
  );
  const words = require(path.join(clientRoot, 'locales', 'en-US.js'));
  assert.strictEqual(words.windowTitles.placeholder, undefined);
});

test('boot registers the primary bridge game, feature windows, menus, keybinds and locales', async () => {
  const opened = [];
  const booted = await bootClient({
    appVersion: appVersion,
    deps: {
      openFeatureWindow: function (id) {
        opened.push(id);
        return {};
      }
    }
  });
  const state = booted.state;

  // The primary surface is the bridge SWF on the client's own loopback origin: the game and the
  // bridge must share an origin for the bridge to reach the game's classes at all.
  const primaryUrl = state.primaryGame.getUrl();
  assert.strictEqual(primaryUrl, 'http://127.0.0.1:41234/game/aqua-bridge.swf');
  assert.strictEqual(state.primaryGame.wrap.ruffleEligible, true);
  assert.strictEqual(state.primaryGame.wrap.ruffle.socket.serversApi, 'http://127.0.0.1:41234/game/api/data/servers');
  assert.strictEqual(state.primaryGame.isGameUrl(primaryUrl), true);
  assert.strictEqual(state.primaryGame.isGameUrl('https://example.com/other'), false);
  assert.strictEqual(state.primaryGame.isGameUrl('http://127.0.0.1:41234/game/other.swf'), false);

  // Feature windows, in the app's window conventions (sandboxed, no Flash, dark page).
  assert.ok(state.featureWindows.length >= 15);
  state.featureWindows.forEach(function (win) {
    const config = win.config;
    assert.strictEqual(config.webPreferences.sandbox, true, win.id + ' must be sandboxed');
    assert.strictEqual(config.webPreferences.plugins, false, win.id + ' must not load Flash');
    assert.strictEqual(config.webPreferences.contextIsolation, true, win.id + ' must isolate contexts');
    assert.strictEqual(config.webPreferences.nodeIntegration, false, win.id + ' must not expose Node');
    assert.strictEqual(config.useContentSize, true, win.id + ' sizes its content');
    assert.ok(/^file:\/\//.test(win.url), win.id + ' must be a local page');
  });

  // Its own menu entries open windows this client registered and nothing else.
  assert.ok(state.menus.length >= 1);
  const items = state.menus[0]({ labels: {}, keybinds: {} });
  assert.ok(items.length >= 1);
  const registeredIds = state.featureWindows.map(function (w) {
    return w.id;
  });
  const entries = [];
  items.forEach(function (menu) {
    if (menu.submenu) {
      assert.ok(
        menu.submenu.every(function (item) {
          return typeof item.click === 'function';
        })
      );
      entries.push.apply(entries, menu.submenu);
    } else {
      assert.strictEqual(typeof menu.click, 'function', menu.label + ' must open a window');
      entries.push(menu);
    }
  });
  entries.forEach(function (entry) {
    entry.click();
  });
  assert.ok(opened.length > 0, 'the menu opens at least one registered window');
  opened.forEach(function (id) {
    assert.ok(registeredIds.indexOf(id) !== -1, 'menu opened an unregistered window: ' + id);
  });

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
      state.keybinds.some(function (binding) {
        return binding.id === id;
      }),
      'missing keybind ' + id
    );
  });
  assert.ok(state.locales && state.locales['en-US']);
});

test('boot wires the bot engine to the shell seams through the internal context', async () => {
  const gameWindow = {
    isDestroyed: function () {
      return false;
    },
    webContents: {},
    getURL: function () {
      return 'about:blank';
    }
  };
  const booted = await bootClient({
    appVersion: appVersion,
    deps: {
      getGameWindow: function () {
        return gameWindow;
      },
      executeJavaScript: function (wc, source) {
        if (source.indexOf('.ready()') !== -1) return Promise.resolve(true);
        if (source.indexOf('__aquaAutoAttackAgent') !== -1) return Promise.resolve(true);
        if (source.indexOf('world.mapLoadInProgress') !== -1) {
          return Promise.resolve({ ok: true, value: 'false' });
        }
        return Promise.resolve({ ok: true, value: 'true' });
      }
    }
  });
  const handlers = {};
  booted.state.ipcHandlers.forEach(function (entry) {
    handlers[entry.channel] = entry.listener;
  });
  const enableChannel = 'plugin:grimlite-parity:botManagerEnable';
  const addChannel = 'plugin:grimlite-parity:botManagerAdd';
  assert.ok(handlers[enableChannel], 'the Bot Manager must be reachable when the client boots');

  assert.strictEqual(handlers[addChannel]({ sender: { id: 1 } }, 'btnStop', {}).refused, false);
  const enabled = await handlers[enableChannel]({ sender: { id: 1 } }, true);
  assert.strictEqual(enabled.enabled, true, enabled.error || 'the bot starts');
  await handlers[enableChannel]({ sender: { id: 1 } }, false);
  const state = await handlers['plugin:grimlite-parity:botManagerState']({ sender: { id: 1 } });
  assert.strictEqual(state.enabled, false, 'and stops again');
  assert.strictEqual(state.bot.running, false, 'its own running flag agrees');
});
