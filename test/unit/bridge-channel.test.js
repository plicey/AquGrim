// The bridge transport: a plugin names the call surface, the platform injects the page side
// into the game window and routes calls through it. Page-side logic is evaluated for real in a
// vm with a fake DOM, so the part that talks to Flash is checked, not mirrored.
const assert = require('assert');
const vm = require('vm');

const bridgeChannel = require('../../res/platform/bridge-channel.js');

function fakePage(options) {
  options = options || {};
  const calls = [];
  const element = {
    type: 'application/x-shockwave-flash'
  };
  // Register the whole surface the reference loader exposes, so a missing name is a choice.
  (options.callbacks || ['getGameObject', 'callGameFunction']).forEach(function (name) {
    element[name] = function () {
      calls.push({ name: name, args: Array.prototype.slice.call(arguments) });
      if (name === 'boom') throw new Error('flash exploded');
      return options.results && name in options.results ? options.results[name] : 'value-of-' + name;
    };
  });
  const document = {
    getElementsByTagName: function (tag) {
      if (tag === 'object') return options.noObject ? [] : [element];
      return [];
    },
    embeds: []
  };
  document.querySelector = function () {
    return options.ruffle ? element : null;
  };
  const sandbox = { document: document, JSON: JSON };
  sandbox.window = { location: { href: 'http://127.0.0.1:9/wrapper.html?swf=game.swf' } };
  assert.strictEqual(
    vm.runInNewContext(
      bridgeChannel.buildPageSource({ worldKey: 'aquaBridge', probeNames: ['getGameObject'] }),
      sandbox
    ),
    true
  );
  return { page: sandbox.window.aquaBridge, calls: calls, sandbox: sandbox };
}

/** A fake game window and bridge channel wiring, shared by the channel tests. */
function channelHarness(options) {
  options = options || {};
  const executed = [];
  const fakeWindow = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return options.url || 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: options.id || 1 }
  };
  const channel = bridgeChannel.createBridgeChannel({
    getGameWindow: function () {
      return fakeWindow;
    },
    getAgentSource: options.getAgentSource,
    readyTimeoutMs: options.readyTimeoutMs,
    log: function () {},
    executeJavaScript: function (webContents, source, label) {
      executed.push({ webContents: webContents, source: source, label: label });
      if (options.executeJavaScript) return options.executeJavaScript(webContents, source, label);
      return Promise.resolve(true);
    }
  });
  return { channel: channel, window: fakeWindow, executed: executed };
}

test('callMany runs a read set in one page call and keeps each answer', () => {
  const page = fakePage({
    callbacks: ['getGameObject', 'UseSkill'],
    results: { getGameObject: '{"strFrame":"frame"}' }
  });
  const answers = page.page.callMany([
    { name: 'getGameObject', args: ['world.strFrame'] },
    { name: 'UseSkill', args: ['2'] }
  ]);
  assert.strictEqual(answers.length, 2);
  // The page side runs in another realm, so compare its plain fields, not object identity.
  assert.strictEqual(answers[0].ok, true);
  assert.strictEqual(answers[0].value, '{"strFrame":"frame"}');
  assert.strictEqual(answers[1].ok, true);
  assert.strictEqual(answers[1].value, 'value-of-UseSkill');
  assert.deepStrictEqual(
    page.calls.map(function (one) {
      return one.name;
    }),
    ['getGameObject', 'UseSkill']
  );
  assert.strictEqual(page.page.callMany([]).length, 0);
});

test('the page side reports readiness only once the SWF registered the probe callback', () => {
  const waiting = fakePage({ callbacks: [] });
  assert.strictEqual(waiting.page.ready(), false, 'no callback yet: not ready');

  const live = fakePage();
  assert.strictEqual(live.page.ready(), true);

  const noElement = fakePage({ noObject: true });
  assert.strictEqual(noElement.page.ready(), false, 'no plugin element: not ready');
});

test('a page-side call passes the name and arguments to the SWF and returns its value', () => {
  const page = fakePage({
    results: { callGameFunction: '{"intHP":42}' }
  });

  // The page side runs in another realm, so compare its plain fields, not object identity.
  const read = page.page.call('getGameObject', ['world.strFrame']);
  assert.strictEqual(read.ok, true, read.error);
  assert.strictEqual(read.value, 'value-of-getGameObject');
  assert.deepStrictEqual(page.calls[0], { name: 'getGameObject', args: ['world.strFrame'] });

  // Several arguments and a non-string name are passed through in order, unquoted.
  const called = page.page.call('callGameFunction', ['world.getQuestValue', '3']);
  assert.strictEqual(called.ok, true, called.error);
  assert.strictEqual(called.value, '{"intHP":42}');
  assert.deepStrictEqual(page.calls[1], {
    name: 'callGameFunction',
    args: ['world.getQuestValue', '3']
  });
});

