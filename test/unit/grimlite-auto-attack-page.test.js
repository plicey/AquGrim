// The Auto Attack page agent: the rotation loop running in the game page, beside the movie. It is
// evaluated for real in a vm with a fake bridge, so the local session (paths, readiness batch,
// auras) is checked rather than mirrored.
const assert = require('assert');
const vm = require('vm');

const pageBundle = require('../../src/client/features/auto-attack/page-bundle.js');
const grammar = require('../../src/client/features/auto-attack/grammar.js');

function pageHarness(overrides) {
  const values = Object.assign(
    {
      'sfc.isConnected': true,
      'world.myAvatar.target.dataLeaf.intHP': 100,
      'world.myAvatar.objData.strClassName': 'MASTER RANGER',
      'world.myAvatar.dataLeaf.intHP': 100,
      'world.myAvatar.dataLeaf.intHPMax': 100,
      'world.myAvatar.dataLeaf.intMP': 100,
      'world.myAvatar.dataLeaf.intMPMax': 100,
      'world.myAvatar.uid': 42,
      'world.GCD': 0,
      'world.GCDTS': 0,
      'world.myAvatar.dataLeaf.sta.$tha': 0
    },
    overrides || {}
  );

  const calls = [];
  const batches = [];
  const posts = [];
  const bridge = {
    call: function (name, args) {
      calls.push({ name: name, args: args });
      if (name === 'getGameObject') {
        const path = args[0];
        if (!(path in values)) return { ok: false, error: 'no member ' + path };
        return { ok: true, value: values[path] };
      }
      if (name === 'UseSkill' || name === 'ForceUseSkill' || name === 'AttackMonster' || name === 'callGameFunction0') {
        return { ok: true, value: name === 'UseSkill' && args.length > 2 ? 'true' : 'ok' };
      }
      return { ok: false, error: 'the page fake does not answer ' + name };
    },
    callMany: function (list) {
      batches.push(list.slice());
      return list.map(function (one) {
        return bridge.call(one.name, one.args);
      });
    }
  };

  const window = {
    aquaBridge: bridge,
    aquastarGamePage: {
      post: function (message) {
        posts.push(message);
      },
      on: function (listener) {
        window.handler = listener;
      }
    },
    setInterval: function () {
      return 1;
    },
    clearInterval: function () {}
  };
  // The injected page side routes post through aquastarGamePage just like bridge-channel.js.
  bridge.post = function (message) {
    if (!window.aquastarGamePage || typeof window.aquastarGamePage.post !== 'function') return false;
    window.aquastarGamePage.post(message);
    return true;
  };
  const sandbox = {
    window: window,
    self: window,
    setInterval: window.setInterval,
    clearInterval: window.clearInterval,
    console: console
  };
  vm.runInNewContext(pageBundle.source(), sandbox, { filename: 'auto-attack-page.js' });
  assert.ok(window.__aquaAutoAttackAgent, 'the agent is exposed for tests');

  return {
    agent: window.__aquaAutoAttackAgent,
    bridge: bridge,
    posts: posts,
    values: values,
    calls: calls,
    batches: batches,
    handle: function (message) {
      window.handler(message);
    },
    loadAgain: function () {
      vm.runInNewContext(pageBundle.source(), sandbox, { filename: 'auto-attack-page.js' });
    },
    casts: function () {
      return calls.filter(function (one) {
        return one.name === 'UseSkill';
      });
    }
  };
}

function plain(index) {
  return { index: index, safe: false, wait: false };
}

