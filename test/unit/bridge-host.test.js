// The internal app context's game bridge surface: attach/call/callMany, the client's callback
// list, and the game-page agent transport. No manifest or permission gate remains.
const assert = require('assert');
const platform = require('../../res/platform');

const CALLBACKS = ['getGameObject', 'callGameFunction', 'sendClientPacket'];

function makeContext(deps, bridgeCallbacks) {
  return platform.createAppContext({
    clientId: 'grimlite-parity',
    appVersion: '2.0.0',
    appDataDirectory: require('path').join(__dirname, '../tmp-plugin-data'),
    bridgeCallbacks: bridgeCallbacks || CALLBACKS,
    log: function () {},
    deps: deps || {}
  });
}

test('the context bridge attaches, calls and reuses the page channel', async () => {
  const executed = [];
  const win = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: 1 }
  };
  const context = makeContext({
    getGameWindow: function () {
      return win;
    },
    executeJavaScript: function (webContents, source) {
      executed.push(source);
      if (source.indexOf('probeNames') !== -1) return Promise.resolve(true);
      return Promise.resolve({ ok: true, value: '{"strFrame":"frame"}' });
    }
  });

  const attached = await context.bridge.attach();
  assert.strictEqual(attached.ok, true, attached.error);

  const result = await context.bridge.call('getGameObject', ['world.strFrame']);
  assert.strictEqual(result.ok, true, result.error);
  assert.strictEqual(result.value, '{"strFrame":"frame"}');
  assert.ok(
    executed.some(function (s) {
      return s.indexOf('"world.strFrame"') !== -1;
    }),
    'the argument reached the page'
  );
  assert.strictEqual(context.bridge.attachedWindow(), win);
});

test('a resolver fails cleanly when there is no game window', async () => {
  const context = makeContext({
    getGameWindow: function () {
      return null;
    },
    executeJavaScript: function () {
      return Promise.resolve(null);
    }
  });
  assert.deepStrictEqual(await context.bridge.call('getGameObject', ['world']), {
    ok: false,
    error: 'no game window'
  });
});

test('gamePage validates its agent and hands messages to the wired channel', () => {
  const sent = [];
  const context = makeContext({
    sendGamePageMessage: function (message) {
      sent.push(message);
      return { ok: true };
    }
  });
  assert.throws(function () {
    context.gamePage.register({});
  }, /needs a script string/);
  assert.throws(function () {
    context.gamePage.register({ script: 'void 0;', onMessage: 7 });
  }, /onMessage must be a function/);
  context.gamePage.register({ script: 'void 0;', onMessage: function () {} });
  assert.strictEqual(context.getState().gamePage.script, 'void 0;');
  assert.deepStrictEqual(context.gamePage.send({ type: 'start' }), { ok: true });
  assert.deepStrictEqual(sent, [{ type: 'start' }]);

  const unwired = makeContext({});
  assert.strictEqual(unwired.gamePage.send({ type: 'start' }).ok, false);
});

test('bridge.callMany sends several callbacks in one renderer hop', async () => {
  const executed = [];
  const win = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: 21 }
  };
  const context = makeContext({
    getGameWindow: function () {
      return win;
    },
    executeJavaScript: function (webContents, source) {
      executed.push(source);
      if (source.indexOf('probeNames') !== -1) return Promise.resolve(true);
      if (source.indexOf('.callMany(') !== -1) {
        return Promise.resolve([{ ok: true, value: 'one' }]);
      }
      return Promise.resolve({ ok: true, value: 'single' });
    }
  });
  await context.bridge.attach();
  const answer = await context.bridge.callMany([{ name: 'getGameObject', args: ['world.strFrame'] }]);
  assert.strictEqual(answer.ok, true, answer.error);
  assert.strictEqual(answer.value[0].value, 'one');
  assert.strictEqual(
    executed.filter(function (source) {
      return source.indexOf('.callMany(') !== -1;
    }).length,
    1
  );
});

test('bridge probe names come from the context option and reach the injected page', async () => {
  const executed = [];
  const win = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: 2 }
  };
  const context = makeContext(
    {
      getGameWindow: function () {
        return win;
      },
      executeJavaScript: function (webContents, source) {
        executed.push(source);
        return Promise.resolve(true);
      }
    },
    ['getGameObject', 'RejectDrop']
  );
  assert.strictEqual((await context.bridge.attach()).ok, true);
  assert.ok(
    executed.some(function (source) {
      return source.indexOf('"RejectDrop"') !== -1;
    })
  );
});
