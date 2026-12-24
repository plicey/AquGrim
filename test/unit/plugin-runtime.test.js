const assert = require('assert');
const path = require('path');

const platform = require('../../res/platform');
const runtime = platform.pluginRuntime;

function fakeHost(state, pluginRoot) {
  return {
    pluginRoot: pluginRoot || path.join(__dirname, '../fixtures/sample-plugin'),
    _getState: function () {
      return state;
    }
  };
}

test('Ruffle render mode preserves the same-origin game URL', async function () {
  runtime.clear();
  let renderMode = 'flash';
  runtime.setDependencies({
    instances: { newBrowserWindow: function () { return {}; } },
    settings: function () {
      return { renderMode: renderMode };
    },
    constant: { customSwfUrl: '', activeCustomSwfPath: '' },
    createOriginProxy: function () {
      return {
        listen: function () {
          return Promise.resolve('http://127.0.0.1:41000');
        },
        close: function () {
          return Promise.resolve();
        }
      };
    }
  });
  runtime.adopt(
    fakeHost({
      primaryGame: {
        id: 'main',
        getUrl: function () {
          return 'https://game.example/game/gamefiles/Loader4.swf?ver=b';
        },
        isGameUrl: function () {
          return true;
        }
      },
      launches: [],
      gameOrigin: { routes: [{ prefix: '/', origin: 'https://game.example' }] },
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );
  await runtime.startGameOrigin();
  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'http://127.0.0.1:41000/game/gamefiles/Loader4.swf?ver=b'
  );
  renderMode = 'ruffle';
  assert.strictEqual(runtime.getPrimaryUrl(), 'http://127.0.0.1:41000/game/gamefiles/Loader4.swf?ver=b');
  await runtime.stopGameOrigin();
});

test('plugin-runtime starts the declared game origin and routes the game URL through it', async () => {
  runtime.clear();
  const started = [];
  const wrapperBases = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url) {
        return { url: url };
      }
    },
    constant: {
      customSwfUrl: '',
      activeCustomSwfPath: '',
      swfWrapperPath: '/app/res/swf_wrapper.html',
      setSwfWrapperBase: function (base) {
        wrapperBases.push(base);
      }
    },
    settings: function () {
      return {};
    },
    createOriginProxy: function (opts) {
      started.push(opts);
      return {
        listen: function () {
          return Promise.resolve('http://127.0.0.1:40000');
        },
        close: function () {
          return Promise.resolve();
        }
      };
    }
  });
  runtime.adopt(
    fakeHost({
      primaryGame: {
        id: 'main',
        getUrl: function () {
          return 'https://game.example/game/gamefiles/Loader4.swf?ver=b';
        },
        isGameUrl: function (url) {
          return url.indexOf('https://game.example/game/') === 0;
        }
      },
      launches: [],
      flashTrust: true,
      gameOrigin: {
        routes: [{ prefix: '/', origin: 'https://game.example' }]
      },
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );

  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'https://game.example/game/gamefiles/Loader4.swf?ver=b',
    'before the origin is up, the plugin URL is untouched'
  );
  await runtime.startGameOrigin();
  assert.deepStrictEqual(started[0].routes, [{ prefix: '/', origin: 'https://game.example' }]);
  // The page that embeds the game is served from the same origin as the game, not file://.
  assert.deepStrictEqual(started[0].files, { '/wrapper.html': '/app/res/swf_wrapper.html' });
  assert.deepStrictEqual(wrapperBases, ['http://127.0.0.1:40000/wrapper.html']);
  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'http://127.0.0.1:40000/game/gamefiles/Loader4.swf?ver=b',
    'the game is served from loopback, path preserved'
  );
  // A game whose hosts are not a plain mirror says how its URL maps; the platform asks.
  const delegated = [];
  runtime.getPrimaryGame().toServeFromOrigin = function (url, baseUrl) {
    delegated.push(url);
    return baseUrl + '/proxied/game/gamefiles/Loader4.swf';
  };
  assert.strictEqual(runtime.getPrimaryUrl(), 'http://127.0.0.1:40000/proxied/game/gamefiles/Loader4.swf');
  assert.deepStrictEqual(delegated, ['https://game.example/game/gamefiles/Loader4.swf?ver=b']);
  delete runtime.getPrimaryGame().toServeFromOrigin;
  assert.ok(
    runtime.getTrustedFlashUrls().indexOf('http://127.0.0.1:40000/game/gamefiles/Loader4.swf?ver=b') !== -1,
    'the plugin lists the origin URL as a game URL, so it is in the trust list'
  );
  // A local SWF override still wins: the origin is a route to the plugin's game, not a mode.
  runtime.setDependencies({ constant: { customSwfUrl: 'file:///custom.swf', activeCustomSwfPath: '' } });
  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///custom.swf');
  runtime.setDependencies({
    constant: {
      customSwfUrl: '',
      activeCustomSwfPath: '',
      swfWrapperPath: '/app/res/swf_wrapper.html',
      setSwfWrapperBase: function (base) {
        wrapperBases.push(base);
      }
    }
  });
  await runtime.stopGameOrigin();
  assert.deepStrictEqual(wrapperBases, [
    'http://127.0.0.1:40000/wrapper.html',
    ''
  ], 'stopping the origin restores the file:// wrapper');
  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'https://game.example/game/gamefiles/Loader4.swf?ver=b',
    'stopping the origin restores the plugin URL'
  );
});

