const assert = require('assert');
const fs = require('fs');
const path = require('path');

const grammar = require('../../plugins/grimlite-parity/features/auto-attack/grammar.js');
const { createRunner } = require('../../plugins/grimlite-parity/features/auto-attack/runner.js');
const presets = require('../../plugins/grimlite-parity/features/chrome/skill-presets.js');

const REPO = path.join(__dirname, '../..');

/** One session read over a plain answer table, recording what the loop asked for. */
function session(answers) {
  const calls = [];
  return {
    calls: calls,
    read: function (name, args) {
      calls.push({ name: name, args: args });
      const answer = answers[name];
      const value = typeof answer === 'function' ? answer.apply(null, args || []) : answer;
      return Promise.resolve({ value: value, error: null });
    }
  };
}

function runnerFor(fake) {
  return createRunner({
    read: fake.read,
    signedIn: function () { return Promise.resolve({ ok: true, error: null }); },
    basicAttackEnabled: function () { return true; },
    log: function () {},
    timers: { setInterval: function () { return 1; }, clearInterval: function () {} }
  });
}

function casts(fake) {
  return fake.calls.filter(function (call) {
    return call.name === 'useSkill' || call.name === 'forceUseSkill';
  }).map(function (call) { return call.args[0]; });
}

test('the rotation grammar and the preset parser are one module', () => {
  assert.strictEqual(presets.parsePreset, grammar.parse, 'the store parses through the grammar module');
  assert.deepStrictEqual(grammar.parse(grammar.format('2', 'SH', '>=', '50')), [
    { index: '2', safe: true, isMp: false, op: '>=', value: 50, wait: false }
  ]);
  const page = fs.readFileSync(path.join(REPO,
    'plugins/grimlite-parity/features/auto-attack/auto-attack.html'), 'utf8');
  assert.ok(page.indexOf('<script src="grammar.js"></script>') !== -1,
    'the editor loads the same grammar module');
  assert.strictEqual(page.indexOf('skill-step.js'), -1, 'the old builder script is gone');
  assert.strictEqual(page.indexOf('operators.js'), -1, 'the old operator script is gone');
});

test('the runner casts a rotation without the strip around it', async () => {
  const fake = session({ hasTarget: true, className: 'Shaman', useSkill: true });
  const runner = runnerFor(fake);
  runner.start(grammar.parse('1;2;3'));
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['1'], 'one step per tick');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['1', '2']);
  runner.stop();
  assert.strictEqual(runner.running(), false);
});

test('the runner runs a one-skill aura block before the rotation, as the parser marked it', async () => {
  const fake = session({
    hasTarget: true,
    className: 'Shaman',
    selfAura: 2,
    skillAvailable: 0,
    useSkill: true
  });
  const runner = runnerFor(fake);
  runner.start(grammar.parse('if aura "Arcane Flux">=1 { 2 };1'));
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['2'], 'the priority gate wins over the rotation');
  runner.stop();
});
