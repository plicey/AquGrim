// The in-game chrome strip (ticket #45), plugin half: the controls the reference draws above the
// game, in its own order and with its own words, and what each one does.
//
// Reference: Grimlite-Li 816d9cd, Grimoire/UI/Root.cs - splitContainer1 (a 27 px strip) holding
// chkStartBot, chkAutoAttack, cbPads, cbCells, btnGetCell and btnBank, above the Flash panel.
// Their x coordinates are the order a user reads (573, 644, 729, 814, 899, 918).
const { bootClient } = require('../helpers/client-context.js');
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
  createChrome,
  createFromHost,
  HEIGHT,
  PADS,
  DEFAULT_SKILLS
} = require('../../src/client/features/chrome/chrome.js');
const skillPresets = require('../../src/client/features/chrome/skill-presets.js');
const engine = require('../../src/client/bot/engine.js');
const catalog = require('../../src/client/bot/command-catalog.js');

const repoRoot = path.join(__dirname, '../..');
const clientRoot = path.join(repoRoot, 'src/client');
const appVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version;
const EMPTY_BOT = { Commands: [] };

function botWith(commands) {
  return {
    Commands: commands.map(function (name) {
      return catalog.makeCommand(name, {});
    })
  };
}

/**
 * A stand-in for what the strip reaches: this window's session (bot/session.js, the same shape
 * the engine runs against), the engine registry (#37) and the Bot Manager's document (#36).
 */
function harness(options) {
  options = options || {};
  const calls = [];
  const reads = options.reads || {};
  const answers = options.answers || {};
  const running = { value: !!options.running };
  const bot = { document: options.document || EMPTY_BOT };
  // Timers are injected everywhere: Auto Attack's own loop is 150 ms, and a real interval left
  // running would hold the test process open (it did, once) long after the assertions passed.
  const timers = options.timers || {
    setInterval: function () {
      return 1;
    },
    clearInterval: function () {}
  };

  // One member per session read the strip makes, each recorded. A read marked false in
  // options.reads refuses the way the loader surface does for a name it cannot answer.
  function member(name, value) {
    return function () {
      const args = Array.prototype.slice.call(arguments);
      calls.push({ call: name, args: args });
      if (reads[name] === false) return Promise.reject(new Error('no member ' + name + ' at world'));
      // An answer may be a value or a function of the arguments: several reads (the auras, the
      // cells) are asked for one name at a time and answer per name.
      if (typeof answers[name] === 'function') {
        return Promise.resolve(answers[name].apply(null, args));
      }
      if (answers[name] !== undefined) return Promise.resolve(answers[name]);
      return Promise.resolve(typeof value === 'function' ? value.apply(null, args) : value);
    };
  }

  const session = {
    signedIn: member('signedIn', true),
    cell: member('cell', 'battleon'),
    pad: member('pad', 'Spawn'),
    cells: member('cells', ['battleon', 'yulgar']),
    showBank: member('showBank', null),
    ready: member('ready', true),
    jump: member('jump', null),
    hasTarget: member('hasTarget', true),
    attackMonster: member('attackMonster', null),
    cancelAutoAttack: member('cancelAutoAttack', null),
    skillAvailable: member('skillAvailable', 0),
    useSkill: member('useSkill', true),
    forceUseSkill: member('forceUseSkill', true),
    className: member('className', 'No Class'),
    health: member('health', 100),
    healthMax: member('healthMax', 100),
    mana: member('mana', 100),
    manaMax: member('manaMax', 100),
    selfAura: member('selfAura', 0),
    targetAura: member('targetAura', 0)
  };
  session.skillsAvailable = async function (slots) {
    const list = Array.isArray(slots) ? slots : [];
    return Promise.all(
      list.map(function (slot) {
        return session.skillAvailable(slot);
      })
    );
  };

  const chrome = createChrome({
    session: session,
    runtime: {
      start: function (key, document) {
        calls.push({ call: 'runtime.start', args: [key, document] });
        if (running.value) return Promise.resolve({ ok: false, error: engine.ERRORS.alreadyRunning });
        if (!Array.isArray(document.Commands) || !document.Commands.length) {
          return Promise.resolve({ ok: false, error: engine.ERRORS.empty });
        }
        if (answers.signedIn === false) {
          return Promise.resolve({ ok: false, error: engine.ERRORS.notSignedIn });
        }
        running.value = true;
        return Promise.resolve({ ok: true });
      },
      stop: function (key) {
        calls.push({ call: 'runtime.stop', args: [key] });
        running.value = false;
        return Promise.resolve({ ok: true, stopped: true });
      },
      state: function () {
        return {
          running: running.value,
          paused: false,
          index: 0,
          lastCommand: null,
          commands: (bot.document.Commands || []).length
        };
      }
    },
    windowKey: function () {
      return 'game-window-1';
    },
    bot: function () {
      return bot.document;
    },
    presets: options.presets,
    store: options.store,
    now: options.now,
    openAutoSkillSet: options.openAutoSkillSet,
    messages: options.messages || {},
    log: options.log || function () {},
    sleep: function () {
      return Promise.resolve();
    },
    timers: timers
  });

  return {
    chrome: chrome,
    calls: calls,
    running: running,
    bot: bot,
    session: session,
    runtime: {
      state: function () {
        return { running: running.value };
      },
      start: function (key, document) {
        calls.push({ call: 'runtime.start', args: [key, document] });
        if (running.value) return Promise.resolve({ ok: false, error: engine.ERRORS.alreadyRunning });
        if (!Array.isArray(document.Commands) || !document.Commands.length) {
          return Promise.resolve({ ok: false, error: engine.ERRORS.empty });
        }
        if (answers.signedIn === false) {
          return Promise.resolve({ ok: false, error: engine.ERRORS.notSignedIn });
        }
        running.value = true;
        return Promise.resolve({ ok: true });
      },
      stop: function (key) {
        calls.push({ call: 'runtime.stop', args: [key] });
        running.value = false;
        return Promise.resolve({ ok: true, stopped: true });
      }
    },
    count: function (name) {
      return calls.filter(function (one) {
        return one.call === name;
      }).length;
    },
    argsFor: function (name) {
      const found = calls.filter(function (one) {
        return one.call === name;
      });
      return found.length ? found[found.length - 1].args : null;
    }
  };
}

// ------------------------------------------------------------------ registration and surfacing

test('the client registers a 27 px strip holding the reference controls, in its own order', async () => {
  const activated = await bootClient({ appVersion: appVersion });
  const declared = activated.state.gameChrome;
  assert.ok(declared, 'the client must declare the game window chrome strip');
  // splitContainer1.Size is 962x27 in Root.cs: the strip is the reference own height.
  assert.strictEqual(declared.height, 27);
  assert.strictEqual(HEIGHT, 27);
  const controls = declared.controls();
  assert.deepStrictEqual(
    controls.map(function (one) {
      return one.id;
    }),
    ['startBot', 'autoAttack', 'autoSkillSet', 'pad', 'cell', 'refreshCell', 'bank', 'equipmentSet', 'equipSavedSet']
  );
  assert.deepStrictEqual(
    controls.map(function (one) {
      return one.label;
    }),
    ['Start Bot', 'Auto Attack', 'Skill Set', '', '', 'x', 'Bank', 'Saved equipment set', 'Equip']
  );
  assert.deepStrictEqual(
    controls.map(function (one) {
      return one.kind;
    }),
    ['check', 'check', 'button', 'select', 'select', 'button', 'button', 'select', 'button']
  );
  assert.strictEqual(typeof declared.state, 'function');
  assert.strictEqual(typeof declared.action, 'function');
});

test('the toolbar Skill Set button opens the Auto Attack-only editor', async () => {
  let opened = 0;
  const h = harness({
    openAutoSkillSet: function () {
      opened += 1;
      return { ok: true, error: null };
    }
  });
  const answer = await h.chrome.action('autoSkillSet', {});
  assert.strictEqual(answer.ok, true);
  assert.strictEqual(opened, 1);
});

test('the host wiring keeps the toolbar Skill Set callback', async () => {
  let opened = 0;
  const chrome = createFromHost(
    {
      log: function () {},
      getStore: function () {
        return {
          read: function () {
            return {};
          }
        };
      }
    },
    {
      runtime: null,
      session: null,
      openAutoSkillSet: function () {
        opened += 1;
        return { ok: true, error: null };
      }
    }
  );
  const answer = await chrome.action('autoSkillSet', {});
  assert.strictEqual(answer.ok, true);
  assert.strictEqual(opened, 1);
});

test('the pad picker is the reference own list, in its own order', () => {
  assert.deepStrictEqual(PADS, ['Center', 'Spawn', 'Left', 'Right', 'Top', 'Bottom', 'Up', 'Down']);
});

test('the strip reads the live cell, pad and cell list, and its tick follows the engine', async () => {
  const h = harness();
  const state = await h.chrome.state();
  assert.strictEqual(state.values.cell, 'battleon');
  assert.strictEqual(state.values.pad, 'Spawn');
  assert.deepStrictEqual(
    state.options.cell,
    ['battleon', 'yulgar'],
    'the cell box is filled from World.Cells, which the reference reads on its own Click'
  );
  assert.deepStrictEqual(state.options.pad, PADS);
  assert.strictEqual(state.values.startBot, false);
  h.running.value = true;
  assert.strictEqual(
    (await h.chrome.state()).values.startBot,
    true,
    'the tick is the engine own running flag, not what was last clicked'
  );
});

test('a game that cannot be read leaves the boxes empty and carries the reason', async () => {
  const h = harness({ answers: { signedIn: false } });
  const state = await h.chrome.state();
  assert.strictEqual(state.values.cell, '');
  assert.strictEqual(state.values.pad, '');
  assert.strictEqual(state.values.startBot, false);
  assert.ok(state.error, 'a refusal must travel with the view rather than being swallowed');
});

test('a cell list the game will not answer keeps the last one and waits to be asked again', async () => {
  // The reference fills its cell box from World.Cells when the user opens it and on the refresh
  // button, and its own cbCells_Click returns silently while nobody is logged in (Root.cs:392).
  // A page that redrew from a refusal every time the window was touched would be showing an error
  // the user did not ask for; the refresh control is where that refusal is reported.
  const h = harness();
  const filled = await h.chrome.action('refreshCell', {});
  assert.strictEqual(filled.ok, true);
  assert.deepStrictEqual(filled.view.options.cell, ['battleon', 'yulgar']);

  const broken = harness({ reads: { cells: false }, answers: { signedIn: true } });
  const refused = await broken.chrome.action('refreshCell', {});
  assert.strictEqual(refused.ok, false, 'the control the user pressed reports');
  assert.ok(/GetCells|no member/.test(refused.error), refused.error);
  const view = await broken.chrome.state();
  assert.strictEqual(view.error, null, 'and a passive redraw does not repeat it');
  assert.strictEqual(view.values.cell, 'battleon', 'the boxes still show where the character is');
});

// ------------------------------------------------------------------------------------ Start Bot