test('the page agent bundles the shared contract, loader surface, readiness policy, grammar, runner and agent in order', () => {
  const source = pageBundle.source();
  assert.ok(source.indexOf('autoAttackPolicy') !== -1, 'the shared keep-off policy');
  assert.ok(source.indexOf('autoAttackContract') !== -1, 'the shared read contract');
  assert.ok(source.indexOf('rotationReadiness') !== -1, 'the shared readiness policy');
  assert.ok(source.indexOf('grimliteLoaderSurface') !== -1, 'the shared loader surface');
  assert.ok(source.indexOf('autoAttackGrammar') !== -1, 'the grammar');
  assert.ok(source.indexOf('autoAttackRunner') !== -1, 'the runner');
  assert.ok(source.indexOf('__aquaAutoAttackAgent') !== -1, 'the agent');
  assert.ok(source.indexOf('autoAttackContract') < source.indexOf('autoAttackRunner'), 'order');
  assert.ok(source.indexOf('rotationReadiness') < source.indexOf('autoAttackRunner'), 'order');
  assert.ok(source.indexOf('grimliteLoaderSurface') < source.indexOf('autoAttackRunner'), 'order');
  assert.ok(source.indexOf('autoAttackGrammar') < source.indexOf('autoAttackRunner'), 'order');
  assert.ok(source.indexOf('autoAttackRunner') < source.indexOf('__aquaAutoAttackAgent'), 'order');
});

test('the page agent starts on a start message and casts from the local session', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')], automaticBasicAttack: true });
  assert.strictEqual(h.posts[0].type, 'hello');
  assert.ok(
    h.posts.some(function (one) {
      return one.type === 'started';
    })
  );
  assert.strictEqual(h.agent.state().running, true);

  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['1']
  );
  assert.strictEqual(h.values['world.myAvatar.target.dataLeaf.intHP'], 100, 'a local read');
});

test('a partially unreadable readiness run falls back to the cursor, not the failed slot', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now,
    'world.actions.active.4.cd': 0,
    'world.actions.active.4.ts': now
  });
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')], automaticBasicAttack: true });
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['1'],
    'the blind attempt stays on the cursor instead of selecting the unreadable slot 2'
  );
});

test('a ready skill is pressed on this pass even when the cursor is on another skill', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now,
    'world.actions.active.2.cd': 0,
    'world.actions.active.2.ts': now,
    'world.actions.active.4.cd': 5000,
    'world.actions.active.4.ts': now
  });
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')], automaticBasicAttack: true });
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['2'],
    'the ready off-cursor skill, not the blind cursor'
  );
  const readiness = h.batches.filter(function (list) {
    return list.some(function (one) {
      return /actions\.active/.test(one.args[0]);
    });
  });
  assert.strictEqual(readiness.length, 1, 'one read set, not one bridge call per skill');
});

test('a run with nothing ready waits instead of blind-casting at page cadence', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now,
    'world.actions.active.2.cd': 5000,
    'world.actions.active.2.ts': now,
    'world.actions.active.4.cd': 5000,
    'world.actions.active.4.ts': now
  });
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')], automaticBasicAttack: true });
  await h.agent.tick();
  await h.agent.tick();
  assert.deepStrictEqual(h.casts(), [], 'the game would refuse a blind press');

  h.values['world.actions.active.2.cd'] = 0;
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['2'],
    'the first pass after readiness presses it'
  );
});

test('an aura If block reads the pushed tap snapshot and honours its expiry', async () => {
  const h = pageHarness();
  const rows = [{ type: 'if', aura: 'Chi', op: '>=', value: 2, priority: true, skip: 2 }, plain('3')];
  h.handle({ type: 'start', rotation: rows, automaticBasicAttack: true });
  h.handle({ type: 'auras', map: { 'p:42': { chi: { v: 2, e: Date.now() + 60000 } } } });
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 1, 'the priority gated cast');
  assert.deepStrictEqual(Array.from(h.casts()[0].args), ['3', true, true], 'confirmed');

  h.handle({ type: 'auras', map: { 'p:42': { chi: { v: 2, e: 0 } } } });
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 1, 'an expired aura is not a buff');
});

test('keeping the basic attack off uses the game path the bridge actually registers', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1')], automaticBasicAttack: false });
  await h.agent.tick();
  const kept = h.calls.filter(function (one) {
    return one.name === 'callGameFunction0';
  });
  assert.strictEqual(kept.length, 1, 'one cancel per pass');
  assert.deepStrictEqual(Array.from(kept[0].args), ['world.cancelAutoAttack']);
});