test('the bridge discovers Ruffle and waits for its registered callbacks', () => {
  const waiting = fakePage({ noObject: true, ruffle: true, callbacks: [] });
  assert.strictEqual(waiting.page.ready(), false);
  const live = fakePage({ noObject: true, ruffle: true });
  assert.strictEqual(live.page.ready(), true);
  assert.strictEqual(live.page.call('getGameObject', ['world.strFrame']).ok, true);
  assert.strictEqual(live.calls[0].args[0], 'world.strFrame');
  assert.strictEqual(live.page.call('missing', []).ok, false);
});

test('a call the SWF does not answer is an error result, never a thrown exception', () => {
  const page = fakePage();
  const missing = page.page.call('notRegistered', []);
  assert.strictEqual(missing.ok, false);
  assert.ok(/notRegistered/.test(missing.error), missing.error);
  assert.strictEqual(page.calls.length, 0, 'nothing was called');

  const throwing = fakePage({ callbacks: ['boom'] });
  const failed = throwing.page.call('boom', []);
  assert.strictEqual(failed.ok, false);
  assert.strictEqual(failed.error, 'flash exploded');
});

test('the channel refuses a call when there is no game window, and names what it needs', async () => {
  const channel = bridgeChannel.createBridgeChannel({
    getGameWindow: function () {
      return null;
    },
    executeJavaScript: function () {
      throw new Error('must not be reached');
    },
    log: function () {}
  });
  const call = await channel.call('getGameObject', ['world.strFrame']);
  assert.strictEqual(call.ok, false);
  assert.strictEqual(call.error, 'no game window');
});

test('the channel injects one page-side script and routes calls to the SWF element', async () => {
  const seen = [];
  const injected = [];
  const page = fakePage();
  const fakeWindow = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html?swf=game.swf';
    },
    webContents: { id: 7 }
  };
  const channel = bridgeChannel.createBridgeChannel({
    getGameWindow: function () {
      return fakeWindow;
    },
    log: function () {},
    executeJavaScript: function (webContents, source, label) {
      assert.strictEqual(webContents, fakeWindow.webContents);
      // The api definition is the one injection that declares the probe names it waits for.
      if (source.indexOf('probeNames') !== -1) {
        injected.push({ label: label, source: source });
        return Promise.resolve(true);
      }
      seen.push(source);
      // Stand in for the page: the injected api is invoked the way the source spells it.
      return Promise.resolve(page.page.call('getGameObject', ['world.strFrame']));
    }
  });

  const attached = await channel.attach();
  assert.strictEqual(attached.ok, true, attached.error);
  assert.strictEqual(injected.length, 1, 'exactly one page-side injection');
  assert.ok(injected[0].source.indexOf('aquaBridge') !== -1);

  const result = await channel.call('getGameObject', ['world.strFrame']);
  assert.strictEqual(result.ok, true, result.error);
  assert.strictEqual(result.value, 'value-of-getGameObject');
  assert.strictEqual(seen.length, 2, 'readiness probe, then the call');
  assert.ok(seen[1].indexOf('aquaBridge') !== -1, seen[1]);
  assert.ok(seen[1].indexOf('"world.strFrame"') !== -1, seen[1]);

  // A second attach is a no-op: the page-side api is already there.
  await channel.attach();
  assert.strictEqual(injected.length, 1);
});

test('a name that is not a plain callback name is refused before it reaches a page', async () => {
  let executed = 0;
  const win = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: 3 }
  };
  const channel = bridgeChannel.createBridgeChannel({
    getGameWindow: function () {
      return win;
    },
    executeJavaScript: function () {
      executed++;
      return Promise.resolve(null);
    },
    log: function () {}
  });
  for (const bad of ['', 'a b', 'x();alert(1)', 'a-b', 7, null]) {
    const result = await channel.call(bad, []);
    assert.strictEqual(result.ok, false, 'refused: ' + String(bad));
  }
  assert.strictEqual(executed, 0, 'nothing reached the page');
});