test('Start Bot refuses with the engine own words, and does not start', async () => {
  const empty = harness({ document: EMPTY_BOT });
  const refused = await empty.chrome.action('startBot', { checked: true });
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.error, engine.ERRORS.empty, 'the engine own text, not a copy of it');
  assert.strictEqual(empty.running.value, false);
  assert.strictEqual(refused.view.values.startBot, false, 'a refused tick stays off');

  const signedOut = harness({ document: botWith(['CmdBlank']), answers: { signedIn: false } });
  const out = await signedOut.chrome.action('startBot', { checked: true });
  assert.strictEqual(out.ok, false);
  assert.strictEqual(out.error, engine.ERRORS.notSignedIn);

  const again = harness({ document: botWith(['CmdBlank']), running: true });
  const already = await again.chrome.action('startBot', { checked: true });
  assert.strictEqual(already.ok, false);
  assert.strictEqual(already.error, engine.ERRORS.alreadyRunning);
});

test('Start Bot starts the document the Bot Manager holds; unticking it stops that bot', async () => {
  const document = botWith(['CmdBlank']);
  const h = harness({ document: document });
  const started = await h.chrome.action('startBot', { checked: true });
  assert.strictEqual(started.ok, true);
  assert.deepStrictEqual(h.argsFor('runtime.start'), ['game-window-1', document]);
  assert.strictEqual(started.view.values.startBot, true);
  const stopped = await h.chrome.action('startBot', { checked: false });
  assert.strictEqual(stopped.ok, true);
  assert.strictEqual(stopped.view.values.startBot, false);
  assert.deepStrictEqual(h.argsFor('runtime.stop'), ['game-window-1']);
});

test('with no engine wired the strip refuses rather than looking like it started one', async () => {
  const h = harness();
  const noEngine = createChrome({
    session: null,
    runtime: null,
    bot: function () {
      return EMPTY_BOT;
    }
  });
  const answer = await noEngine.action('startBot', { checked: true });
  assert.strictEqual(answer.ok, false);
  assert.ok(/bot engine/.test(answer.error), answer.error);
  h.chrome.stop();
});

// ---------------------------------------------------------------------------------- Auto Attack

test('Auto Attack refuses while the bot runs and when nobody is signed in', async () => {
  const busy = harness({ running: true });
  const refused = await busy.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(refused.ok, false);
  assert.strictEqual(refused.error, engine.ERRORS.alreadyRunning);
  assert.strictEqual(refused.view.values.autoAttack, false);

  const out = harness({ answers: { signedIn: false } });
  const signedOut = await out.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(signedOut.ok, false);
  assert.strictEqual(signedOut.error, engine.ERRORS.notSignedIn);
  assert.strictEqual(signedOut.view.values.autoAttack, false);
});

test('Auto Attack walks the reference own rotation: skills 1 to 4, wrapping', async () => {
  const h = harness({ answers: { hasTarget: true } });
  const started = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true);
  assert.strictEqual(started.view.values.autoAttack, true);
  for (let i = 0; i < DEFAULT_SKILLS.length; i++) {
    await h.chrome.tick();
    assert.deepStrictEqual(
      h.argsFor('useSkill'),
      [DEFAULT_SKILLS[i]],
      'a class with no combo casts through the plain name, as Skill.useSkill does'
    );
  }
  await h.chrome.tick();
  assert.deepStrictEqual(h.argsFor('useSkill'), ['1'], 'the rotation wraps, as the reference does');
  assert.strictEqual(h.count('attackMonster'), 0, 'a live target is not re-attacked');
});

test('Auto Attack attacks with the reference own target string when nothing is targeted', async () => {
  const h = harness({ answers: { hasTarget: false } });
  await h.chrome.action('autoAttack', { checked: true });
  await h.chrome.tick();
  assert.deepStrictEqual(h.argsFor('attackMonster'), ['*']);
  // Nothing targeted after the attack: the pass ends without burning a skill, as its own
  // "if (!Player.HasTarget) continue;" does.
  assert.strictEqual(h.count('useSkill'), 0);
});

test('a refused skill is reported on the strip and the rotation keeps going', async () => {
  const h = harness({ reads: { useSkill: false } });
  await h.chrome.action('autoAttack', { checked: true });
  await h.chrome.tick();
  const state = await h.chrome.state();
  assert.ok(/skill 1/.test(state.values.autoAttackError || ''), JSON.stringify(state.values));
  assert.strictEqual(state.values.autoAttack, true, 'the loop keeps running; the refusal is shown');
});

test('Auto Attack polls a preset skill cooldown without sleeping when the preset says wait', async () => {
  const slept = [];
  const h = harness({ answers: { hasTarget: true, skillAvailable: 400 } });
  h.chrome.stop();
  const chrome = createChrome({
    session: h.session,
    runtime: h.runtime,
    windowKey: function () {
      return 'game-window-1';
    },
    bot: function () {
      return EMPTY_BOT;
    },
    presets: {
      draftFor: function () {
        return { skills: [{ index: '1', safe: false, wait: true }] };
      }
    },
    sleep: function (ms) {
      slept.push(ms);
      return Promise.resolve();
    },
    timers: {
      setInterval: function () {
        return 1;
      },
      clearInterval: function () {}
    },
    log: function () {}
  });
  await chrome.action('autoAttack', { checked: true });
  await chrome.tick();
  assert.deepStrictEqual(slept, [], 'pending cooldown never blocks the tick');
  assert.strictEqual(h.count('useSkill'), 0);
  h.session.skillAvailable = async function () {
    return 0;
  };
  await chrome.tick();
  assert.deepStrictEqual(h.argsFor('useSkill'), ['1']);
  chrome.stop();
});

test('a readable plain run with nothing ready waits instead of a blind press', async () => {
  const slept = [];
  const h = harness({ answers: { hasTarget: true, skillAvailable: 400 } });
  h.chrome.stop();
  const chrome = createChrome({
    session: h.session,
    runtime: h.runtime,
    windowKey: function () {
      return 'game-window-1';
    },
    bot: function () {
      return EMPTY_BOT;
    },
    sleep: function (ms) {
      slept.push(ms);
      return Promise.resolve();
    },
    timers: {
      setInterval: function () {
        return 1;
      },
      clearInterval: function () {}
    },
    log: function () {}
  });
  await chrome.action('autoAttack', { checked: true });
  await chrome.tick();
  assert.deepStrictEqual(slept, [], 'no wait flag still never sleeps');
  assert.strictEqual(casts(h).length, 0, 'the readiness answer stops a press the game would refuse');
  chrome.stop();
});

/** A strip with the page channel wired: records sends, counts attaches and live timers. */
function pageHarness(options) {
  options = options || {};
  const base = harness({ answers: options.answers || { hasTarget: true } });
  base.chrome.stop();
  base.session.onAura =
    options.onAura ||
    function () {
      return function () {};
    };
  base.session.auraSnapshot =
    options.auraSnapshot ||
    function () {
      return { map: {} };
    };
  const sent = [];
  const page = {
    autoStart: options.autoStart !== false,
    onSend: options.onSend || null,
    attachOk: options.attachOk !== false
  };
  let attaches = 0;
  let localTimers = 0;
  let activeTimers = 0;
  let chrome;
  const gamePage = {
    attach: async function () {
      attaches++;
      return page.attachOk ? { ok: true } : { ok: false, error: 'no bridge' };
    },
    send: function (message) {
      sent.push(message);
      if (page.onSend) page.onSend(message, chrome, page);
      else if (message.type === 'start' && page.autoStart) {
        chrome.pageMessage({ type: 'started', epoch: message.epoch });
      }
      return { ok: true };
    }
  };
  chrome = createChrome({
    session: base.session,
    runtime: base.runtime,
    windowKey: function () {
      return 'game-window-1';
    },
    bot: function () {
      return EMPTY_BOT;
    },
    presets: options.presets || {
      draftFor: function () {
        return { automaticBasicAttack: true, skills: [{ index: '1', safe: false, wait: false }] };
      }
    },
    gamePage: gamePage,
    timers: {
      setInterval: function () {
        localTimers++;
        activeTimers++;
        return activeTimers;
      },
      clearInterval: function () {
        activeTimers--;
      }
    },
    log: function () {}
  });
  return {
    chrome: chrome,
    session: base.session,
    calls: base.calls,
    sent: sent,
    page: page,
    localTimers: function () {
      return localTimers;
    },
    activeTimers: function () {
      return activeTimers;
    },
    attaches: function () {
      return attaches;
    }
  };
}

test('Auto Attack hands the loop to the game page and takes its status and config', async () => {
  let aurasPushed = 0;
  const h = pageHarness({
    presets: {
      draftFor: function () {
        return {
          automaticBasicAttack: true,
          skills: [
            { index: '1', safe: false, wait: false },
            { index: '2', safe: false, wait: false }
          ]
        };
      }
    },
    auraSnapshot: function () {
      aurasPushed++;
      return { map: { 'p:1': { chi: { v: 2, e: Date.now() + 1000 } } } };
    }
  });

  const started = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true, started.error);
  assert.deepStrictEqual(
    h.sent.map(function (one) {
      return one.type;
    }),
    ['auras', 'start'],
    'the aura state is there before the loop starts'
  );
  assert.strictEqual(h.sent[0].map['p:1'].chi.v, 2, 'the tap snapshot reached the page');
  assert.strictEqual(aurasPushed, 1, 'the snapshot is taken once on start');
  assert.strictEqual(h.sent[1].rotation.length, 2);
  assert.strictEqual(h.localTimers(), 0, 'no main-process timer while the page drives');
  assert.strictEqual(h.chrome.autoAttack(), true);

  const firstEpoch = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0].epoch;
  h.chrome.pageMessage({ type: 'status', epoch: firstEpoch, reason: 'skill 2: refused' });
  assert.strictEqual(await h.chrome.status(), 'skill 2: refused');

  h.chrome.useSkillText('1;4', true);
  const config = h.sent.filter(function (one) {
    return one.type === 'config';
  })[0];
  assert.strictEqual(config.text, '1;4', 'the page parses the one text representation');
  assert.strictEqual(config.rotation, undefined, 'config does not carry a second rotation copy');

  await h.chrome.action('autoAttack', { checked: false });
  assert.strictEqual(h.sent[h.sent.length - 1].type, 'stop');
  assert.strictEqual(h.chrome.autoAttack(), false);

  // A reloaded page announces itself: a loop the page no longer has is not left checked.
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.pageMessage({ type: 'hello' });
  assert.strictEqual(h.chrome.autoAttack(), false, 'the fresh page has no loop');
});