test('a lost sign-in stops the page loop and reports why', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1')], automaticBasicAttack: true });
  h.values['sfc.isConnected'] = false;
  await h.agent.tick();
  assert.strictEqual(h.agent.state().running, false);
  const stopped = h.posts.filter(function (one) {
    return one.type === 'stopped';
  });
  assert.strictEqual(stopped.length, 1);
  assert.ok(/no character is signed in/.test(stopped[0].reason), stopped[0].reason);
});

test('a config message changes the rotation in place', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1'), plain('2')], automaticBasicAttack: true });
  h.handle({ type: 'config', text: '4', automaticBasicAttack: true });
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['4']
  );
  assert.deepStrictEqual(
    Array.from(h.agent.state().rotation).map(function (one) {
      return one.index;
    }),
    ['4']
  );
});

test('a cooling conditional skill row waits instead of blind-casting', async () => {
  const h = pageHarness({
    'world.actions.active.3.cd': 5000,
    'world.actions.active.3.ts': Date.now()
  });
  h.handle({ type: 'start', rotation: grammar.parse('3:SH>60'), automaticBasicAttack: true });
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 0, 'the condition holds but the skill is cooling');
  h.values['world.actions.active.3.cd'] = 0;
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['3']
  );
});

test('a locked aura read goes to the loader lookup without needing the packet tap', async () => {
  const h = pageHarness();
  const rows = [{ type: 'if', aura: 'locked thing', op: '>=', value: 1, priority: true, skip: 2 }, plain('3')];
  h.handle({ type: 'start', rotation: rows, automaticBasicAttack: true });
  h.handle({ type: 'aurasUnavailable', error: 'no packet tap' });
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 0);
  assert.match(
    h.agent.state().reason || '',
    /GetAurasValue/,
    'the locked helper was attempted instead of refusing on the tap'
  );
});

test('a bridge error during the sign-in read is reported as that error', async () => {
  const h = pageHarness();
  const base = h.bridge.call;
  h.bridge.call = function (name, args) {
    if (name === 'getGameObject' && args[0] === 'sfc.isConnected') {
      return { ok: true, value: JSON.stringify({ error: 'bridge side missing' }) };
    }
    return base.call(h.bridge, name, args);
  };
  h.handle({ type: 'start', rotation: [plain('1')], automaticBasicAttack: true });
  await h.agent.tick();
  const stopped = h.posts
    .filter(function (one) {
      return one.type === 'stopped';
    })
    .pop();
  assert.ok(
    stopped && /bridge side missing/.test(stopped.reason),
    'the bridge failure is not rewritten as a sign-out: ' + (stopped && stopped.reason)
  );
});

test('a JSON error answer from the movie is reported as a refusal, not a successful cast', async () => {
  const h = pageHarness();
  const base = h.bridge.call;
  h.bridge.call = function (name, args) {
    if (name === 'UseSkill') {
      return { ok: true, value: JSON.stringify({ error: 'skill is not ready' }) };
    }
    return base.call(h.bridge, name, args);
  };
  h.handle({ type: 'start', rotation: [plain('1')], automaticBasicAttack: true });
  await h.agent.tick();
  assert.match(h.agent.state().reason || '', /skill 1: skill is not ready/);
  const status = h.posts
    .filter(function (one) {
      return one.type === 'status';
    })
    .pop();
  assert.ok(status && /skill is not ready/.test(status.reason), 'the refusal is reported');
});

test('a JSON error answer on an aura identity read pauses the gated block', async () => {
  const h = pageHarness();
  const base = h.bridge.call;
  h.bridge.call = function (name, args) {
    if (name === 'getGameObject' && args[0] === 'world.myAvatar.uid') {
      return { ok: true, value: JSON.stringify({ error: 'avatar is not in the world' }) };
    }
    return base.call(h.bridge, name, args);
  };
  const rows = [{ type: 'if', aura: 'Chi', op: '>=', value: 1, priority: true, skip: 2 }, plain('3')];
  h.handle({ type: 'start', rotation: rows, automaticBasicAttack: true });
  h.handle({ type: 'auras', map: { 'p:42': { chi: { v: 2, e: Date.now() + 60000 } } } });
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 0, 'an unreadable identity does not cast on a guess');
  assert.match(h.agent.state().reason || '', /avatar is not in the world/);
});