test('plugin-runtime getPrimaryUrl prefers customUrl then primary getUrl', () => {
  runtime.clear();
  const opened = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url, isMain) {
        opened.push({ url: url, isMain: !!isMain });
        return { id: opened.length };
      }
    },
    constant: {
      customSwfUrl: '',
      isOldAqlite: false
    },
    BrowserWindow: {
      getFocusedWindow: function () {
        return null;
      }
    }
  });

  runtime.adopt(
    fakeHost({
      primaryGame: {
        id: 'p1',
        getUrl: function () {
          return 'https://plugin.example/game.swf';
        },
        isGameUrl: function (url) {
          return url.indexOf('https://plugin.example/game.swf') === 0;
        }
      },
      launches: [
        {
          id: 'alt',
          getUrl: function () {
            return 'https://plugin.example/alt.swf';
          },
          flashTrust: true
        }
      ],
      trustedFlashUrls: ['https://plugin.example/game.swf'],
      keybinds: [],
      keybindDefaults: { newGame: 'Alt+N' },
      featureWindows: []
    }),
    { id: 'sample', name: 'Sample' }
  );

  assert.strictEqual(runtime.getPrimaryUrl(), 'https://plugin.example/game.swf');
  assert.strictEqual(runtime.isGameUrl('https://plugin.example/game.swf'), true);
  assert.strictEqual(runtime.isGameUrl('https://plugin.example/alt.swf'), true);
  assert.strictEqual(runtime.isGameUrl('https://evil.example/x.swf'), false);

  runtime.openPrimaryGame({ isMainWin: true });
  runtime.openLaunch('alt');
  runtime.openUrl('https://plugin.example/page', 'new-window');
  assert.strictEqual(opened.length, 3);
  assert.strictEqual(opened[0].url, 'https://plugin.example/game.swf');
  assert.strictEqual(opened[0].isMain, true);
  assert.strictEqual(opened[1].url, 'https://plugin.example/alt.swf');
  assert.strictEqual(opened[2].url, 'https://plugin.example/page');

  const trusted = runtime.getTrustedFlashUrls();
  assert.ok(trusted.indexOf('https://plugin.example/game.swf') !== -1);
  assert.ok(trusted.indexOf('https://plugin.example/alt.swf') !== -1);
});

test('plugin-runtime openUrl in-place uses focused window loadURL', () => {
  runtime.clear();
  let loaded = null;
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function () {
        throw new Error('should not open new window');
      }
    },
    constant: { customSwfUrl: '', isOldAqlite: false },
    BrowserWindow: {
      getFocusedWindow: function () {
        return {
          isDestroyed: function () {
            return false;
          },
          loadURL: function (url) {
            loaded = url;
          }
        };
      }
    }
  });
  runtime.adopt(
    fakeHost({
      primaryGame: {
        getUrl: function () {
          return 'https://x';
        },
        isGameUrl: function () {
          return false;
        }
      },
      launches: [],
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'x' }
  );

  runtime.openUrl('https://in-place.example/', 'in-place');
  assert.strictEqual(loaded, 'https://in-place.example/');
});

test('createHostWindowDeps exposes wired window helpers', () => {
  runtime.clear();
  const deps = runtime.createHostWindowDeps();
  assert.strictEqual(typeof deps.openPrimaryGame, 'function');
  assert.strictEqual(typeof deps.openLaunch, 'function');
  assert.strictEqual(typeof deps.openUrl, 'function');
  assert.strictEqual(typeof deps.openFeatureWindow, 'function');
});

test('main.js boots primary URL from pluginRuntime', () => {
  const fs = require('fs');
  const mainSrc = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
  assert.ok(mainSrc.indexOf('pluginRuntime.getPrimaryUrl') !== -1);
  assert.ok(mainSrc.indexOf('createHostWindowDeps') !== -1);
  assert.ok(mainSrc.indexOf('pluginRuntime.adopt') !== -1);
  assert.ok(mainSrc.indexOf('applyFlashTrust') !== -1);
});

