const assert = require('assert');
const fs = require('fs');
const path = require('path');

const grammar = require('../../src/client/features/auto-attack/grammar.js');
const { createRunner } = require('../../src/client/features/auto-attack/runner.js');
const presets = require('../../src/client/features/chrome/skill-presets.js');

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
    signedIn: function () {
      return Promise.resolve({ ok: true, error: null });
    },
    basicAttackEnabled: function () {
      return true;
    },
    log: function () {},
    timers: {
      setInterval: function () {
        return 1;
      },
      clearInterval: function () {}
    }
  });
}

function casts(fake) {
  return fake.calls
    .filter(function (call) {
      return call.name === 'useSkill' || call.name === 'forceUseSkill';
    })
    .map(function (call) {
      return call.args[0];
    });
}

test('the rotation grammar and the preset parser are one module', () => {
  assert.strictEqual(presets.parsePreset, grammar.parse, 'the store parses through the grammar module');
  assert.deepStrictEqual(grammar.parse(grammar.format('2', 'SH', '>=', '50')), [
    { index: '2', safe: true, isMp: false, op: '>=', value: 50, wait: false }
  ]);
  const page = fs.readFileSync(path.join(REPO, 'src/client/features/auto-attack/auto-attack.html'), 'utf8');
  assert.ok(page.indexOf('<script src="grammar.js"></script>') !== -1, 'the editor loads the same grammar module');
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

test('a bracket group parses into one row with its skills in order', () => {
  assert.deepStrictEqual(grammar.parse('1;(3;4);2'), [
    { index: '1', safe: false, wait: false },
    { type: 'group', skills: [{ index: '3' }, { index: '4' }] },
    { index: '2', safe: false, wait: false }
  ]);
  assert.deepStrictEqual(grammar.parse('(4;3)'), [{ type: 'group', skills: [{ index: '4' }, { index: '3' }] }]);
  ['(3;4', '()', '((3);4)', 'cooldown { (3;4) }', '(3;spam 4 1000ms)', ')'].forEach(function (text) {
    assert.throws(
      function () {
        grammar.parse(text);
      },
      Error,
      text
    );
  });
});

test('a bracket group checks all its skills first and casts them in order', async () => {
  const fake = session({
    hasTarget: true,
    className: 'Shaman',
    useSkill: true,
    skillsAvailable: function (slots) {
      return slots.map(function () {
        return 0;
      });
    }
  });
  const runner = runnerFor(fake);
  runner.start(grammar.parse('(3;2);4'));
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3'], 'the first bracket skill is pressed first');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3', '2'], 'the second follows in bracket order');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3', '2', '4'], 'the rotation continues after the bracket');
  const batch = fake.calls.filter(function (call) {
    return call.name === 'skillsAvailable';
  })[0];
  assert.deepStrictEqual(batch.args[0], ['3', '2'], 'both bracket skills are checked in one read');
  runner.stop();
});

test('a bracket group waits out the cooldown before pressing its next skill', async () => {
  let cooling = 500;
  let firstCast = false;
  const fake = session({
    hasTarget: true,
    className: 'Shaman',
    useSkill: function (index) {
      if (index === '3') firstCast = true;
      return true;
    },
    skillsAvailable: function (slots) {
      return slots.map(function (slot) {
        return firstCast && slot === '2' ? cooling : 0;
      });
    }
  });
  const runner = runnerFor(fake);
  runner.start(grammar.parse('(3;2);4'));
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3'], 'the first bracket skill is pressed');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3'], 'the second waits while the global cooldown holds it');
  cooling = 0;
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3', '2'], 'then it presses in bracket order');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['3', '2', '4'], 'and the rotation resumes after the group');
  runner.stop();
});

test('a bracket group presses nothing when one of its skills is cooling', async () => {
  const fake = session({
    hasTarget: true,
    className: 'Shaman',
    useSkill: true,
    skillsAvailable: function (slots) {
      return slots.map(function (slot) {
        return slot === '2' ? 5000 : 0;
      });
    }
  });
  const runner = runnerFor(fake);
  runner.start(grammar.parse('(2;3);4'));
  await runner.tick();
  assert.deepStrictEqual(casts(fake), [], 'one cooling member holds the whole group');
  await runner.tick();
  assert.deepStrictEqual(casts(fake), ['4'], 'the rotation moves on past the group');
  runner.stop();
});