test('readiness look-ahead does not reorder past an await step', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now,
    'world.actions.active.2.cd': 5000,
    'world.actions.active.2.ts': now,
    'world.actions.active.3.cd': 0,
    'world.actions.active.3.ts': now
  });
  h.handle({
    type: 'start',
    rotation: [plain('1'), { index: '2', safe: false, wait: true }, plain('3')],
    automaticBasicAttack: true
  });
  await h.agent.tick();
  assert.deepStrictEqual(h.casts(), [], 'skill 3 must wait behind the await 2 hold');
});

test('a single-step plain rotation waits while its skill is cooling', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now
  });
  h.handle({ type: 'start', rotation: [plain('1')], automaticBasicAttack: true });
  await h.agent.tick();
  await h.agent.tick();
  assert.strictEqual(h.casts().length, 0, 'no blind press on a readable cooling skill');
  h.values['world.actions.active.1.cd'] = 0;
  await h.agent.tick();
  assert.deepStrictEqual(
    h.casts().map(function (one) {
      return one.args[0];
    }),
    ['1']
  );
});

test('applying Default over config keeps the class combos on the page runner', async () => {
  const h = pageHarness({
    'world.myAvatar.objData.strClassName': 'CHRONO SHADOW',
    'world.myAvatar.dataLeaf.intMP': 10
  });
  h.handle({ type: 'start', rotation: [], automaticBasicAttack: true });
  h.handle({ type: 'config', text: '', automaticBasicAttack: true });
  await h.agent.tick();
  const combos = h.calls.filter(function (one) {
    return one.name === 'ForceUseSkill';
  });
  assert.deepStrictEqual(
    combos.map(function (one) {
      return one.args[0];
    }),
    ['4'],
    'Chrono Shadow still casts its class combo after Default is reapplied'
  );
  assert.strictEqual(h.casts().length, 0, 'it did not fall back to a plain custom skill 1');
});

test('a no-ready pass re-evaluates the class combo on the next tick', async () => {
  const now = Date.now();
  const h = pageHarness({
    'world.myAvatar.objData.strClassName': 'CHRONO SHADOW',
    'world.myAvatar.dataLeaf.intMP': 100,
    'world.actions.active.1.cd': 5000,
    'world.actions.active.1.ts': now,
    'world.actions.active.2.cd': 5000,
    'world.actions.active.2.ts': now,
    'world.actions.active.3.cd': 5000,
    'world.actions.active.3.ts': now,
    'world.actions.active.4.cd': 5000,
    'world.actions.active.4.ts': now
  });
  function classNameReads() {
    return h.calls.filter(function (one) {
      return one.name === 'getGameObject' && one.args[0] === 'world.myAvatar.objData.strClassName';
    }).length;
  }
  h.handle({ type: 'start', rotation: [], automaticBasicAttack: true });
  h.handle({ type: 'auras', map: {} });
  await h.agent.tick();
  const afterFirst = classNameReads();
  assert.ok(afterFirst >= 1, 'the first pass checked the class combo');
  h.handle({ type: 'auras', map: { 'p:42': { 'rounds empty': { v: 1, e: now + 60000 } } } });
  await h.agent.tick();
  assert.ok(classNameReads() > afterFirst, 'the next pass checks the class combo again after a no-ready tick');
});

test('started and stopped messages echo the start epoch', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', epoch: 7, rotation: [plain('1')], automaticBasicAttack: true });
  const started = h.posts
    .filter(function (one) {
      return one.type === 'started';
    })
    .pop();
  assert.strictEqual(started.epoch, 7);
  h.handle({ type: 'stop' });
  const stopped = h.posts
    .filter(function (one) {
      return one.type === 'stopped';
    })
    .pop();
  assert.strictEqual(stopped.epoch, 7);
});

test('a second agent injection in the same page is a no-op', () => {
  const h = pageHarness();
  h.loadAgain();
  assert.strictEqual(
    h.posts.filter(function (one) {
      return one.type === 'hello';
    }).length,
    1,
    'the second injection did not install a second agent/listener'
  );
});