test('the channel answers a callMany set in one renderer hop, never one call at a time', async () => {
  const h = channelHarness({
    id: 11,
    executeJavaScript: function (webContents, source) {
      if (source.indexOf('.callMany(') !== -1) {
        return Promise.resolve([
          { ok: true, value: 'one' },
          { ok: true, value: 'two' }
        ]);
      }
      if (source.indexOf('.call(') !== -1) return Promise.resolve({ ok: true, value: 'single' });
      return Promise.resolve(true);
    }
  });
  await h.channel.attach();
  const answers = await h.channel.callMany([
    { name: 'getGameObject', args: ['a'] },
    { name: 'getGameObject', args: ['b'] }
  ]);
  assert.strictEqual(answers.ok, true, answers.error);
  assert.deepStrictEqual(
    answers.value.map(function (one) {
      return one.value;
    }),
    ['one', 'two']
  );
  assert.strictEqual(
    h.executed.filter(function (one) {
      return one.source.indexOf('.callMany(') !== -1;
    }).length,
    1,
    'one hop for the set'
  );

  for (const bad of [null, {}, [{ name: 'x();alert(1)' }], [{ name: 'ok', args: 'no' }]]) {
    const refused = await h.channel.callMany(bad);
    assert.strictEqual(refused.ok, false, JSON.stringify(bad));
  }
});

test('a registered page agent is injected once per page, after the bridge api is ready', async () => {
  const injected = [];
  let source = 'window.__agent = 1;';
  const h = channelHarness({
    id: 12,
    getAgentSource: function () {
      return source;
    },
    executeJavaScript: function (webContents, content) {
      injected.push(content);
      return Promise.resolve(true);
    }
  });
  function agents() {
    return injected.filter(function (one) {
      return one.indexOf('window.__agent') !== -1;
    });
  }
  await h.channel.attach();
  assert.strictEqual(agents().length, 1, 'the agent ran once');
  assert.ok(agents()[0].indexOf('window.__agent = 1') !== -1);

  await h.channel.attach();
  assert.strictEqual(agents().length, 1, 'one page, one agent');

  source = 'window.__agent = 2;';
  await h.channel.attach();
  assert.strictEqual(agents().length, 2, 'a new source replaces the agent');
  assert.ok(agents()[1].indexOf('window.__agent = 2') !== -1);
});

test('concurrent attach calls share one run and inject the page agent once', async () => {
  let pageSide = 0;
  let agents = 0;
  const h = channelHarness({
    id: 13,
    getAgentSource: function () {
      return 'window.__agent = 1;';
    },
    executeJavaScript: function (webContents, content) {
      if (content.indexOf('probeNames') !== -1) {
        pageSide++;
        return Promise.resolve(true);
      }
      if (content.indexOf('window.__agent') !== -1) {
        agents++;
        return new Promise(function (resolve) {
          setTimeout(function () {
            resolve(true);
          }, 10);
        });
      }
      return Promise.resolve(true);
    }
  });
  const results = await Promise.all([h.channel.attach(), h.channel.attach()]);
  assert.ok(
    results.every(function (one) {
      return one.ok === true;
    }),
    'both attaches succeed'
  );
  assert.strictEqual(pageSide, 1, 'one page-side injection');
  assert.strictEqual(agents, 1, 'one page-agent injection');
});

test('an unconfirmed page-agent injection fails attach and is retried', async () => {
  let agentExecutions = 0;
  let allow = false;
  const h = channelHarness({
    id: 14,
    getAgentSource: function () {
      return 'window.__agent = 1;';
    },
    executeJavaScript: function (webContents, content) {
      if (content.indexOf('probeNames') !== -1) return Promise.resolve(true);
      if (content.indexOf('window.__agent') !== -1) {
        agentExecutions++;
        return Promise.resolve(allow ? true : null);
      }
      return Promise.resolve(true);
    }
  });
  const first = await h.channel.attach();
  assert.strictEqual(first.ok, false, 'a failed injection is an attach failure');
  assert.ok(/page agent/.test(first.error), first.error);
  allow = true;
  const second = await h.channel.attach();
  assert.strictEqual(second.ok, true, second.error);
  assert.strictEqual(agentExecutions, 2, 'the failed injection is retried, not cached');
  await h.channel.attach();
  assert.strictEqual(agentExecutions, 2, 'a confirmed injection is cached');
});

test('attach reports a bridge that never registers its callbacks instead of hanging', async () => {
  const win = {
    isDestroyed: function () {
      return false;
    },
    getURL: function () {
      return 'http://127.0.0.1:9/wrapper.html';
    },
    webContents: { id: 9 }
  };
  const channel = bridgeChannel.createBridgeChannel({
    getGameWindow: function () {
      return win;
    },
    readyTimeoutMs: 40,
    log: function () {},
    executeJavaScript: function (webContents, source) {
      if (source.indexOf('probeNames') !== -1) return Promise.resolve(true); // api injected
      return Promise.resolve(false); // never ready
    }
  });
  const attached = await channel.attach();
  assert.strictEqual(attached.ok, false);
  assert.ok(/callback/i.test(attached.error), attached.error);
});