test('stopping during the page start handshake still tells the page to stop', async () => {
  const h = pageHarness({
    autoStart: false,
    presets: {
      draftFor: function () {
        return {
          automaticBasicAttack: true,
          skills: [
            { index: '1', safe: false, wait: false },
            { index: '2', safe: false, wait: false }
          ]
        };
      }
    }
  });

  const pending = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  assert.ok(
    h.sent.some(function (one) {
      return one.type === 'start';
    })
  );
  await h.chrome.action('autoAttack', { checked: false });
  assert.strictEqual(h.sent[h.sent.length - 1].type, 'stop', 'the page still answering start is told to stop');
  const answer = await pending;
  assert.strictEqual(answer.ok, false, 'the superseded enable does not report success');
  assert.strictEqual(h.chrome.autoAttack(), false);
  const lateEpoch = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0].epoch;
  h.chrome.pageMessage({ type: 'started', epoch: lateEpoch });
  assert.strictEqual(h.chrome.autoAttack(), false, 'a late started cannot revive the loop');
});

test('a stale stopped message does not cancel the next page start handshake', async () => {
  const h = pageHarness();

  await h.chrome.action('autoAttack', { checked: true });
  const first = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0];
  await h.chrome.action('autoAttack', { checked: false });
  h.page.autoStart = false;
  const pending = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  const second = h.sent.filter(function (one) {
    return one.type === 'start';
  })[1];
  assert.ok(second && second.epoch !== first.epoch, 'the new start has its own epoch');
  h.chrome.pageMessage({ type: 'stopped', epoch: first.epoch, reason: null });
  h.chrome.pageMessage({ type: 'started', epoch: second.epoch });
  const answer = await pending;
  assert.strictEqual(answer.ok, true, 'the new start is not cancelled by the old loop stop');
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(h.localTimers(), 0, 'no fallback main timer while the page runs');
});

test('the page aura feed primes the session self id before pushing snapshots', async () => {
  const order = [];
  const h = pageHarness({
    onAura: function () {
      order.push('onAura');
      return function () {};
    },
    auraSnapshot: function () {
      order.push('snapshot');
      return { map: { 'p:7': { chi: { v: 1, e: Date.now() + 1000 } } } };
    }
  });
  h.session.selfId = function () {
    order.push('selfId');
    return Promise.resolve(7);
  };

  await h.chrome.action('autoAttack', { checked: true });
  assert.ok(order.indexOf('selfId') !== -1, 'selfId runs for the page feed');
  assert.ok(
    order.indexOf('selfId') < order.indexOf('snapshot'),
    'the character key is set before the first snapshot is taken'
  );
  const auras = h.sent.filter(function (one) {
    return one.type === 'auras';
  })[0];
  assert.strictEqual(auras.map['p:7'].chi.v, 1);

  await h.chrome.action('autoAttack', { checked: false });
  await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(
    order.filter(function (one) {
      return one === 'selfId';
    }).length,
    2,
    'a new start refreshes the character key'
  );

  h.session.selfId = function () {
    return Promise.reject(new Error('UserID is not readable'));
  };
  await h.chrome.action('autoAttack', { checked: false });
  h.sent.length = 0;
  const fallback = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(fallback.ok, true, fallback.error);
  assert.strictEqual(h.chrome.autoAttack(), true, 'the main fallback takes over');
  assert.strictEqual(
    h.sent.filter(function (one) {
      return one.type === 'auras' || one.type === 'start';
    }).length,
    0,
    'no page loop starts with an unreadable identity'
  );
  assert.ok(h.activeTimers() >= 1, 'the fallback timer is running');
});

test('a page self-stop reason stays visible until the next start or stop', async () => {
  const h = pageHarness();

  await h.chrome.action('autoAttack', { checked: true });
  let epoch = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0].epoch;
  h.chrome.pageMessage({ type: 'status', epoch: epoch, reason: 'skill 1: refused' });
  assert.strictEqual(await h.chrome.status(), 'skill 1: refused');
  h.chrome.pageMessage({ type: 'stopped', epoch: epoch, reason: 'the page bridge went away' });
  assert.strictEqual(h.chrome.autoAttack(), false);
  assert.strictEqual(
    await h.chrome.status(),
    'the page bridge went away',
    'the self-stop reason is not hidden after the loop stops'
  );
  assert.match((await h.chrome.state()).values.autoAttackError, /bridge went away/);

  await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(await h.chrome.status(), null, 'a new start clears the old reason');
  epoch = h.sent
    .filter(function (one) {
      return one.type === 'start';
    })
    .pop().epoch;
  h.chrome.pageMessage({ type: 'status', epoch: epoch, reason: 'skill 1: refused' });
  await h.chrome.action('autoAttack', { checked: false });
  assert.strictEqual(await h.chrome.status(), null, 'a user stop clears the reason');
});

test('a game page navigation resets the strip and the next start re-attaches', async () => {
  const h = pageHarness();

  await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(h.chrome.autoAttack(), true);
  const firstEpoch = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0].epoch;
  h.chrome.pageMessage({ type: 'unloading' });
  assert.strictEqual(h.chrome.autoAttack(), false, 'the reloaded page has no loop');
  assert.strictEqual(await h.chrome.status(), null, 'the stale page state is gone');

  const again = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(again.ok, true, again.error);
  const starts = h.sent.filter(function (one) {
    return one.type === 'start';
  });
  assert.strictEqual(starts.length, 2);
  assert.ok(starts[1].epoch > firstEpoch, 'the next start gets a fresh epoch');
  assert.strictEqual(h.attaches(), 2, 'the next start re-attaches and re-injects the agent');
});

test('a game page navigation stops the main-process fallback rotation too', async () => {
  const h = pageHarness({ attachOk: false });

  const started = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true, started.error);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(h.activeTimers(), 1, 'the fallback timer is running');

  h.chrome.pageMessage({ type: 'unloading' });
  assert.strictEqual(h.chrome.autoAttack(), false, 'the fallback loop stops on reload');
  assert.strictEqual(h.activeTimers(), 0, 'and leaves no interval behind');
  assert.strictEqual(await h.chrome.status(), null);
});

test('a repeated enable stops the previous host before starting the next', async () => {
  // Page loop -> main fallback when the page cannot be attached.
  const h = pageHarness();
  await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(h.localTimers(), 0);
  h.page.attachOk = false;
  const again = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(again.ok, true, again.error);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.ok(
    h.sent.some(function (one) {
      return one.type === 'stop';
    }),
    'the old page loop is told to stop'
  );
  assert.strictEqual(h.localTimers(), 1, 'one main fallback timer');
  assert.strictEqual(h.activeTimers(), 1);

  // Main fallback -> page loop when the page starts answering.
  const h2 = pageHarness({ attachOk: false });
  await h2.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(h2.localTimers(), 1);
  assert.strictEqual(h2.activeTimers(), 1);
  h2.page.attachOk = true;
  const switched = await h2.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(switched.ok, true, switched.error);
  assert.strictEqual(h2.chrome.autoAttack(), true);
  assert.strictEqual(h2.activeTimers(), 0, 'the old fallback timer is stopped');
  assert.strictEqual(h2.localTimers(), 1, 'no second main timer was started');
  assert.ok(
    h2.sent.some(function (one) {
      return one.type === 'start';
    })
  );
});

test('a page hello does not stop a running main-process fallback', async () => {
  const h = pageHarness({ attachOk: false });
  const started = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true, started.error);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(h.activeTimers(), 1);

  h.chrome.pageMessage({ type: 'hello' });
  assert.strictEqual(h.chrome.autoAttack(), true, 'the fallback keeps running');
  assert.strictEqual(h.activeTimers(), 1, 'its timer is untouched');
});

test('a superseded page start releases its aura feed when the newer request exits early', async () => {
  let released = 0;
  const h = pageHarness({
    autoStart: false,
    onAura: function () {
      return function () {
        released++;
      };
    }
  });

  const first = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  h.session.signedIn = function () {
    return Promise.resolve(false);
  };
  const second = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(second.ok, false, 'the newer request refuses while signed out');
  const firstAnswer = await first;
  assert.strictEqual(firstAnswer.ok, false, 'the superseded request reports the change');
  assert.strictEqual(released, 1, 'the abandoned aura watcher is released');
  assert.strictEqual(h.chrome.autoAttack(), false);
});

test('a throwing page send is refused instead of breaking teardown or start', async () => {
  const h = pageHarness();
  await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(h.chrome.autoAttack(), true);
  h.page.onSend = function () {
    throw new Error('page channel blew up');
  };
  const off = await h.chrome.action('autoAttack', { checked: false });
  assert.strictEqual(off.ok, true, off.error);
  assert.strictEqual(h.chrome.autoAttack(), false, 'teardown still cleared the strip');

  const h2 = pageHarness({ autoStart: false });
  h2.page.onSend = function () {
    throw new Error('page channel blew up');
  };
  const started = await h2.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true, started.error);
  assert.strictEqual(h2.chrome.autoAttack(), true);
  assert.strictEqual(h2.localTimers(), 1, 'the main-process fallback started');
});

test('starting the fallback clears a stale page stop reason', async () => {
  const h = pageHarness();
  await h.chrome.action('autoAttack', { checked: true });
  const epoch = h.sent.filter(function (one) {
    return one.type === 'start';
  })[0].epoch;
  h.chrome.pageMessage({ type: 'stopped', epoch: epoch, reason: 'old page reason' });
  assert.strictEqual(h.chrome.autoAttack(), false);
  assert.strictEqual(await h.chrome.status(), 'old page reason');

  h.page.attachOk = false;
  const started = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(started.ok, true, started.error);
  assert.strictEqual(h.chrome.autoAttack(), true, 'the fallback loop is running');
  assert.strictEqual(await h.chrome.status(), null, 'the stale page reason is gone');
  assert.strictEqual((await h.chrome.state()).values.autoAttackError, null);
});

test('a failed page start after a rotation change releases the aura feed', async () => {
  let released = 0;
  const h = pageHarness({
    autoStart: false,
    onAura: function () {
      return function () {
        released++;
      };
    }
  });

  const pending = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  h.chrome.useSkillText('1;4');
  const answer = await pending;
  assert.strictEqual(answer.ok, false);
  assert.strictEqual(released, 1, 'the aura watcher is released when the start is abandoned');
  assert.strictEqual(h.chrome.autoAttack(), false);
});

test('the agent hello during page attach does not cancel the start', async () => {
  const h = pageHarness();
  let helloed = false;
  h.session.selfId = function () {
    if (!helloed) {
      helloed = true;
      h.chrome.pageMessage({ type: 'hello' });
    }
    return Promise.resolve(7);
  };

  const answer = await h.chrome.action('autoAttack', { checked: true });
  assert.strictEqual(answer.ok, true, answer.error);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.ok(
    !h.sent.some(function (one) {
      return one.type === 'stop';
    }),
    'the page being attached is not told to stop'
  );
});

test('a page hello during the enable reads does not cancel the enable', async () => {
  for (const during of ['signedIn', 'className']) {
    const h = pageHarness();
    const original = h.session[during];
    let helloed = false;
    h.session[during] = function () {
      if (!helloed) {
        helloed = true;
        h.chrome.pageMessage({ type: 'hello' });
      }
      return original.apply(this, arguments);
    };
    const answer = await h.chrome.action('autoAttack', { checked: true });
    assert.strictEqual(answer.ok, true, during + ': ' + answer.error);
    assert.strictEqual(h.chrome.autoAttack(), true, during + ': the loop started');
    assert.strictEqual(
      h.sent.filter(function (one) {
        return one.type === 'start';
      }).length,
      1
    );
  }
});