test('instances.js and const.js ask the active plugin about games and know no game themselves', () => {
  const fs = require('fs');
  const instancesSrc = fs.readFileSync(path.join(__dirname, '../../res/instances.js'), 'utf8');
  const constSrc = fs.readFileSync(path.join(__dirname, '../../res/const.js'), 'utf8');

  assert.ok(instancesSrc.indexOf("require('./platform').pluginRuntime") !== -1);
  assert.ok(instancesSrc.indexOf('runtime.findGameEntry(url)') !== -1);
  assert.ok(constSrc.indexOf("require('./platform').pluginRuntime.findGameEntry(swfUrl)") !== -1);

  // No AQW / DragonFable knowledge left in the platform.
  assert.strictEqual(instancesSrc.indexOf('_isTestingAqwUrl'), -1);
  assert.strictEqual(instancesSrc.indexOf('df_url'), -1);
  assert.strictEqual(instancesSrc.indexOf('constant.mainPath'), -1);
  assert.strictEqual(constSrc.indexOf('aqwUrls'), -1);
  assert.strictEqual(constSrc.indexOf('plugins/adventure-quest-worlds'), -1);
});

test('renderer permission requests are denied by default', () => {
  const policy = require('../../res/permission-policy.js');
  const handler = policy.createPermissionRequestHandler();
  const answers = [];
  ['media', 'display-capture', 'notifications', 'geolocation'].forEach(function (permission) {
    handler({}, permission, function (allowed) { answers.push(allowed); });
  });
  assert.deepStrictEqual(answers, [false, false, false, false]);
});

test('plugin-runtime isGameUrl drives eligibility for adopted primary and launches', () => {
  runtime.clear();
  let gameUrlCalls = 0;
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function () {
        return {};
      }
    },
    constant: {
      customSwfUrl: '',
      isOldAqlite: false
    }
  });
  runtime.adopt(
    fakeHost({
      primaryGame: {
        getUrl: function () {
          return 'https://plugin.example/game.swf';
        },
        isGameUrl: function (url) {
          gameUrlCalls++;
          return url.indexOf('https://plugin.example/game.swf') === 0;
        }
      },
      launches: [
        {
          id: 'side',
          getUrl: function () {
            return 'https://plugin.example/side.swf';
          }
        }
      ],
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );

  assert.strictEqual(runtime.getPrimaryGame() != null, true);
  assert.strictEqual(runtime.isGameUrl('https://plugin.example/game.swf?ver=1'), true);
  assert.ok(gameUrlCalls >= 1, 'primary isGameUrl consulted');
  assert.strictEqual(runtime.isGameUrl('https://plugin.example/side.swf'), true);
  assert.strictEqual(runtime.isGameUrl('https://other.example/nope.swf'), false);

  runtime.clear();
  assert.strictEqual(runtime.getPrimaryGame(), null);
  // Without an adopted plugin nothing is a game: the platform has no built-in game.
  assert.strictEqual(runtime.isGameUrl('https://fallback.example/game.swf'), false);
  assert.strictEqual(runtime.isGameUrl('https://plugin.example/game.swf'), false);
  assert.strictEqual(runtime.getPrimaryUrl(), '');
});

test('openFeatureWindow path consults pluginRuntime.getFeatureWindow', () => {
  const fs = require('fs');
  const instancesSrc = fs.readFileSync(path.join(__dirname, '../../res/instances.js'), 'utf8');
  assert.ok(instancesSrc.indexOf('getFeatureWindow') !== -1);
  assert.ok(instancesSrc.indexOf('featureWindows.open(featureId, pluginDef, pluginRoot)') !== -1);
  assert.ok(instancesSrc.indexOf("require('./platform').pluginRuntime") !== -1);

  runtime.clear();
  runtime.adopt(
    fakeHost({
      primaryGame: null,
      launches: [],
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: [
        {
          id: 'reminders',
          title: 'Reminders',
          url: 'file:///reminders.html',
          config: { width: 1 }
        }
      ]
    }),
    { id: 'sample' }
  );
  const def = runtime.getFeatureWindow('reminders');
  assert.ok(def);
  assert.strictEqual(def.title, 'Reminders');
  assert.strictEqual(runtime.getFeatureWindow('settings'), null);
});

