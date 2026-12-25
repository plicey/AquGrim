const assert = require('assert');
const fs = require('fs');
const path = require('path');

const runtime = require('../../res/platform/runtime.js');

function fakeState(state) {
  return Object.assign(
    {
      primaryGame: null,
      featureWindows: [],
      keybindDefaults: {},
      keybinds: [],
      gameChrome: null,
      gamePage: null,
      menus: []
    },
    state || {}
  );
}

function setConstant(extra) {
  runtime.setDependencies({
    constant: Object.assign(
      {
        customSwfUrl: '',
        activeCustomSwfPath: '',
        swfWrapperPath: '/app/res/swf_wrapper.html',
        ruffleFiles: { '/ruffle-wrapper.html': '/app/res/ruffle_wrapper.html' },
        appDataDirectory: ''
      },
      extra || {}
    )
  });
}

test('runtime starts the declared game origin and routes the game URL through it', async () => {
  runtime.clear();
  const started = [];
  const wrapperBases = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url) {
        return { url: url };
      }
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
  setConstant({
    setSwfWrapperBase: function (base) {
      wrapperBases.push(base);
    },
    setRuffleWrapperBase: function () {}
  });
  runtime.setState(
    fakeState({
      primaryGame: {
        id: 'main',
        getUrl: function () {
          return 'https://game.example/game/gamefiles/Loader4.swf?ver=b';
        },
        isGameUrl: function (url) {
          return url.indexOf('https://game.example/game/') === 0;
        }
      },
      gameOrigin: {
        routes: [{ prefix: '/', origin: 'https://game.example' }]
      }
    })
  );

  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'https://game.example/game/gamefiles/Loader4.swf?ver=b',
    'before the origin is up, the client URL is untouched'
  );
  await runtime.startGameOrigin();
  assert.deepStrictEqual(started[0].routes, [{ prefix: '/', origin: 'https://game.example' }]);
  assert.deepStrictEqual(started[0].files, {
    '/wrapper.html': '/app/res/swf_wrapper.html',
    '/ruffle-wrapper.html': '/app/res/ruffle_wrapper.html'
  });
  assert.deepStrictEqual(wrapperBases, ['http://127.0.0.1:40000/wrapper.html']);
  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'http://127.0.0.1:40000/game/gamefiles/Loader4.swf?ver=b',
    'the game is served from loopback, path preserved'
  );
  const delegated = [];
  runtime.getPrimaryGame().toServeFromOrigin = function (url, baseUrl) {
    delegated.push(url);
    return baseUrl + '/proxied/game/gamefiles/Loader4.swf';
  };
  assert.strictEqual(runtime.getPrimaryUrl(), 'http://127.0.0.1:40000/proxied/game/gamefiles/Loader4.swf');
  assert.deepStrictEqual(delegated, ['https://game.example/game/gamefiles/Loader4.swf?ver=b']);
  delete runtime.getPrimaryGame().toServeFromOrigin;

  setConstant({
    customSwfUrl: 'file:///custom.swf',
    activeCustomSwfPath: '/custom.swf',
    setSwfWrapperBase: function (base) {
      wrapperBases.push(base);
    },
    setRuffleWrapperBase: function () {}
  });
  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///custom.swf');
  setConstant({
    setSwfWrapperBase: function (base) {
      wrapperBases.push(base);
    },
    setRuffleWrapperBase: function () {}
  });
  await runtime.stopGameOrigin();
  assert.deepStrictEqual(
    wrapperBases,
    ['http://127.0.0.1:40000/wrapper.html', ''],
    'stopping the origin restores the file:// wrapper'
  );
  assert.strictEqual(
    runtime.getPrimaryUrl(),
    'https://game.example/game/gamefiles/Loader4.swf?ver=b',
    'stopping the origin restores the client URL'
  );
});