test('overlapping page enables let the newer request own the handshake', async () => {
  const h = pageHarness();
  const releases = [];
  h.session.selfId = function () {
    return new Promise(function (resolve) {
      releases.push(resolve);
    });
  };

  const first = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  const second = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  assert.strictEqual(releases.length, 2, 'both requests reached the attach/selfId wait');

  releases[0](7);
  const firstAnswer = await first;
  assert.strictEqual(firstAnswer.ok, false, 'the superseded request does not report success');
  assert.ok(
    !h.sent.some(function (one) {
      return one.type === 'start';
    }),
    'the superseded request never posts start'
  );

  releases[1](7);
  const secondAnswer = await second;
  assert.strictEqual(secondAnswer.ok, true, secondAnswer.error);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(
    h.sent.filter(function (one) {
      return one.type === 'start';
    }).length,
    1,
    'only the newer request starts the page loop'
  );
  assert.strictEqual(h.localTimers(), 0);
});

test('the reference three class combos run before the rotation', async () => {
  const cases = [
    { className: 'Chrono Shadow', auras: { 'Rounds Empty': 1 }, skills: ['4', '1'] },
    { className: 'Chrono Shadow', mana: 10, auras: {}, skills: ['4', '1'] },
    { className: 'Arcana Invoker', auras: { 'End of the world': 15 }, skills: ['1'] },
    { className: 'Archmage', auras: { 'Arcane Sigil': 0 }, skills: ['4'] }
  ];
  for (let i = 0; i < cases.length; i++) {
    const one = cases[i];
    let clock = 0;
    const h = harness({
      now: function () {
        return clock;
      },
      answers: {
        hasTarget: true,
        className: one.className,
        mana: one.mana === undefined ? 100 : one.mana,
        // Player.GetAuras(true, name) answers one name at a time, so the aura answers are per
        // name: a case names the aura its own condition reads.
        selfAura: function (name) {
          const auras = one.auras || {};
          return auras[name] === undefined ? 0 : auras[name];
        }
      }
    });
    await h.chrome.action('autoAttack', { checked: true });
    for (let step = 0; step <= one.skills.length; step++) {
      await h.chrome.tick();
      clock += 200;
    }
    // Skill.useSkill forces a Chrono Shadow's cast and uses the plain name for every other class,
    // so the combo is whatever the two names record between them, in the order they were called.
    const cast = h.calls
      .filter(function (call) {
        return call.call === 'useSkill' || call.call === 'forceUseSkill';
      })
      .map(function (call) {
        return call.args[0];
      });
    // The class combo retains its order across nonblocking ticks, then the main rotation resumes.
    assert.deepStrictEqual(
      cast,
      one.skills.concat(['1']),
      one.className + ' should run its own combo before the rotation'
    );
  }
});

test('ClientConfig SS.CLASS presets parse semicolons/commas, wait and the two safe checks', () => {
  assert.deepStrictEqual(skillPresets.parsePreset('1;2;3:SH>60;4'), [
    { index: '1', safe: false, wait: false },
    { index: '2', safe: false, wait: false },
    { index: '3', safe: true, isMp: false, op: '>', value: 60, wait: false },
    { index: '4', safe: false, wait: false }
  ]);
  assert.deepStrictEqual(skillPresets.parsePreset('1,2,3:SM<30,4'), [
    { index: '1', safe: false, wait: false },
    { index: '2', safe: false, wait: false },
    { index: '3', safe: true, isMp: true, op: '<', value: 30, wait: false },
    { index: '4', safe: false, wait: false }
  ]);
  // 'wait' is the reference's own trailing marker (2wait) and makes every normal row wait.
  assert.deepStrictEqual(skillPresets.parsePreset('3;2;1;2;4;2wait'), [
    { index: '3', safe: false, wait: true },
    { index: '2', safe: false, wait: true },
    { index: '1', safe: false, wait: true },
    { index: '2', safe: false, wait: true },
    { index: '4', safe: false, wait: true },
    { index: '2', safe: false, wait: true }
  ]);

  const config = skillPresets.parseConfig(
    ['SS.VOID HIGHLORD=1:SH>60;2;3:SH>60;4', 'ss.archpaladin=1,2:SH<60,3,4', 'somethingElse=1;2'].join('\n')
  );
  assert.deepStrictEqual(Object.keys(config).sort(), ['ARCHPALADIN', 'VOID HIGHLORD']);
  assert.strictEqual(config['VOID HIGHLORD'][0].safe, true);
  assert.strictEqual(config.ARCHPALADIN[1].op, '<');
});

test('Auto Attack runs the loaded draft and skips a safe skill whose condition is false', async () => {
  const preset = skillPresets.parsePreset('3:SH>60;2:SM<30');
  const h = harness({
    answers: { hasTarget: true, className: 'Void Highlord', health: 20, healthMax: 100, mana: 20 },
    presets: {
      draftFor: function () {
        return { skills: preset };
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  assert.deepStrictEqual(h.chrome.rotation(), preset, 'the loaded draft is the rotation');
  await h.chrome.tick();
  assert.strictEqual(h.count('useSkill'), 0, '20% HP does not satisfy SH>60');
  await h.chrome.tick();
  assert.deepStrictEqual(h.argsFor('useSkill'), ['2'], '20% mana satisfies SM<30');
  h.chrome.stop();
});

test('slot 5 is the potion: it waits for its cooldown and casts through UseSkill', async () => {
  const potion = { ready: 400 };
  const h = await rotationHarness('await 5;2', {
    skillAvailable: function (index) {
      return index === '5' ? potion.ready : 0;
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [], 'the potion is still cooling down');
  potion.ready = 0;
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '5']], 'the potion casts in its own slot');
  h.chrome.stop();
});

test('an aura If can gate the potion slot as a priority cast', async () => {
  const aura = { value: 0 };
  const h = await rotationHarness('1;if aura "Felicitous Philtre"=0 {5};2', {
    selfAura: function () {
      return aura.value;
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '5']], 'a missing potion aura drinks the potion first');
  aura.value = 1;
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h).slice(-1), [['useSkill', '1']], 'the live aura lets the rotation continue');
  h.chrome.stop();
});

test('aura If blocks read self and target stacks and skip when their condition is not met', async () => {
  const auras = { self: 2, target: 0 };
  const cooldown = {};
  const h = await rotationHarness('if aura "Arcane Flux">=2 { 3 };if target aura "Chi">=1 { 4 };1', {
    selfAura: function () {
      return auras.self;
    },
    targetAura: function () {
      return auras.target;
    },
    skillAvailable: function (index) {
      return cooldown[index] ? 400 : 0;
    },
    useSkill: function (index) {
      cooldown[index] = true;
      return true;
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '3']], 'two self stacks meet the condition');
  await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h),
    [
      ['useSkill', '3'],
      ['useSkill', '1']
    ],
    'no target stacks skips the target block and the rotation keeps going'
  );
  auras.target = 1;
  await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h).slice(-1),
    [['useSkill', '4']],
    'one target stack meets the condition, ahead of the rotation'
  );
  h.chrome.stop();

  const absent = await rotationHarness('if aura "Arcane Flux"=0 { 2 };1', { selfAura: 0 });
  await absent.chrome.tick();
  assert.deepStrictEqual(casts(absent), [['useSkill', '2']], 'an absent aura is zero stacks');
  absent.chrome.stop();
});

test('an aura conjunction casts only while every clause holds', async () => {
  const auras = { world: 0, fool: 0 };
  const h = await rotationHarness('if aura "XXI - The World"=0 && aura "0 - The Fool"=0 { 1 };2;3', {
    selfAura: function (name) {
      return name === 'XXI - The World' ? auras.world : auras.fool;
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '1']], 'both absent starts the cycle');
  auras.world = 1;
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h).slice(-1), [['useSkill', '2']], 'The World active closes the gate');
  auras.world = 0;
  auras.fool = 1;
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h).slice(-1), [['useSkill', '3']], 'The Fool active closes it too');
  auras.fool = 0;
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h).slice(-1), [['useSkill', '1']], 'both absent opens it again');
  h.chrome.stop();

  const unreadable = await rotationHarness('if aura "Bad"=1 && aura "Good"=1 { 2 };1', {
    selfAura: function (name) {
      if (name === 'Bad') throw new Error('no tap');
      return 1;
    }
  });
  await unreadable.chrome.tick();
  assert.deepStrictEqual(
    casts(unreadable),
    [['useSkill', '1']],
    'a readable clause after an unreadable one does not cast'
  );
  assert.match((await unreadable.chrome.state()).values.autoAttackError, /Bad.*no tap/);
  unreadable.chrome.stop();

  const brokenBeforeFalse = await rotationHarness('if aura "Bad"=1 && SH<10 { 2 };1', {
    health: 20,
    selfAura: function (name) {
      if (name === 'Bad') throw new Error('no tap');
      return 1;
    }
  });
  await brokenBeforeFalse.chrome.tick();
  assert.deepStrictEqual(
    casts(brokenBeforeFalse),
    [['useSkill', '1']],
    'an unreadable clause keeps its pause ahead of a false one'
  );
  assert.match((await brokenBeforeFalse.chrome.state()).values.autoAttackError, /Bad.*no tap/);
  brokenBeforeFalse.chrome.stop();
});

test('an unreadable aura read is reported while the rest of the rotation casts', async () => {
  const h = await rotationHarness('if aura "Arcane Flux">=1 { 3 };1', {
    selfAura: function () {
      throw new Error('no tap');
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '1']], 'the rest of the rotation still casts');
  const state = await h.chrome.state();
  assert.match(state.values.autoAttackError, /Arcane Flux.*no tap/);
  assert.match(state.error, /Arcane Flux.*no tap/);
  assert.match(await h.chrome.status(), /Arcane Flux.*no tap/, 'the light status read carries it');
  assert.strictEqual(state.values.autoAttack, true, 'the loop keeps running');
  h.chrome.stop();
});

test('a refused condition keeps its reason across other conditions and rotation changes', async () => {
  const h = await rotationHarness('if aura "Bad">=1 {3};if aura "Good">=1 {2};4', {
    selfAura: function (name) {
      if (name === 'Bad') throw new Error('no tap');
      return 1;
    },
    skillAvailable: function (index) {
      return index === '2' ? 400 : 0;
    }
  });
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '4']], 'the rest of the rotation still casts');
  let state = await h.chrome.state();
  assert.match(state.values.autoAttackError, /Bad.*no tap/, 'a later condition read does not clear the failed one');
  assert.match(state.error, /Bad.*no tap/, 'the strip reason is the same failure');
  h.chrome.useSkillText('1;2', true);
  state = await h.chrome.state();
  assert.strictEqual(state.values.autoAttackError, null, 'a rotation change clears the reasons');
  assert.strictEqual(state.error, null, 'and the strip reason with it');
  h.chrome.stop();
});

