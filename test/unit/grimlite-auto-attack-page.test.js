// The Auto Attack page agent: the rotation loop running in the game page, beside the movie. It is
// evaluated for real in a vm with a fake bridge, so the local session (paths, readiness batch,
// auras) is checked rather than mirrored.
const assert = require('assert');
const vm = require('vm');

const pageBundle = require('../../plugins/grimlite-parity/features/auto-attack/page-bundle.js');

function pageHarness(overrides) {
  const values = Object.assign({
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
  }, overrides || {});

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
      if (name === 'UseSkill' || name === 'ForceUseSkill' || name === 'AttackMonster' ||
          name === 'callGameFunction0') {
        return { ok: true, value: name === 'UseSkill' && args.length > 2 ? 'true' : 'ok' };
      }
      return { ok: false, error: 'the page fake does not answer ' + name };
    },
    callMany: function (list) {
      batches.push(list.slice());
      return list.map(function (one) { return bridge.call(one.name, one.args); });
    }
  };

  const window = {
    aquaBridge: bridge,
    aquastarGamePage: {
      post: function (message) { posts.push(message); },
      on: function (listener) { window.handler = listener; }
    },
    setInterval: function () { return 1; },
    clearInterval: function () {}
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
    handle: function (message) { window.handler(message); },
    casts: function () {
      return calls.filter(function (one) { return one.name === 'UseSkill'; });
    }
  };
}

function plain(index) {
  return { index: index, safe: false, wait: false };
}

test('the page agent bundles operators, the loop and the agent in that order', () => {
  const source = pageBundle.source();
  assert.ok(source.indexOf('autoAttackOperators') !== -1, 'operators');
  assert.ok(source.indexOf('autoAttackLoop') !== -1, 'the loop');
  assert.ok(source.indexOf('__aquaAutoAttackAgent') !== -1, 'the agent');
  assert.ok(source.indexOf('autoAttackOperators') < source.indexOf('autoAttackLoop'), 'order');
  assert.ok(source.indexOf('autoAttackLoop') < source.indexOf('__aquaAutoAttackAgent'), 'order');
});

test('the page agent starts on a start message and casts from the local session', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')],
    customRotation: true, automaticBasicAttack: true });
  assert.strictEqual(h.posts[0].type, 'hello');
  assert.ok(h.posts.some(function (one) { return one.type === 'started'; }));
  assert.strictEqual(h.agent.state().running, true);

  await h.agent.tick();
  assert.deepStrictEqual(h.casts().map(function (one) { return one.args[0]; }), ['1']);
  assert.strictEqual(h.values['world.myAvatar.target.dataLeaf.intHP'], 100, 'a local read');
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
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')],
    customRotation: true, automaticBasicAttack: true });
  await h.agent.tick();
  assert.deepStrictEqual(h.casts().map(function (one) { return one.args[0]; }), ['2'],
    'the ready off-cursor skill, not the blind cursor');
  const readiness = h.batches.filter(function (list) {
    return list.some(function (one) { return /actions\.active/.test(one.args[0]); });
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
  h.handle({ type: 'start', rotation: [plain('1'), plain('2'), plain('4')],
    customRotation: true, automaticBasicAttack: true });
  await h.agent.tick();
  await h.agent.tick();
  assert.deepStrictEqual(h.casts(), [], 'the game would refuse a blind press');

  h.values['world.actions.active.2.cd'] = 0;
  await h.agent.tick();
  assert.deepStrictEqual(h.casts().map(function (one) { return one.args[0]; }), ['2'],
    'the first pass after readiness presses it');
});

test('an aura If block reads the pushed tap snapshot and honours its expiry', async () => {
  const h = pageHarness();
  const rows = [
    { type: 'if', aura: 'Chi', op: '>=', value: 2, priority: true, skip: 2 },
    plain('3')
  ];
  h.handle({ type: 'start', rotation: rows, customRotation: true, automaticBasicAttack: true });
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
  h.handle({ type: 'start', rotation: [plain('1')], customRotation: true,
    automaticBasicAttack: false });
  await h.agent.tick();
  const kept = h.calls.filter(function (one) { return one.name === 'callGameFunction0'; });
  assert.strictEqual(kept.length, 1, 'one cancel per pass');
  assert.deepStrictEqual(Array.from(kept[0].args), ['world.cancelAutoAttack']);
});

test('a lost sign-in stops the page loop and reports why', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1')], customRotation: true,
    automaticBasicAttack: true });
  h.values['sfc.isConnected'] = false;
  await h.agent.tick();
  assert.strictEqual(h.agent.state().running, false);
  const stopped = h.posts.filter(function (one) { return one.type === 'stopped'; });
  assert.strictEqual(stopped.length, 1);
  assert.ok(/no character is signed in/.test(stopped[0].reason), stopped[0].reason);
});

test('a config message changes the rotation in place', async () => {
  const h = pageHarness();
  h.handle({ type: 'start', rotation: [plain('1'), plain('2')], customRotation: true,
    automaticBasicAttack: true });
  h.handle({ type: 'config', rotation: [plain('4')], customRotation: true,
    automaticBasicAttack: true });
  await h.agent.tick();
  assert.deepStrictEqual(h.casts().map(function (one) { return one.args[0]; }), ['4']);
  assert.deepStrictEqual(h.agent.state().rotation.map(function (one) { return one.index; }), ['4']);
});