test('runtime getPrimaryUrl prefers custom SWF, then customUrl, then primary getUrl', () => {
  runtime.clear();
  const opened = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url, isMain) {
        opened.push({ url: url, isMain: !!isMain });
        return { id: opened.length };
      }
    },
    BrowserWindow: {
      getFocusedWindow: function () {
        return null;
      }
    }
  });
  setConstant();
  runtime.setState(
    fakeState({
      primaryGame: {
        id: 'p1',
        getUrl: function () {
          return 'https://client.example/game.swf';
        },
        isGameUrl: function (url) {
          return url.indexOf('https://client.example/game.swf') === 0;
        }
      },
      keybindDefaults: { newGame: 'Alt+N' }
    })
  );

  assert.strictEqual(runtime.getPrimaryUrl(), 'https://client.example/game.swf');
  assert.strictEqual(runtime.isGameUrl('https://client.example/game.swf'), true);
  assert.strictEqual(runtime.isGameUrl('https://evil.example/x.swf'), false);
  runtime.openPrimaryGame({ isMainWin: true });
  runtime.openUrl('https://client.example/page', 'new-window');
  assert.strictEqual(opened.length, 2);
  assert.strictEqual(opened[0].url, 'https://client.example/game.swf');
  assert.strictEqual(opened[0].isMain, true);
  assert.strictEqual(opened[1].url, 'https://client.example/page');

  setConstant({ customSwfUrl: 'file:///data/custom-game.swf', activeCustomSwfPath: '/data/custom-game.swf' });
  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///data/custom-game.swf');
  assert.strictEqual(runtime.isGameUrl('file:///data/custom-game.swf'), true);
  runtime.setDependencies({
    constant: { customSwfUrl: '', activeCustomSwfPath: '' },
    getCustomUrl: function () {
      return 'https://custom.example/loader.swf';
    }
  });
  assert.strictEqual(runtime.getPrimaryUrl(), 'https://custom.example/loader.swf');
  runtime.setDependencies({
    constant: {
      customSwfUrl: 'file:///data/custom-game.swf',
      activeCustomSwfPath: '/data/custom-game.swf'
    }
  });
  assert.strictEqual(runtime.getPrimaryUrl(), 'file:///data/custom-game.swf', 'custom SWF beats customUrl');
  runtime.setDependencies({ constant: { customSwfUrl: '', activeCustomSwfPath: '' } });
  assert.strictEqual(runtime.getPrimaryUrl(), 'https://custom.example/loader.swf', 'customUrl beats the primary game');
  runtime.setDependencies({
    getCustomUrl: function () {
      return '';
    },
    constant: { customSwfUrl: '', activeCustomSwfPath: '' }
  });
  assert.strictEqual(runtime.getPrimaryUrl(), 'https://client.example/game.swf');
});

test('runtime clear resets the customUrl provider', () => {
  runtime.clear();
  runtime.setDependencies({
    getCustomUrl: function () {
      return 'https://stale.example/x.swf';
    }
  });
  const primary = {
    id: 'p',
    getUrl: function () {
      return 'https://client.example/game.swf';
    },
    isGameUrl: function () {
      return true;
    }
  };
  runtime.setState(fakeState({ primaryGame: primary }));
  assert.strictEqual(runtime.getPrimaryUrl(), 'https://stale.example/x.swf');
  runtime.clear();
  runtime.setState(fakeState({ primaryGame: primary }));
  assert.strictEqual(runtime.getPrimaryUrl(), 'https://client.example/game.swf');
});

test('main wires the live customUrl provider for runtime', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
  assert.ok(/getCustomUrl:\s*function/.test(mainSrc));
  assert.ok(/keyb\.keybinds && keyb\.keybinds\.customUrl/.test(mainSrc));
});

test('runtime openUrl in-place uses focused window loadURL', () => {
  runtime.clear();
  let loaded = null;
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function () {
        throw new Error('should not open new window');
      }
    },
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
  setConstant();
  runtime.setState(
    fakeState({
      primaryGame: {
        getUrl: function () {
          return 'https://x';
        },
        isGameUrl: function () {
          return false;
        }
      }
    })
  );
  runtime.openUrl('https://in-place.example/', 'in-place');
  assert.strictEqual(loaded, 'https://in-place.example/');
});

test('runtime openPrimaryGame/openUrl/openExternal dedupe rapid duplicates', () => {
  runtime.clear();
  const opened = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url) {
        opened.push(url);
        return { url: url };
      }
    },
    BrowserWindow: {
      getFocusedWindow: function () {
        return null;
      }
    }
  });
  setConstant();
  runtime.setState(
    fakeState({
      primaryGame: {
        getUrl: function () {
          return 'https://dedupe-active.example/game.swf';
        },
        isGameUrl: function (url) {
          return url === 'https://dedupe-active.example/game.swf';
        }
      }
    })
  );
  assert.ok(runtime.openPrimaryGame({ isMainWin: true }));
  assert.strictEqual(
    runtime.openPrimaryGame({ isMainWin: true }),
    null,
    'second primary open within the window is suppressed'
  );
  assert.strictEqual(opened.length, 1);
  const url = 'https://dedupe-open.example/page';
  assert.ok(runtime.openUrl(url));
  assert.strictEqual(runtime.openUrl(url), null, 'second open within the window is suppressed');
  assert.strictEqual(opened.length, 2);
  // Different URL is not suppressed.
  assert.ok(runtime.openUrl(url + '?v=2'));
  assert.strictEqual(opened.length, 3);
});