test('ending Auto Attack on sign-out clears the last reason', async () => {
  const h = await rotationHarness('if aura "Arcane Flux">=1 { 3 };1', {
    selfAura: function () {
      throw new Error('no tap');
    }
  });
  await h.chrome.tick();
  let state = await h.chrome.state();
  assert.match(state.error, /no tap/);
  h.session.signedIn = async function () {
    return false;
  };
  await h.chrome.tick();
  state = await h.chrome.state();
  assert.strictEqual(state.values.autoAttack, false, 'the loop stopped');
  assert.strictEqual(state.values.autoAttackError, null, 'the aura reason is gone');
  assert.strictEqual(state.error, engine.ERRORS.notSignedIn, 'the strip says why the loop stopped');
  h.chrome.stop();
});

test('the light status carries the signed-out reason too', async () => {
  const h = harness({ answers: { signedIn: false } });
  assert.strictEqual(await h.chrome.status(), engine.ERRORS.notSignedIn);
  h.chrome.stop();
});

test('a single-skill aura If is a priority check, ahead of spam, waits and the rotation', async () => {
  const spam = await rotationHarness('spam 0 60000ms;if aura "Arcane Flux">=8 {4}', { selfAura: 8, skillAvailable: 0 });
  await spam.chrome.tick();
  assert.deepStrictEqual(casts(spam), [['useSkill', '4']], 'the conditional cast wins over the spam');
  spam.session.skillAvailable = async function (index) {
    return index === '4' ? 400 : 0;
  };
  await spam.chrome.tick();
  assert.deepStrictEqual(
    casts(spam),
    [
      ['useSkill', '4'],
      ['useSkill', '0']
    ],
    'an unready conditional leaves the spam to cast'
  );
  spam.chrome.stop();

  const waiting = await rotationHarness('wait 500ms;if aura "Arcane Flux">=8 {4};2', {
    selfAura: 8,
    skillAvailable: 0
  });
  await waiting.chrome.tick();
  assert.deepStrictEqual(
    casts(waiting),
    [['useSkill', '4']],
    'the conditional fires while the wait holds the rotation'
  );
  waiting.chrome.stop();

  const ahead = await rotationHarness('1;if aura "Arcane Flux">=8 {4};2', { selfAura: 8, skillAvailable: 0 });
  await ahead.chrome.tick();
  assert.deepStrictEqual(casts(ahead), [['useSkill', '4']], 'the conditional fires before the normal step');
  ahead.chrome.stop();

  const used = {};
  const skip = await rotationHarness('1;if aura "Arcane Flux">=8 {4};2', {
    selfAura: 8,
    skillAvailable: function (index) {
      return used[index] ? 400 : 0;
    },
    useSkill: function (index) {
      used[index] = true;
      return true;
    }
  });
  for (let i = 0; i < 3; i++) await skip.chrome.tick();
  assert.deepStrictEqual(
    casts(skip).map(function (call) {
      return call[1];
    }),
    ['4', '1', '2'],
    'the walk skips a priority block, so its skill is not cast a second time'
  );
  skip.chrome.stop();

  const safe = await rotationHarness('1;if aura "Arcane Flux">=1 {3:SH>50};2', {
    selfAura: 1,
    health: 100,
    healthMax: 100,
    skillAvailable: 0
  });
  await safe.chrome.tick();
  assert.deepStrictEqual(casts(safe), [['useSkill', '3']], 'a one-skill block with a safe step is a priority check');
  safe.chrome.stop();

  const held = await rotationHarness('1;if aura "Arcane Flux">=1 {3:SH>50};2', {
    selfAura: 1,
    health: 40,
    healthMax: 100,
    skillAvailable: 0
  });
  await held.chrome.tick();
  assert.deepStrictEqual(casts(held), [['useSkill', '1']], 'the safe step holds the priority cast');
  held.chrome.stop();
});