test('plugin-runtime applyFlashTrust refreshes trust list', () => {
  runtime.clear();
  const added = [];
  let emptied = false;
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function () {
        return {};
      }
    },
    constant: { customSwfUrl: '', isOldAqlite: false }
  });
  runtime.adopt(
    fakeHost({
      primaryGame: {
        getUrl: function () {
          return 'https://plugin.example/game.swf';
        },
        isGameUrl: function () {
          return false;
        }
      },
      launches: [],
      trustedFlashUrls: ['https://plugin.example/game.swf', 'https://plugin.example/extra.swf'],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );

  runtime.applyFlashTrust({
    refreshTrust: function (urls) {
      emptied = true;
      urls.forEach(function (u) {
        added.push(u);
      });
    }
  });
  assert.strictEqual(emptied, true);
  assert.ok(added.indexOf('https://plugin.example/game.swf') !== -1);
  assert.ok(added.indexOf('https://plugin.example/extra.swf') !== -1);
});

test('findGameEntry resolves primary vs launch and exposes wrap/standalone', () => {
  runtime.clear();
  runtime.setDependencies({ constant: { customSwfUrl: '', isOldAqlite: false } });
  const primary = {
    id: 'main',
    getUrl: function () {
      return 'https://plugin.example/Loader9.swf?ver=z';
    },
    isGameUrl: function (url) {
      return url.indexOf('https://plugin.example/Loader') === 0;
    },
    wrap: { preferDirectWmode: true }
  };
  const side = {
    id: 'side',
    standalone: true,
    getUrl: function () {
      return 'https://plugin.example/side.swf?ver=1';
    },
    wrap: { wmode: 'opaque', scale: 'showall' }
  };
  runtime.adopt(
    fakeHost({
      primaryGame: primary,
      launches: [side],
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );

  assert.strictEqual(runtime.findGameEntry('https://plugin.example/Loader9.swf?ver=z'), primary);
  // A cache-busted variant of a launch URL still resolves to that launch.
  assert.strictEqual(runtime.findGameEntry('https://plugin.example/side.swf?ver=777'), side);
  assert.strictEqual(runtime.findGameEntry('https://other.example/x.swf'), null);
  assert.strictEqual(runtime.isStandaloneUrl('https://plugin.example/side.swf?ver=1'), true);
  assert.strictEqual(runtime.isStandaloneUrl('https://plugin.example/Loader9.swf?ver=z'), false);
  assert.deepStrictEqual(runtime.getWrapForUrl('https://plugin.example/side.swf?ver=1'), {
    wmode: 'opaque',
    scale: 'showall'
  });
  assert.strictEqual(runtime.getWrapForUrl('https://other.example/x.swf'), null);
});

test('local SWF override beats the plugin primary and is still recognised as the game', () => {
  runtime.clear();
  runtime.setDependencies({
    constant: {
      customSwfUrl: 'file:///C:/data/aqlite_old.swf',
      activeCustomSwfPath: 'C:\\data\\aqlite_old.swf',
      isOldAqlite: true
    }
  });
  const primary = {
    id: 'main',
    getUrl: function () {
      return 'https://plugin.example/Loader9.swf';
    },
    isGameUrl: function () {
      return false;
    }
  };
  runtime.adopt(
    fakeHost({
      primaryGame: primary,
      launches: [],
      trustedFlashUrls: [],
      keybinds: [],
      keybindDefaults: {},
      featureWindows: []
    }),
    { id: 'sample' }
  );

  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///C:/data/aqlite_old.swf');
  assert.strictEqual(runtime.findGameEntry('file:///C:/data/aqlite_old.swf'), primary);
  assert.strictEqual(runtime.isGameUrl('file:///C:/data/aqlite_old.swf'), true);
});

test('game origin keeps its port across restarts so Ruffle saves keep the same origin', async () => {
  const fs = require('fs');
  const os = require('os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-save-test-'));
  const ports = [];
  runtime.clear();
  runtime.setDependencies({
    constant: { appDataDirectory: directory },
    createOriginProxy: () => ({
      listen: async port => { ports.push(port); return 'http://127.0.0.1:' + (port || 42001); },
      close: async () => {}
    })
  });
  const declaration = { routes: [{ prefix: '/', origin: 'https://game.example' }] };
  try {
    await runtime.startGameOrigin(declaration);
    await runtime.stopGameOrigin();
    await runtime.startGameOrigin(declaration);
    assert.deepStrictEqual(ports, [0, 42001]);
    await runtime.stopGameOrigin();
    fs.writeFileSync(path.join(directory, 'game-origin-port'), '0');
    await assert.rejects(async () => runtime.startGameOrigin(declaration), /Invalid saved game origin port/);
    assert.deepStrictEqual(ports, [0, 42001]);
  } finally {
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