test('runtime openPrimaryGame owns primary window dedupe and does not open a second path', () => {
  runtime.clear();
  const opened = [];
  runtime.setDependencies({
    instances: {
      newBrowserWindow: function (url, isMain) {
        opened.push({ url: url, isMain: !!isMain });
        return { url: url };
      }
    }
  });
  setConstant();
  runtime.setState(
    fakeState({
      primaryGame: {
        getUrl: function () {
          return 'https://primary-dedupe.example/game.swf';
        },
        isGameUrl: function (url) {
          return url === 'https://primary-dedupe.example/game.swf';
        }
      }
    })
  );
  const first = runtime.openPrimaryGame({ isMainWin: true });
  assert.ok(first);
  assert.strictEqual(first.url, 'https://primary-dedupe.example/game.swf');
  assert.strictEqual(runtime.openPrimaryGame({ isMainWin: true }), null);
  assert.strictEqual(opened.length, 1, 'a suppressed primary open must not reach newBrowserWindow');
  assert.strictEqual(opened[0].isMain, true);
});

test('runtime openExternal requires http(s)', async () => {
  runtime.clear();
  assert.throws(function () {
    runtime.openExternal('file:///tmp/x');
  }, /http\(s\)/);
});

test('runtime keys, menus, chrome, page and feature windows come from state', () => {
  runtime.clear();
  const primary = {
    id: 'main',
    getUrl: function () {
      return 'https://client.example/game.swf';
    },
    isGameUrl: function (url) {
      return url.indexOf('https://client.example/game.swf') === 0;
    },
    wrap: { preferDirectWmode: true }
  };
  const feature = { id: 'sample-tool', title: 'Sample tool', url: 'file:///sample.html', config: { width: 1 } };
  const chrome = {
    height: 27,
    controls: function () {
      return [];
    },
    state: function () {},
    action: function () {}
  };
  const page = { script: 'void 0;', onMessage: function () {} };
  const contributor = function () {
    return [];
  };
  const state = fakeState({
    primaryGame: primary,
    featureWindows: [feature],
    keybindDefaults: { a: 'Alt+A' },
    keybinds: [
      {
        id: 'act',
        action: function () {
          return 7;
        }
      }
    ],
    gameChrome: chrome,
    gamePage: page,
    menus: [contributor]
  });
  runtime.setState(state);
  setConstant();
  assert.strictEqual(runtime.getKeybindDefaults().a, 'Alt+A');
  assert.strictEqual(runtime.listKeybindBindings().length, 1);
  assert.strictEqual(runtime.getState().keybinds[0].action(), 7);
  assert.strictEqual(runtime.getFeatureWindow('sample-tool'), feature);
  assert.strictEqual(runtime.getFeatureWindow('settings'), null);
  assert.strictEqual(runtime.getState().featureWindows[0], feature);
  assert.strictEqual(runtime.getGameChrome(), chrome);
  assert.strictEqual(runtime.getGamePage(), page);
  assert.deepStrictEqual(runtime.listMenus(), [contributor]);
  assert.strictEqual(runtime.findGameEntry('https://client.example/game.swf'), primary);
  assert.strictEqual(runtime.findGameEntry('https://other.example/x.swf'), null);
  assert.strictEqual(runtime.getWrapForUrl, undefined);
  assert.strictEqual(runtime.isStandaloneUrl, undefined);
  assert.strictEqual(runtime.getKeybindAction, undefined);
  assert.strictEqual(runtime.listFeatureWindows, undefined);
  assert.strictEqual(runtime.toLocalOrigin, undefined);
});

test('runtime getGameWindow picks the latest window whose URL is the game', () => {
  runtime.clear();
  const windows = [
    {
      id: 1,
      aquaStarSwfUrl: 'https://client.example/game.swf',
      isDestroyed: function () {
        return false;
      }
    },
    {
      id: 2,
      aquaStarSwfUrl: 'file:///feature.html',
      isDestroyed: function () {
        return false;
      }
    },
    {
      id: 3,
      aquaStarSwfUrl: 'https://client.example/game.swf?ver=2',
      isDestroyed: function () {
        return true;
      }
    }
  ];
  runtime.setDependencies({
    BrowserWindow: {
      getAllWindows: function () {
        return windows;
      }
    }
  });
  setConstant();
  runtime.setState(
    fakeState({
      primaryGame: {
        getUrl: function () {
          return 'https://client.example/game.swf';
        },
        isGameUrl: function (url) {
          return url.indexOf('https://client.example/game.swf') === 0;
        }
      }
    })
  );
  assert.strictEqual(runtime.getGameWindow().id, 1);
  windows.push({
    id: 4,
    aquaStarSwfUrl: 'https://client.example/game.swf?ver=3',
    isDestroyed: function () {
      return false;
    }
  });
  assert.strictEqual(runtime.getGameWindow().id, 4);
});