test('a refused priority cast does not stop the rest of the rotation', async () => {
  const logs = [];
  const h = harness({
    answers: {
      hasTarget: true,
      selfAura: 1,
      skillAvailable: 0,
      useSkill: function (index) {
        return index !== '4';
      }
    },
    presets: {
      draftFor: function () {
        return { skills: skillPresets.parsePreset('if aura "Arcane Flux">=1 {4};1') };
      }
    },
    log: function (line) {
      logs.push(line);
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h).map(function (call) {
      return call[1];
    }),
    ['4', '1'],
    'the refused priority skill is followed by the normal rotation'
  );
  const state = await h.chrome.state();
  assert.match(state.values.autoAttackError, /skill 4/, 'the strip keeps the priority refusal after the normal cast');
  assert.match(state.error, /skill 4/, 'the status line carries the same refusal');
  assert.ok(
    logs.some(function (line) {
      return /skill 4/.test(line);
    }),
    JSON.stringify(logs)
  );
  h.chrome.stop();
});

test('a priority refusal clears when its gate closes', async () => {
  const gate = { open: true };
  const h = await rotationHarness('if aura "Arcane Flux">=1 {4};1', {
    selfAura: function () {
      return gate.open ? 1 : 0;
    },
    skillAvailable: 0,
    useSkill: function (index) {
      return index !== '4';
    }
  });
  await h.chrome.tick();
  assert.match((await h.chrome.state()).error, /skill 4/);
  gate.open = false;
  await h.chrome.tick();
  const state = await h.chrome.state();
  assert.strictEqual(state.values.autoAttackError, null, 'the closed gate drops the refusal');
  assert.strictEqual(state.error, null);
  h.chrome.stop();
});

test('a closed priority gate clears a refusal when the block is the whole rotation', async () => {
  const gate = { open: true };
  const h = await rotationHarness('if aura "Arcane Flux">=1 {4}', {
    selfAura: function () {
      return gate.open ? 1 : 0;
    },
    skillAvailable: 0,
    useSkill: function () {
      return false;
    }
  });
  await h.chrome.tick();
  assert.match((await h.chrome.state()).error, /skill 4/);
  gate.open = false;
  await h.chrome.tick();
  const state = await h.chrome.state();
  assert.strictEqual(state.values.autoAttackError, null);
  assert.strictEqual(state.error, null);
  h.chrome.stop();
});

test('a closed or unreadable aura gate drops its body safe reason', async () => {
  const gate = { value: 1 };
  const h = await rotationHarness('if aura "Arcane Flux">=1 {3:SH>50}', {
    selfAura: function () {
      if (gate.value === null) throw new Error('no tap');
      return gate.value;
    },
    health: function () {
      throw new Error('no health');
    },
    skillAvailable: 0
  });
  await h.chrome.tick();
  assert.match((await h.chrome.state()).error, /no health/);
  gate.value = null;
  await h.chrome.tick();
  const state = await h.chrome.state();
  assert.match(state.error, /aura "Arcane Flux".*no tap/);
  assert.doesNotMatch(state.error, /no health/, 'the closed gate drops the body reason');
  h.chrome.stop();
});

test('a closed multi-skill gate drops its body reason', async () => {
  const x = { value: 1 };
  const h = await rotationHarness('if aura "Arcane Flux">=1 {3:SH>50;4};1', {
    selfAura: function () {
      return x.value;
    },
    health: function () {
      throw new Error('no health');
    },
    skillAvailable: 0
  });
  await h.chrome.tick();
  assert.match((await h.chrome.state()).error, /no health/);
  x.value = 0;
  for (let i = 0; i < 5; i++) await h.chrome.tick();
  const state = await h.chrome.state();
  assert.doesNotMatch(state.error || '', /no health/, 'the walk drops the body reason too');
  h.chrome.stop();
});

test('multi-skill and basic-attack If blocks keep their rotation place', async () => {
  const block = await rotationHarness('spam 0 60000ms;if aura "Arcane Flux">=8 {4;3}', {
    selfAura: 8,
    skillAvailable: 0
  });
  await block.chrome.tick();
  assert.deepStrictEqual(casts(block), [['useSkill', '0']], 'a two-skill If is not a priority rule');
  block.chrome.stop();

  const basic = await rotationHarness('1;if aura "Arcane Flux">=8 {0};2', { selfAura: 8, skillAvailable: 0 });
  await basic.chrome.tick();
  assert.deepStrictEqual(casts(basic), [['useSkill', '1']], 'a basic-attack If is not a priority rule');
  basic.chrome.stop();
});

test('no loaded draft falls back to skills 1-4', async () => {
  const h = harness({
    answers: { hasTarget: true, className: 'No Class' },
    presets: {
      draftFor: function () {
        return null;
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  assert.deepStrictEqual(
    h.chrome.rotation().map(function (one) {
      return one.index;
    }),
    ['1', '2', '3', '4']
  );
  h.chrome.stop();
});

test('a loaded preset applies immediately while edits wait for the next enable', async () => {
  const draft = { skills: skillPresets.parsePreset('1;2') };
  const h = harness({
    answers: { hasTarget: true, className: 'Void Highlord' },
    presets: {
      draftFor: function () {
        return draft;
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  assert.deepStrictEqual(
    h.chrome.rotation().map(function (one) {
      return one.index;
    }),
    ['1', '2']
  );

  h.chrome.useSkillText('3;4');
  assert.deepStrictEqual(
    h.chrome.rotation().map(function (one) {
      return one.index;
    }),
    ['3', '4'],
    'loading a preset changes the live rotation without a toggle'
  );

  draft.skills = skillPresets.parsePreset('4;3');
  assert.deepStrictEqual(
    h.chrome.rotation().map(function (one) {
      return one.index;
    }),
    ['3', '4'],
    'editing the draft does not change the rotation already running'
  );

  await h.chrome.action('autoAttack', { checked: false });
  await h.chrome.action('autoAttack', { checked: true });
  assert.deepStrictEqual(
    h.chrome.rotation().map(function (one) {
      return one.index;
    }),
    ['4', '3'],
    're-enabling reads the edited draft'
  );
  h.chrome.stop();
});

test('the preset source keeps named class presets and reads ClientConfig as a named source', () => {
  let data = { autoAttackPresets: { 'VOID HIGHLORD': { Boss: '4:SH>60;1' } } };
  const source = skillPresets.createPresetSource({
    files: ['/app/ClientConfig.cfg'],
    readFile: function () {
      return 'SS.VOID HIGHLORD=1;2\nSS.SHAMAN=1;2:SM>30';
    },
    store: {
      read: function () {
        return JSON.parse(JSON.stringify(data));
      },
      write: function (next) {
        data = JSON.parse(JSON.stringify(next));
      }
    }
  });
  assert.deepStrictEqual(
    source.presetList('void highlord').map(function (one) {
      return one.name;
    }),
    ['Boss', 'ClientConfig']
  );
  assert.deepStrictEqual(
    source.presetList('Shaman').map(function (one) {
      return one.name;
    }),
    ['ClientConfig']
  );
  assert.deepStrictEqual(source.presetList('Nobody'), []);

  source.savePreset('Void Highlord', 'Farm', '2;3');
  assert.deepStrictEqual(
    data.autoAttackPresets['VOID HIGHLORD'],
    {
      Boss: '4:SH>60;1',
      Farm: { text: '2;3', automaticBasicAttack: true }
    },
    'presets are stored by class and name'
  );
  source.savePreset('Void Highlord', 'boss', '3;4');
  assert.strictEqual(
    data.autoAttackPresets['VOID HIGHLORD'].Boss.text,
    '3;4',
    'a name differing only by case updates the existing preset'
  );

  const loaded = source.loadPreset('Void Highlord', 'Farm');
  assert.deepStrictEqual(
    loaded.skills.map(function (one) {
      return one.index;
    }),
    ['2', '3']
  );
  assert.strictEqual(source.draftFor('Void Highlord').name, 'Farm');
  assert.strictEqual(source.draftFor('Shaman'), null);
});

// ------------------------------------------------------------------- the cell and pad pickers

test('the refresh control reads the cells and the position, then re-issues the move', async () => {
  const h = harness();
  const answer = await h.chrome.action('refreshCell', {});
  assert.strictEqual(answer.ok, true);
  assert.deepStrictEqual(
    h.argsFor('jump'),
    ['battleon', 'Spawn'],
    'btnGetCell_Click re-issues MoveToCell(Player.Cell, Player.Pad)'
  );
  assert.deepStrictEqual(answer.view.options.cell, ['battleon', 'yulgar']);
});

test('picking a cell moves there; picking a pad keeps the cell the character stands in', async () => {
  const h = harness();
  await h.chrome.action('cell', { value: 'yulgar' });
  assert.deepStrictEqual(h.argsFor('jump'), ['yulgar', 'Spawn']);

  const pad = harness();
  await pad.chrome.action('pad', { value: 'Left' });
  assert.deepStrictEqual(
    pad.argsFor('jump'),
    ['battleon', 'Left'],
    'cbPads_SelectedIndexChanged moves to the pad in the current cell'
  );
});

test('the pickers and the refresh refuse while nobody is signed in, as the reference does', async () => {
  const h = harness({ answers: { signedIn: false } });
  const moved = await h.chrome.action('cell', { value: 'yulgar' });
  assert.strictEqual(moved.ok, false);
  assert.strictEqual(moved.error, engine.ERRORS.notSignedIn);
  assert.strictEqual(h.count('jump'), 0, 'nothing was moved');
  const refresh = await h.chrome.action('refreshCell', {});
  assert.strictEqual(refresh.ok, false);
  assert.deepStrictEqual(refresh.view.options.cell, [], 'and no cell list is offered');
});

test('the refresh refuses while the map is still loading, as its own guard does', async () => {
  const h = harness({ answers: { ready: false } });
  const answer = await h.chrome.action('refreshCell', {});
  assert.strictEqual(answer.ok, false);
  assert.ok(/loading/.test(answer.error), answer.error);
  assert.strictEqual(h.count('jump'), 0);
});

test('a cell list that cannot be read is reported rather than answered with an empty box', async () => {
  const h = harness({ reads: { cells: false } });
  const answer = await h.chrome.action('refreshCell', {});
  assert.strictEqual(answer.ok, false);
  assert.ok(/GetCells/.test(answer.error) || /no member/.test(answer.error), answer.error);
});

// ----------------------------------------------------------------------------------------- Bank

test('toolbar Bank opens the game Bank UI through the session', async () => {
  const h = harness();
  const answer = await h.chrome.action('bank', {});
  assert.strictEqual(answer.ok, true);
  assert.strictEqual(h.count('showBank'), 1);
});

test('an unknown control is refused by name rather than silently ignored', async () => {
  const h = harness();
  const answer = await h.chrome.action('nonsense', {});
  assert.strictEqual(answer.ok, false);
  assert.ok(/nonsense/.test(answer.error), answer.error);
});

test('the strip leaves no timer behind when it stops', async () => {
  const cleared = [];
  const made = [];
  const chrome = createChrome({
    session: null,
    runtime: {
      state: function () {
        return { running: false };
      },
      start: function () {
        return Promise.resolve({ ok: true });
      },
      stop: function () {
        return Promise.resolve({ ok: true });
      }
    },
    bot: function () {
      return EMPTY_BOT;
    },
    timers: {
      setInterval: function () {
        made.push(42);
        return 42;
      },
      clearInterval: function (id) {
        cleared.push(id);
      }
    },
    log: function () {}
  });
  // With nobody signed in there is nothing to attack, so the timer is only started by a tick.
  const session = {
    signedIn: function () {
      return Promise.resolve(false);
    }
  };
  const signedOut = createChrome({
    session: session,
    runtime: {
      state: function () {
        return { running: false };
      },
      start: function () {
        return Promise.resolve({ ok: true });
      },
      stop: function () {
        return Promise.resolve({ ok: true });
      }
    },
    bot: function () {
      return EMPTY_BOT;
    },
    timers: {
      setInterval: function () {
        made.push(7);
        return 7;
      },
      clearInterval: function (id) {
        cleared.push(id);
      }
    },
    log: function () {}
  });
  assert.strictEqual(
    (await signedOut.action('autoAttack', { checked: true })).ok,
    false,
    'nothing is ticking while no character is signed in'
  );
  chrome.stop();
  assert.deepStrictEqual(cleared, [], 'nothing was ticking, so nothing is cleared');
  assert.deepStrictEqual(made, []);
});

test('every game read the strip makes is a loader name the surface answers', () => {
  const source = [
    fs.readFileSync(path.join(clientRoot, 'features/chrome/chrome.js'), 'utf8'),
    fs.readFileSync(path.join(clientRoot, 'features/auto-attack/runner.js'), 'utf8')
  ].join('\n');
  // The session members the strip reads, each of which is a loader name in bot/session.js rather
  // than a dot-path spelled out here. The rotation loop lives in its own module and is included.
  [
    'signedIn',
    'cell',
    'pad',
    'cells',
    'ready',
    'jump',
    'hasTarget',
    'attackMonster',
    'skillAvailable',
    'useSkill',
    'className',
    'mana',
    'selfAura',
    'targetAura'
  ].forEach(function (name) {
    assert.ok(
      source.indexOf("read('" + name + "'") !== -1 || source.indexOf('read("' + name + '"') !== -1,
      'the strip must read ' + name
    );
  });
  assert.strictEqual(source.indexOf('world.'), -1, 'no dot-path is spelled out here');
  assert.strictEqual(
    source.indexOf('loaderCall'),
    -1,
    'the strip reads through the session, not through the raw loader surface'
  );
});

test('the strip keeps the reference controls and adds the Auto Attack skill editor', () => {
  const h = harness();
  const controls = h.chrome.controls();
  assert.strictEqual(controls.length, 9);
  assert.deepStrictEqual(
    controls.map(function (one) {
      return one.id;
    }),
    ['startBot', 'autoAttack', 'autoSkillSet', 'pad', 'cell', 'refreshCell', 'bank', 'equipmentSet', 'equipSavedSet']
  );
  // A label from the locale catalog wins, so a translated build shows its own words.
  const localised = createChrome({
    messages: { startBot: 'Iniciar Bot', bank: 'Banco' },
    session: null,
    runtime: null
  });
  const labels = localised.controls().map(function (one) {
    return one.label;
  });
  assert.strictEqual(labels[0], 'Iniciar Bot');
  assert.strictEqual(labels[6], 'Banco');
});

test('a pending Auto Attack enable is invalidated by stop and by a rotation change', async () => {
  for (const invalidate of ['stop', 'use']) {
    const made = [];
    const h = harness({
      timers: {
        setInterval: function (fn) {
          made.push(fn);
          return 1;
        },
        clearInterval: function () {}
      }
    });
    let release;
    const waiting = new Promise(function (resolve) {
      release = resolve;
    });
    h.session.signedIn = function () {
      return waiting;
    };
    const pending = h.chrome.action('autoAttack', { checked: true });
    await new Promise(setImmediate);
    if (invalidate === 'stop') h.chrome.stop();
    else h.chrome.useSkillText('3;4');
    release(true);
    const answer = await pending;
    assert.strictEqual(answer.ok, false, invalidate + ' invalidates the enable');
    assert.strictEqual(answer.error, 'Auto Attack selection changed.');
    assert.strictEqual(h.chrome.autoAttack(), false);
    assert.strictEqual(made.length, 0, invalidate + ' leaves no interval behind');
    if (invalidate === 'use') {
      assert.deepStrictEqual(
        h.chrome.rotation().map(function (one) {
          return one.index;
        }),
        ['3', '4'],
        'the pending enable cannot replace the rotation applied while it waited'
      );
    }
  }
});

test('the latest of two overlapping Auto Attack enables wins', async () => {
  const made = [];
  const h = harness({
    timers: {
      setInterval: function (fn) {
        made.push(fn);
        return made.length;
      },
      clearInterval: function () {}
    }
  });
  const releases = [];
  let asked = 0;
  h.session.signedIn = function () {
    asked++;
    if (asked <= 2)
      return new Promise(function (resolve) {
        releases.push(resolve);
      });
    return Promise.resolve(true);
  };
  const first = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  const second = h.chrome.action('autoAttack', { checked: true });
  await new Promise(setImmediate);
  assert.strictEqual(releases.length, 2, 'both enables are waiting on the signed-in read');
  releases[0](true);
  await new Promise(setImmediate);
  releases[1](true);
  const answers = await Promise.all([first, second]);
  assert.strictEqual(answers[0].ok, false, 'the earlier enable is invalidated by the later one');
  assert.strictEqual(answers[0].error, 'Auto Attack selection changed.');
  assert.strictEqual(answers[1].ok, true);
  assert.strictEqual(h.chrome.autoAttack(), true);
  assert.strictEqual(made.length, 1, 'only the winning enable starts a timer');
  h.chrome.stop();
});

test('Auto Attack enable restores remembered named presets for the detected class', async () => {
  let data = {
    autoAttackPresets: {
      SHAMAN: { Farm: '2;3' },
      'VOID HIGHLORD': { Boss: '4;1' }
    }
  };
  const store = {
    read: function () {
      return JSON.parse(JSON.stringify(data));
    },
    write: function (next) {
      data = JSON.parse(JSON.stringify(next));
    }
  };
  const selected = skillPresets.createPresetSource({ store: store, files: [] });
  selected.loadPreset('Shaman', 'Farm');
  selected.loadPreset('Void Highlord', 'Boss');
  const answers = { className: ' shaman ' };
  const h = harness({ answers: answers, presets: skillPresets.createPresetSource({ store: store, files: [] }) });
  try {
    await h.chrome.action('autoAttack', { checked: true });
    assert.deepStrictEqual(
      h.chrome.rotation().map(function (one) {
        return one.index;
      }),
      ['2', '3']
    );
    await h.chrome.action('autoAttack', { checked: false });
    answers.className = 'Void Highlord';
    await h.chrome.action('autoAttack', { checked: true });
    assert.deepStrictEqual(
      h.chrome.rotation().map(function (one) {
        return one.index;
      }),
      ['4', '1']
    );
    await h.chrome.action('autoAttack', { checked: false });
    answers.className = 'Nobody';
    await h.chrome.action('autoAttack', { checked: true });
    assert.deepStrictEqual(
      h.chrome.rotation().map(function (one) {
        return one.index;
      }),
      ['1', '2', '3', '4']
    );
  } finally {
    h.chrome.stop();
  }
});

test('toolbar saved equipment choices refresh on interaction and equip via the shared Sets instance', async () => {
  let listing = [{ name: 'farm.gset', path: 'nested/farm.gset' }];
  const calls = [];
  const chrome = createFromHost(
    {
      log: function () {},
      getStore: function () {
        return {
          read: function () {
            return {};
          }
        };
      }
    },
    {
      session: { signedIn: async () => false },
      equipmentSets: {
        handle: async function (channel, event, args) {
          calls.push([channel, args]);
          return channel === 'listSets' ? { sets: listing } : { requested: 1, error: null };
        }
      }
    }
  );
  assert.deepStrictEqual((await chrome.state()).options.equipmentSet, [
    { label: 'farm.gset', value: 'nested/farm.gset' }
  ]);
  listing = [];
  assert.strictEqual((await chrome.state()).values.equipmentSet, '');
  assert.strictEqual(calls.length, 2, 'routine state reads refresh account sets');
  const refreshed = await chrome.action('equipmentSet', { refresh: true });
  assert.deepStrictEqual(refreshed.view.options.equipmentSet, []);
  const equipped = await chrome.action('equipSavedSet', { value: 'nested/farm.gset' });
  assert.strictEqual(equipped.ok, true);
  assert.match(equipped.message, /1 changed/);
  assert.strictEqual(chrome.controls().find((control) => control.id === 'equipSavedSet').pendingLabel, 'Equipping…');
  assert.ok(calls.some((call) => call[0] === 'equipSavedSet' && call[1][0] === 'nested/farm.gset'));
  const select = chrome.controls().find((control) => control.id === 'equipmentSet');
  assert.strictEqual(select.refreshOnFocus, true);
  assert.match(select.placeholder, /Client → Sets/);
});

function casts(h) {
  return h.calls
    .filter(function (call) {
      return /^(useSkill|forceUseSkill)$/.test(call.call);
    })
    .map(function (call) {
      return [call.call, call.args[0]];
    });
}

async function rotationHarness(text, answers) {
  const h = harness({
    answers: answers,
    presets: {
      draftFor: function () {
        return { skills: skillPresets.parsePreset(text) };
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  return h;
}

test('if blocks test strict HP/MP once on entry and finish their chosen steps in order', async () => {
  const answers = { health: 50, mana: 20 };
  const h = await rotationHarness('if SH<50 { 1;2 };if SM<30 { 3;4 }', answers);
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '3']], 'equal HP skips strict less-than');
  answers.mana = 100;
  await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h),
    [
      ['useSkill', '3'],
      ['useSkill', '4']
    ],
    'block predicate is not retested'
  );
  h.chrome.stop();
});

test('cooldown casts rotate fairly without consuming or starving the main combo', async () => {
  const h = await rotationHarness('1;2;cooldown { 3;4 }');
  for (let i = 0; i < 8; i++) await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h).map(function (call) {
      return call[1];
    }),
    ['3', '1', '4', '2', '3', '1', '4', '2']
  );
  h.chrome.stop();
});

test('pending explicit waits poll while cooldown casts continue and main resumes', async () => {
  let clock = 0;
  let ready = 400;
  const h = harness({
    now: function () {
      return clock;
    },
    answers: {
      skillAvailable: function (index) {
        return index === '2' ? ready : 0;
      }
    },
    presets: {
      draftFor: function () {
        return { skills: skillPresets.parsePreset('wait 500ms;ready 2;1;cooldown { 4 }') };
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  for (let i = 0; i < 6; i++) await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h).map(function (call) {
      return call[1];
    }),
    ['4', '4', '4']
  );
  clock = 500;
  for (let i = 0; i < 4; i++) await h.chrome.tick();
  assert.ok(
    !casts(h).some(function (call) {
      return call[1] === '1';
    })
  );
  ready = 0;
  for (let i = 0; i < 4; i++) await h.chrome.tick();
  assert.strictEqual(
    casts(h).filter(function (call) {
      return call[1] === '1';
    }).length,
    1
  );
  assert.ok(
    !casts(h).some(function (call) {
      return call[1] === '2';
    }),
    'ready never casts'
  );
  h.chrome.stop();
});

test('cooldown readiness failures skip optional casts; refusals are reported without forcing', async () => {
  for (const value of [400, null, undefined, NaN, 'invalid']) {
    const h = await rotationHarness('1;cooldown { 4 }');
    h.session.skillAvailable = async function () {
      return value;
    };
    await h.chrome.tick();
    if (value === 400) {
      assert.deepStrictEqual(casts(h), [], 'a readable plain run with nothing ready waits instead of blind-pressing');
    } else {
      assert.deepStrictEqual(
        casts(h),
        [['useSkill', '1']],
        'an unreadable readiness still makes the reference blind attempt'
      );
    }
    h.chrome.stop();
  }
  const h = await rotationHarness('1;cooldown { 4 }', { className: 'Chrono Shadow' });
  h.session.useSkill = async function () {
    throw new Error('cast refused');
  };
  await h.chrome.tick();
  assert.match((await h.chrome.state()).values.autoAttackError, /skill 4: cast refused/);
  assert.strictEqual(h.count('forceUseSkill'), 0);
  h.chrome.stop();
});

test('async ticks serialize and stale cooldown, readiness, condition and cast reads cannot advance replacement rotations', async () => {
  for (const scenario of [
    { text: '1;cooldown { 4 }', read: 'skillAvailable' },
    { text: 'ready 2;1', read: 'skillAvailable' },
    { text: 'spam 0 2000ms;1', read: 'skillAvailable' },
    { text: 'spam 0 until SM<=15 max 2000ms;1', read: 'mana' },
    { text: 'if SH>20 { 1;2 };3', read: 'health' },
    { text: '1;2', read: 'className' }
  ]) {
    for (const disable of [false, true]) {
      const h = await rotationHarness(scenario.text);
      let release;
      let entered;
      const waiting = new Promise(function (resolve) {
        entered = resolve;
      });
      const original = h.session[scenario.read];
      h.session[scenario.read] = function () {
        entered();
        return new Promise(function (resolve) {
          release = resolve;
        });
      };
      const running = h.chrome.tick();
      await waiting;
      await h.chrome.tick();
      assert.deepStrictEqual(casts(h), [], 'overlapping tick is ignored');
      if (disable) await h.chrome.action('autoAttack', { checked: false });
      else h.chrome.useSkillText('3;4');
      release(scenario.read === 'className' ? 'No Class' : 0);
      await running;
      assert.deepStrictEqual(casts(h), [], 'stale operation cannot cast');
      h.session[scenario.read] = original;
      if (disable) {
        h.chrome.useSkillText('3;4');
        await h.chrome.action('autoAttack', { checked: true });
        h.chrome.useSkillText('3;4');
      }
      await h.chrome.tick();
      assert.deepStrictEqual(casts(h), [['useSkill', '3']], 'replacement starts at first step');
      h.chrome.stop();
    }
  }
});

test('a waiting main cast gets the shared cooldown before optional spam when both become ready', async () => {
  let ready = false;
  const h = await rotationHarness('1wait;2;cooldown { 4 }', {
    skillAvailable: function (index) {
      return index === '1' && !ready ? 500 : 0;
    }
  });
  await h.chrome.tick(); // optional 4
  await h.chrome.tick(); // pending main 1
  await h.chrome.tick(); // optional 4
  ready = true;
  await h.chrome.tick(); // main wins despite optional being ready
  assert.deepStrictEqual(
    casts(h).map(function (call) {
      return call[1];
    }),
    ['4', '4', '1']
  );
  h.chrome.stop();
});

test('invalid replacement text leaves the live rotation and cursor intact', async () => {
  const h = await rotationHarness('1;2');
  await h.chrome.tick();
  assert.throws(function () {
    h.chrome.useSkillText('if SH<50 { 3');
  }, /brace/);
  await h.chrome.tick();
  assert.deepStrictEqual(
    casts(h).map(function (call) {
      return call[1];
    }),
    ['1', '2']
  );
  h.chrome.stop();
});

test('await holds the rotation until ready and casts before advancing', async () => {
  const h = await rotationHarness('await 2;3', { skillAvailable: 400 });
  await h.chrome.tick();
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), []);
  h.session.skillAvailable = async function () {
    return 0;
  };
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [['useSkill', '2']]);
  await h.chrome.tick();
  assert.deepStrictEqual(casts(h), [
    ['useSkill', '2'],
    ['useSkill', '3']
  ]);
  h.chrome.stop();
});

test('right-click skill editor lists, selects and validates saves for the detected class', async () => {
  let data = { autoAttackPresets: { SHAMAN: { Farm: '2;4' } } };
  const source = skillPresets.createPresetSource({
    files: [],
    store: {
      read: () => data,
      write: (next) => {
        data = next;
      }
    }
  });
  const h = harness({ presets: source, answers: { className: 'Shaman' } });
  const open = await h.chrome.action('autoSkillSet', { contextEditor: true });
  assert.strictEqual(open.ok, true);
  assert.deepStrictEqual(
    open.editor.items.map((item) => item.label),
    ['Default', 'Custom (unsaved)', 'Farm']
  );
  const selected = await h.chrome.action('autoSkillSet', { contextEditor: true, name: 'Farm' });
  assert.strictEqual(selected.editor.text, '2;4');
  const temporary = await h.chrome.action('autoSkillSet', {
    contextEditor: true,
    draft: true,
    className: 'Shaman',
    name: 'Farm',
    text: '3;2',
    booleanOption: false
  });
  assert.strictEqual(temporary.editor.text, '3;2');
  assert.strictEqual(temporary.editor.booleanOption.checked, false);
  assert.strictEqual(data.autoAttackPresets.SHAMAN.Farm, '2;4', 'temporary edits leave the saved preset alone');
  const reopened = await h.chrome.action('autoSkillSet', { contextEditor: true });
  assert.strictEqual(reopened.editor.text, '3;2', 'reopening keeps the temporary draft');
  const invalid = await h.chrome.action('autoSkillSet', {
    contextEditor: true,
    save: true,
    name: 'Farm',
    text: 'if SH<50 {'
  });
  assert.strictEqual(invalid.ok, false);
  assert.strictEqual(data.autoAttackPresets.SHAMAN.Farm, '2;4');
  const saved = await h.chrome.action('autoSkillSet', {
    contextEditor: true,
    className: 'Shaman',
    save: true,
    name: 'Farm',
    text: '4;3'
  });
  assert.strictEqual(saved.editor.text, '4;3');
  assert.strictEqual(data.autoAttackPresets.SHAMAN.Farm.automaticBasicAttack, false);
  assert.strictEqual(data.autoAttackPresets.SHAMAN.Farm.text, '4;3');
  const changed = await h.chrome.action('autoSkillSet', {
    contextEditor: true,
    className: 'Other',
    save: true,
    name: 'Farm',
    text: '1'
  });
  assert.strictEqual(changed.ok, false);
  assert.strictEqual(data.autoAttackPresets.SHAMAN.Farm.text, '4;3');
});

test('disabling automatic basic attack preserves explicit slot zero casts', async () => {
  const settings = { automaticBasicAttack: false };
  const h = harness({
    store: {
      read: function () {
        return settings;
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.useSkillText('0;1');
  await h.chrome.tick();
  assert.ok(
    h.calls.some(function (one) {
      return one.call === 'cancelAutoAttack';
    })
  );
  assert.ok(
    h.calls.some(function (one) {
      return one.call === 'useSkill' && one.args[0] === '0' && one.args[1] === false;
    })
  );
  h.chrome.useSkillText('1', true);
  await h.chrome.tick();
  const cast = h.calls
    .filter(function (one) {
      return one.call === 'useSkill';
    })
    .pop();
  assert.deepStrictEqual(cast.args, ['1']);
});

test('Chrono Shadowhunter custom rotations never insert the built-in nuke and reload', async () => {
  const text = 'await 3;await 3;await 3;await 3;await 3;await 4;await 1';
  for (const live of [false, true]) {
    const h = live
      ? harness({
          answers: {
            className: 'Chrono Shadowhunter',
            mana: 10,
            selfAura: function () {
              return 1;
            }
          }
        })
      : await rotationHarness(text, {
          className: 'Chrono Shadowhunter',
          mana: 10,
          selfAura: function () {
            return 1;
          }
        });
    if (live) {
      await h.chrome.action('autoAttack', { checked: true });
      h.chrome.useSkillText(text);
    }
    try {
      for (let step = 0; step < 7; step++) await h.chrome.tick();
      assert.deepStrictEqual(
        casts(h).map(function (cast) {
          return cast[1];
        }),
        ['3', '3', '3', '3', '3', '4', '1']
      );
      h.chrome.useSkillText('');
      await h.chrome.tick();
      assert.strictEqual(casts(h).pop()[1], '4', 'Default restores the built-in combo');
    } finally {
      h.chrome.stop();
    }
  }
});

test('Chrono Shadowhunter spams basic attack for a bounded burst before its nuke', async () => {
  let clock = 0;
  let readiness = 0;
  const h = harness({
    now: () => clock,
    answers: {
      className: 'Chrono Shadowhunter',
      mana: 10,
      selfAura: () => 1,
      skillAvailable: () => readiness
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.useSkillText('await 1;spam 0 2000ms;await 4');
  try {
    await h.chrome.tick();
    clock = 150;
    await h.chrome.tick();
    assert.deepStrictEqual(casts(h), [
      ['forceUseSkill', '1'],
      ['forceUseSkill', '0']
    ]);
    for (const unavailable of [400, null, undefined, NaN, 'invalid']) {
      clock += 150;
      readiness = unavailable;
      await h.chrome.tick();
      assert.strictEqual(casts(h).length, 2, 'unavailable shots never cast or advance');
    }
    readiness = 0;
    clock = 1000;
    await h.chrome.tick();
    clock = 2149;
    await h.chrome.tick();
    assert.deepStrictEqual(
      casts(h).map((cast) => cast[1]),
      ['1', '0', '0', '0']
    );
    clock = 2150;
    await h.chrome.tick();
    assert.strictEqual(casts(h).length, 4, 'no shot at or after the deadline');
    await h.chrome.tick();
    assert.strictEqual(casts(h).pop()[1], '4', 'nuke follows the burst');
  } finally {
    h.chrome.stop();
  }
});

test('spam holds off optional casts and replacement or restart resets its deadline', async () => {
  let clock = 0;
  const h = harness({ now: () => clock });
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.useSkillText('spam 0 2000ms;1;cooldown { 4 }');
  try {
    await h.chrome.tick();
    clock = 1500;
    await h.chrome.tick();
    assert.deepStrictEqual(
      casts(h).map((cast) => cast[1]),
      ['0', '0']
    );
    h.chrome.useSkillText('spam 0 2000ms;2');
    await h.chrome.tick();
    clock = 2500;
    await h.chrome.tick();
    assert.ok(
      casts(h).every((cast) => cast[1] === '0'),
      'replacement gets a fresh duration'
    );
    await h.chrome.action('autoAttack', { checked: false });
    await h.chrome.tick();
    const count = casts(h).length;
    await h.chrome.action('autoAttack', { checked: true });
    h.chrome.useSkillText('spam 0 2000ms;3');
    clock = 10000;
    await h.chrome.tick();
    assert.strictEqual(casts(h).length, count + 1);
    assert.strictEqual(casts(h).pop()[1], '0', 'restart begins a fresh burst');
  } finally {
    h.chrome.stop();
  }
});

test('conditional spam stops at percentage thresholds, including strict and exact comparisons', async () => {
  for (const metric of ['SH', 'SM']) {
    for (const one of [
      { op: '<', initial: 30, reached: 20 },
      { op: '<=', initial: 40, reached: 30 },
      { op: '=', initial: 40, reached: 30 },
      { op: '>=', initial: 20, reached: 30 },
      { op: '>', initial: 30, reached: 40 }
    ]) {
      let current = one.initial;
      const h = await rotationHarness('spam 0 until ' + metric + one.op + '15 max 5000ms;await 1');
      h.session[metric === 'SM' ? 'mana' : 'health'] = async () => current;
      h.session[metric === 'SM' ? 'manaMax' : 'healthMax'] = async () => 200;
      try {
        await h.chrome.tick();
        assert.deepStrictEqual(
          casts(h).map((cast) => cast[1]),
          ['0']
        );
        current = one.reached;
        h.session.skillAvailable = async () => 400;
        await h.chrome.tick();
        assert.strictEqual(casts(h).length, 1, 'condition ends spam even while its skill is on cooldown');
        h.session.skillAvailable = async () => 0;
        await h.chrome.tick();
        assert.strictEqual(casts(h).pop()[1], '1', metric + one.op + ' must advance');
      } finally {
        h.chrome.stop();
      }
    }
  }
});

test('conditional spam awaits its first usable cast even when the condition is initially satisfied', async () => {
  let clock = 0;
  let health = 80;
  const h = harness({ now: () => clock });
  h.session.health = async () => health;
  await h.chrome.action('autoAttack', { checked: true });
  try {
    h.chrome.useSkillText('await spam 0 until SH>=80;1');
    await h.chrome.tick();
    assert.deepStrictEqual(
      casts(h).map((cast) => cast[1]),
      ['0'],
      'spam must cast before testing completion'
    );
    await h.chrome.tick();
    assert.strictEqual(casts(h).length, 1, 'condition ends spam on the following tick');
    await h.chrome.tick();
    assert.strictEqual(casts(h).pop()[1], '1');
    health = 20;
    h.chrome.useSkillText('await spam 0 until SH>=80 max 300ms;2');
    await h.chrome.tick();
    clock = 299;
    await h.chrome.tick();
    const count = casts(h).length;
    clock = 300;
    await h.chrome.tick();
    assert.strictEqual(casts(h).length, count, 'deadline does not cast');
    await h.chrome.tick();
    assert.strictEqual(casts(h).pop()[1], '2', 'unmet condition cannot hold the rotation forever');
  } finally {
    h.chrome.stop();
  }
});

test('conditional spam pauses on unreadable resources, recovers, and remains bounded', async () => {
  for (const value of [null, undefined, NaN, 'invalid', new Error('read failed')]) {
    let clock = 0;
    let current = value;
    const h = harness({ now: () => clock });
    h.session.mana = async () => {
      if (current instanceof Error) throw current;
      return current;
    };
    await h.chrome.action('autoAttack', { checked: true });
    h.chrome.useSkillText('spam 0 until SM<=15 max 300ms;1');
    try {
      await h.chrome.tick();
      assert.deepStrictEqual(casts(h), [], 'unreadable mana neither casts nor satisfies the condition');
      assert.match((await h.chrome.state()).values.autoAttackError, /skill 0/);
      current = 50;
      clock = 150;
      await h.chrome.tick();
      assert.strictEqual(casts(h).pop()[1], '0', 'casting resumes after recovery');
      current = value;
      clock = 300;
      await h.chrome.tick();
      await h.chrome.tick();
      assert.strictEqual(casts(h).pop()[1], '1', 'timeout still advances with unreadable mana');
    } finally {
      h.chrome.stop();
    }
  }
});

test('conditional spam awaits a usable shot across a delayed Reload refill without extra reload steps', async () => {
  let clock = 0;
  let mana = 10;
  let refillAt = Infinity;
  const successful = [];
  const h = harness({
    now: () => clock,
    answers: {
      className: 'Chrono Shadowhunter',
      mana: () => {
        if (clock >= refillAt) {
          mana = 100;
          refillAt = Infinity;
        }
        return mana;
      },
      forceUseSkill: (index) => {
        if (index === '1') {
          refillAt = clock + 600;
          successful.push(index);
          return true;
        }
        if (index === '0' && mana < 15) return false;
        if (index === '0') mana -= 15;
        successful.push(index);
        return true;
      }
    }
  });
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.useSkillText('await 1;await spam 0 until SM<15;await 3');
  try {
    for (let step = 0; step < 12; step++) {
      await h.chrome.tick();
      clock += 150;
    }
    assert.deepStrictEqual(successful, ['1', '0', '0', '0', '0', '0', '0', '3']);
    const attempts = h.calls.filter((call) => call.call === 'forceUseSkill' && call.args[0] === '0');
    assert.ok(
      attempts.every((call) => call.args[1] === true),
      'spam asks the bridge whether it really attempted a usable cast'
    );
  } finally {
    h.chrome.stop();
  }
});

test('awaited spam stays on refused casts until its maximum duration expires', async () => {
  let clock = 0;
  const h = harness({ now: () => clock, answers: { mana: 10, useSkill: (index) => index !== '0' } });
  await h.chrome.action('autoAttack', { checked: true });
  h.chrome.useSkillText('await spam 0 until SM<15 max 300ms;1');
  try {
    await h.chrome.tick();
    clock = 150;
    await h.chrome.tick();
    assert.ok(
      casts(h).every((cast) => cast[1] === '0'),
      'refused attempts do not satisfy the spam step'
    );
    const first = h.calls.find((call) => call.call === 'useSkill');
    assert.deepStrictEqual(first.args, ['0', true, true]);
    clock = 300;
    await h.chrome.tick();
    await h.chrome.tick();
    assert.strictEqual(casts(h).pop()[1], '1', 'timeout still releases the step');
  } finally {
    h.chrome.stop();
  }
});

test('plain conditional spam still skips when its condition is already satisfied', async () => {
  const h = await rotationHarness('spam 0 until SM<15;1', { mana: 10 });
  try {
    await h.chrome.tick();
    assert.deepStrictEqual(casts(h), []);
    await h.chrome.tick();
    assert.deepStrictEqual(
      casts(h).map((cast) => cast[1]),
      ['1']
    );
  } finally {
    h.chrome.stop();
  }
});