test('runtime exposes no legacy plugin runtime API', () => {
  [
    'adopt',
    'getPluginInfo',
    'getHost',
    'openLaunch',
    'getLaunch',
    'listLaunches',
    'fetchText',
    'getBrowserPreload',
    'applyFlashTrust',
    'getTrustedFlashUrls',
    'createHostWindowDeps'
  ].forEach(function (name) {
    assert.strictEqual(runtime[name], undefined, name + ' must be removed');
  });
  assert.strictEqual(typeof runtime.createWindowDeps, 'function');
  assert.strictEqual(typeof runtime.setState, 'function');
});

test('game origin keeps its port across restarts so Ruffle saves keep the same origin', async () => {
  const fs = require('fs');
  const os = require('os');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'origin-save-test-'));
  const ports = [];
  runtime.clear();
  runtime.setDependencies({
    constant: { appDataDirectory: directory },
    createOriginProxy: function () {
      return {
        listen: async function (port) {
          ports.push(port);
          return 'http://127.0.0.1:' + (port || 42001);
        },
        close: async function () {}
      };
    }
  });
  const declaration = { routes: [{ prefix: '/', origin: 'https://game.example' }] };
  try {
    await runtime.startGameOrigin(declaration);
    await runtime.stopGameOrigin();
    await runtime.startGameOrigin(declaration);
    assert.deepStrictEqual(ports, [0, 42001]);
    await runtime.stopGameOrigin();
    fs.writeFileSync(path.join(directory, 'game-origin-port'), '0');
    await assert.rejects(async function () {
      return runtime.startGameOrigin(declaration);
    }, /Invalid saved game origin port/);
    assert.deepStrictEqual(ports, [0, 42001]);
  } finally {
    await runtime.stopGameOrigin();
    runtime.clear();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('main.js boots through the composition root and runtime, not plugin activation', () => {
  const mainSrc = fs.readFileSync(path.join(__dirname, '../../main.js'), 'utf8');
  assert.ok(mainSrc.indexOf("require('./src/app')") !== -1);
  assert.ok(mainSrc.indexOf('appRoot.boot(') !== -1);
  assert.ok(mainSrc.indexOf('platform.runtime.getPrimaryUrl()') !== -1);
  assert.ok(mainSrc.indexOf('applyWindowMenu(win, bootGameUrl)') !== -1);
  assert.ok(mainSrc.indexOf('platform.runtime.openPrimaryGame(') !== -1);
  assert.strictEqual(/if\s*\(!win\)\s*win\s*=\s*inst\.newBrowserWindow/.test(mainSrc), false);
  assert.ok(mainSrc.indexOf('applySessionRules') !== -1);
  assert.strictEqual(mainSrc.indexOf('pluginRuntime'), -1);
  assert.strictEqual(mainSrc.indexOf('activateSelected'), -1);
  assert.strictEqual(mainSrc.indexOf('[AquGrim:plugins]'), -1);
  assert.strictEqual(mainSrc.indexOf('plugins/'), -1);
});

test('instances.js and const.js ask the internal runtime about games and name no game', () => {
  const instancesSrc = fs.readFileSync(path.join(__dirname, '../../res/instances.js'), 'utf8');
  const constSrc = fs.readFileSync(path.join(__dirname, '../../res/const.js'), 'utf8');
  assert.ok(instancesSrc.indexOf("require('./platform').runtime") !== -1);
  assert.ok(instancesSrc.indexOf('runtime.getFeatureWindow') !== -1);
  assert.ok(instancesSrc.indexOf('runtime.findGameEntry') !== -1);
  assert.strictEqual(instancesSrc.indexOf('pluginRuntime'), -1);
  assert.strictEqual(instancesSrc.indexOf('navigationHooks'), -1);
  assert.ok(constSrc.indexOf("require('./platform').runtime.findGameEntry(swfUrl)") !== -1);
  assert.strictEqual(constSrc.indexOf('pluginRuntime'), -1);
  assert.strictEqual(constSrc.indexOf('plugins/'), -1);
});

test('renderer permission requests are denied by default', () => {
  const policy = require('../../res/permission-policy.js');
  const handler = policy.createPermissionRequestHandler();
  const answers = [];
  ['media', 'display-capture', 'notifications', 'geolocation'].forEach(function (permission) {
    handler({}, permission, function (allowed) {
      answers.push(allowed);
    });
  });
  assert.deepStrictEqual(answers, [false, false, false, false]);
});
