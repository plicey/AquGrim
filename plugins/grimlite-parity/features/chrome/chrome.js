// The game window's chrome strip (ticket #45): the controls the reference draws above the Flash
// surface, in its own order and with its own words.
//
// Reference: Grimlite-Li 816d9cd, Grimoire/UI/Root.cs. The reference splits its client window into
// a 27 px strip (splitContainer1, Size 962x27) and the Flash panel below it, and puts six controls
// in the strip. Their own coordinates are the order a user reads:
//
//   chkStartBot   "Start Bot"      x=573
//   chkAutoAttack "Auto Attack"    x=644
//   cbPads                         x=729  (Items: Center, Spawn, Left, Right, Top, Bottom, Up, Down)
//   cbCells                        x=814  (filled from World.Cells, no text of its own)
//   btnGetCell    "x"              x=899  (refresh: refill the cells and re-issue the move)
//   btnBank       "Bank"           x=918  (Player.Bank.Show())
//
// The layout is the platform's: it sizes the window, draws the box and gives the surface the
// remainder (res/windows/game-chrome.js, res/swf_wrapper.html). This module is the game-specific
// half - the controls, their labels and what each one does - handed over through the Host.
//
// Every game call is a loader name the surface (#48) answers, asked for by that name: the same
// rule the rest of this plugin follows, so a name this build cannot answer refuses with its reason
// rather than with a bare "no member". The two casts (UseSkill, ForceUseSkill) went from refused
// to answered in ticket #49, which the strip needs no change for: it asks for the name either way.

const engine = require('../../bot/engine.js');
const basicAttackPolicy = require('../../bot/auto-attack.js');
const skillPresets = require('./skill-presets.js');

/** splitContainer1's own height in Root.cs, which is the strip's height here. */
const HEIGHT = 27;

// cbPads.Items, in the reference's own order (Root.cs:698-706).
const PADS = ['Center', 'Spawn', 'Left', 'Right', 'Top', 'Bottom', 'Up', 'Down'];

// chkAutoAttack's own fallback rotation, when the class carries no skill preset (Root.cs:1601).
const DEFAULT_SKILLS = skillPresets.DEFAULT_SKILLS.map(function (skill) { return skill.index; });

// The three class combos chkAutoAttack runs before its rotation (SpecialClassCombo, Root.cs:1643).
// Each row is the reference's own class match and its own condition over the auras and the mana.
const CLASS_COMBOS = [
    {
        match: 'chrono shadow',
        // SpecialClassCombo's own three tests are not the same test: the first is a Contains
        // against the lower-cased class (Root.cs:1644), the other two are Equals (Root.cs:1653,
        // 1663). A class whose name merely starts with "Arcana Invoker" is not that class there.
        equals: false,
        when: function (auras, mana) { return auras('Rounds Empty') === 1 || mana < 15; },
        skills: ['4', '1']
    },
    {
        match: 'arcana invoker',
        equals: true,
        when: function (auras) {
            return auras('XX - Judgement') === 1 || auras('End of the world') >= 15 ||
                (auras('XXI - The World') === 0 && auras('0 - The Fool') === 0);
        },
        skills: ['1']
    },
    {
        match: 'archmage',
        equals: true,
        when: function (auras) {
            return (auras('Arcane Flux') === 1 && auras('Corporeal Ascension') === 0) ||
                auras('Arcane Sigil') === 0;
        },
        skills: ['4']
    }
];

// The auras the class combos above compare, so one pass of the loop reads each of them once.
const COMBO_AURAS = ['Rounds Empty', 'XX - Judgement', 'End of the world', 'XXI - The World',
    '0 - The Fool', 'Arcane Flux', 'Corporeal Ascension', 'Arcane Sigil'];

// chkAutoAttack's own interval (Task.Delay(150) at the top of its loop), shared with the bot's
// DisableAutoBasicAttack guard (bot/auto-attack.js).
const TICK_MS = basicAttackPolicy.KEEP_CLEAR_MS;

const ERRORS = {
    unknownControl: function (id) { return 'this strip has no control "' + id + '"'; },
    noEngine: 'no bot engine is wired in this build (#37), so the strip has nothing to start',
    noSession: 'this window has no game session to read the world through',
    mapLoading: 'the map is still loading, so the cell list cannot be read yet'
};

function message(error) {
    return (error && error.message) || String(error);
}

/**
 * @param {object} deps
 * @param {object} deps.runtime the engine registry (#37), keyed by game window
 * @param {Function} deps.windowKey the game window the strip is acting for
 * @param {Function} deps.bot the document the Bot Manager is editing, which Start Bot runs
 * @param {Function|object} deps.session the game session this window reads through (bot/session.js),
 *        or a getter for it: the strip asks each time, because a window's session is made with the
 *        bot registry's entry rather than at activation
 * @param {object|Function} [deps.messages] locale strings, or a getter read at draw time (the
 *        platform merges a plugin's catalog after activate(), so the getter is what a translated
 *        build needs)
 * @param {object} [deps.timers] setInterval/clearInterval, injected so tests need no wall clock
 */
function createChrome(deps) {
    deps = deps || {};
    // The labels are read when they are drawn, never captured: this plugin registers its catalog
    // during activate() and the platform merges it afterwards (main.js), so a strip built at
    // activation would hold the fallbacks forever in every language.
    function messages() {
        const told = typeof deps.messages === 'function' ? deps.messages() : deps.messages;
        return told || {};
    }
    const log = typeof deps.log === 'function' ? deps.log : function () {};
    const timers = deps.timers || {
        setInterval: function (fn, ms) { return setInterval(fn, ms); },
        clearInterval: function (id) { clearInterval(id); }
    };

    let activeBasicAttack;
    function basicAttackEnabled() {
        return activeBasicAttack === undefined ? !deps.store || deps.store.read().automaticBasicAttack !== false : activeBasicAttack;
    }

    let autoAttack = false;
    let autoAttackError = null;
    // Reasons are kept per parsed row, so one condition's success cannot clear another's
    // refusal. A row's entry is dropped when that row succeeds, or when the rotation changes.
    const rowErrors = new Map();
    // A priority cast's own refusal lives beside the condition reasons: a normal cast's success
    // clears autoAttackError, but this must stay until that gated cast succeeds.
    const priorityErrors = new Map();
    let autoStep = 0;
    let rotation = skillPresets.defaultSkills();
    let customRotation = false;
    let timer = null;
    let ticking = false;
    let generation = 0;
    const cancelled = {};
    let pendingWait = null;
    let specialCombo = null;
    let specialPauseUntil = 0;
    let cooldownStep = 0;
    let cooldownTurn = true;
    const now = deps.now || Date.now;
    // The list cbCells is filled from, kept between reads so the page can still offer it while the
    // character is between cells; the reference keeps its own in the combo box itself.
    let cells = [];
    let savedSets = null;
    let setsAccount = '';
    let setsAccountChanged = false;

    function session() {
        try {
            return (typeof deps.session === 'function' ? deps.session() : deps.session) || null;
        } catch (error) {
            return null;
        }
    }

    function windowKey() {
        try {
            return (typeof deps.windowKey === 'function' ? deps.windowKey() : deps.windowKey) || 'game';
        } catch (error) {
            return 'game';
        }
    }

    /** One read of the game through the session, with a refusal handed back rather than thrown. */
    function read(name, args) {
        const game = session();
        if (!game || typeof game[name] !== 'function') {
            return Promise.resolve({ value: null, error: ERRORS.noSession });
        }
        let called;
        try {
            called = Array.isArray(args) ? game[name].apply(game, args) : game[name]();
        } catch (error) {
            return Promise.resolve({ value: null, error: message(error) });
        }
        return Promise.resolve(called).then(function (value) {
            return { value: value, error: null };
        }, function (error) {
            return { value: null, error: message(error) };
        });
    }

    /** Whether a character is signed in, in the engine's own words when it is not. */
    function signedIn() {
        return read('signedIn').then(function (answer) {
            if (answer.error) return { ok: null, error: answer.error };
            return { ok: answer.value === true, error: engine.ERRORS.notSignedIn };
        });
    }

    /** The loader's SkillAvailable answer: a finite number at or below zero means ready. */
    function isReady(answer) {
        return !answer.error && answer.value !== null && answer.value !== undefined &&
            isFinite(Number(answer.value)) && Number(answer.value) <= 0;
    }

    /** The first row still holding a condition or priority-cast reason, for the strip. */
    function firstRowError() {
        for (const message of rowErrors.values()) return message;
        for (const message of priorityErrors.values()) return message;
        return null;
    }

    /**
     * A closed If takes its body rows' reasons with it. The gate row's own unreadable reason is
     * set by safeAllows and stays; only the body's stale entries and the gate's priority refusal
     * go. Called whenever the gate is not true, from both the priority and normal walk paths.
     */
    function closeBlock(index) {
        const row = rotation[index];
        if (!row || row.type !== 'if') return;
        priorityErrors.delete(row);
        const end = row.skip === undefined ? index + 1 : Math.min(row.skip, rotation.length);
        for (let i = index + 1; i < end; i++) rowErrors.delete(rotation[i]);
    }

    /**
     * The strip's aggregate reason, in the page's own order: row/cast reasons, then the
     * signed-in refusal, then the cell and pad reads. `state()` and `status()` share this rule.
     */
    function reasonFrom(alive, cell, pad) {
        const reason = firstRowError() || autoAttackError || null;
        if (reason) return reason;
        if (alive && alive.ok !== true) return alive.error || null;
        if (cell && cell.error) return cell.error;
        if (pad && pad.error) return pad.error;
        return null;
    }

    /** Forget every condition/priority reason and the last cast error. */
    function clearReasons() {
        autoAttackError = null;
        rowErrors.clear();
        priorityErrors.clear();
    }

    function controls() {
        const words = messages();
        return [
            { id: 'startBot', kind: 'check', label: words.startBot || 'Start Bot' },
            { id: 'autoAttack', kind: 'check', label: words.autoAttack || 'Auto Attack' },
            { id: 'autoSkillSet', kind: 'button', label: words.autoSkillSet || 'Skill Set', contextEditor: true },
            { id: 'pad', kind: 'select', label: words.pad || '' },
            { id: 'cell', kind: 'select', label: words.cell || '' },
            { id: 'refreshCell', kind: 'button', label: words.refreshCell || 'x' },
            { id: 'bank', kind: 'button', label: words.bank || 'Bank' },
            { id: 'equipmentSet', kind: 'select', label: 'Saved equipment set', refreshOnFocus: true,
                width: 130, placeholder: 'No saved sets — Client → Sets: save loadout' },
            { id: 'equipSavedSet', kind: 'button', label: 'Equip', valueFrom: 'equipmentSet', pendingLabel: 'Equipping…' }
        ];
    }

    /** Whether this window's bot is running, which is what the Start Bot tick shows. */
    function botState() {
        const runtime = deps.runtime;
        if (!runtime || typeof runtime.state !== 'function') return false;
        return !!runtime.state(windowKey()).running;
    }

    function cellText(value) {
        return value === null || value === undefined ? '' : String(value);
    }

    /**
     * Everything the strip draws. Both boxes are empty when the game cannot be read: that is how
     * the reference shows nobody is in the world, and the reason travels beside them rather than
     * being swallowed.
     */
    async function refreshSets() {
        const previous = setsAccount;
        savedSets = deps.equipmentSets ? (await deps.equipmentSets.handle('listSets')).sets || [] : [];
        setsAccount = savedSets.length ? savedSets[0].path.split(':')[0] : '';
        setsAccountChanged = setsAccountChanged || previous !== setsAccount;
    }

    async function state() {
        const alive = await signedIn();
        const valuesReason = firstRowError() || autoAttackError || null;
        const reason = reasonFrom(alive);
        const values = {
            startBot: botState(),
            autoAttack: autoAttack,
            autoAttackError: valuesReason,
            cell: '',
            pad: ''
        };
        await refreshSets();
        if (setsAccountChanged) values.equipmentSet = '';
        setsAccountChanged = false;
        const options = { cell: cells.slice(), pad: PADS,
            equipmentSet: savedSets.map(function (set) { return { label: set.name, value: set.path }; }) };
        if (alive.ok !== true) {
            return { values: values, options: options, error: reason };
        }
        // The cell box fills the way cbCells_Click fills it: from the game's own cell list, on
        // this redraw and on the refresh button (Root.cs:392, Root.cs:1715). A list the game will
        // not answer leaves the last one in the box and is reported by the control the user
        // pressed (the refresh below), not by every redraw - which is what its own silent early
        // return while nobody is logged in amounts to.
        const here = await Promise.all([read('cell'), read('pad'), readCells()]);
        values.cell = cellText(here[0].value);
        values.pad = cellText(here[1].value);
        options.cell = cells.slice();
        return {
            values: values,
            options: options,
            error: reasonFrom(alive, here[0], here[1])
        };
    }

    /**
     * Start Bot and Auto Attack are the reference's two checkboxes: ticking Start Bot starts this
     * window's bot on the document the Bot Manager holds, and unticking it stops it. The three
     * refusals are the engine's own (#37) - this hands the press over and reports what it said.
     */
    async function startBot(checked) {
        const runtime = deps.runtime;
        if (!runtime) return { ok: false, error: ERRORS.noEngine };
        if (checked !== true) {
            return Promise.resolve(runtime.stop(windowKey())).then(function () {
                if (typeof deps.onEngineChange === 'function') deps.onEngineChange();
                return { ok: true, error: null };
            }, function (error) {
                return { ok: false, error: message(error) };
            });
        }
        const started = deps.editor
            ? runtime.start(windowKey(), deps.bot(), deps.editor())
            : runtime.start(windowKey(), deps.bot());
        return Promise.resolve(started).then(function (answer) {
            if (typeof deps.onEngineChange === 'function') deps.onEngineChange();
            return { ok: !!(answer && answer.ok), error: (answer && answer.error) || null };
        }, function (error) {
            return { ok: false, error: message(error) };
        });
    }

    // ------------------------------------------------------------------- Auto Attack

    /** The session read behind Player.GetAuras(true/false, name): this character's stacks or a target's. */
    function auraRead(name, target) {
        return target ? read('targetAura', [name]) : read('selfAura', [name]);
    }

    /** Player.GetAuras(true, name) for the class combos; an unreadable aura counts as none. */
    async function aura(name) {
        const answer = await auraRead(name, false);
        const value = Number(answer.value);
        return !answer.error && isFinite(value) ? value : 0;
    }

    /** SpecialClassCombo: this class's own skills when its own condition holds, else none. */
    async function classCombo() {
        const answer = await read('className');
        const name = String(answer.value || '').toLowerCase();
        const found = CLASS_COMBOS.filter(function (combo) {
            return combo.equals ? name === combo.match : name.indexOf(combo.match) !== -1;
        })[0];
        if (!found) return null;
        const read_ = {};
        const auras = COMBO_AURAS.map(function (one) { return aura(one); });
        const values = await Promise.all(auras);
        COMBO_AURAS.forEach(function (one, i) { read_[one] = values[i]; });
        const manaAnswer = await read('mana');
        const mana = Number(manaAnswer.value);
        return found.when(function (one) { return read_[one] || 0; }, isFinite(mana) ? mana : 0)
            ? found.skills
            : null;
    }

    /** Report refused casts; optional cooldown skills always use the plain cast. */
    async function cast(index, version, plain, confirm) {
        // Skill.useSkill: a Chrono Shadow casts forced, everyone else plain (Skill.cs:106-115).
        // The engine's CmdUseSkill makes the same choice for the same reason (#38), so a rotation
        // and a bot command cast through one name rather than two.
        const name = await read('className');
        ensureCurrent(version);
        const forced = !plain && String(name.value || '').toLowerCase().indexOf('chrono shadow') !== -1;
        const used = forced
            ? await read('forceUseSkill', confirm ? [index, true] : [index])
            : await read('useSkill', confirm ? [index, basicAttackEnabled(), true] :
                (basicAttackEnabled() ? [index] : [index, false]));
        ensureCurrent(version);
        if (used.error) {
            autoAttackError = 'skill ' + index + ': ' + used.error;
            log(autoAttackError);
        } else {
            autoAttackError = null;
        }
        return !used.error && (!confirm || used.value === true);
    }

    /** One If predicate. Null means unreadable: a conditional block must pause, not cast on a guess. */
    async function oneAllows(condition, row, version) {
        // An aura block reads the tapped cache (bot/auras.js): absent or no target is 0 stacks.
        if (condition.aura) {
            const answer = await auraRead(condition.aura, condition.target === true);
            ensureCurrent(version);
            const stacks = Number(answer.value);
            if (answer.error || answer.value === null || answer.value === undefined || !isFinite(stacks)) {
                const message = (condition.target ? 'target aura "' : 'aura "') + condition.aura + '": ' +
                    (answer.error || 'the game reports no stacks for that aura');
                rowErrors.set(row, message);
                log(message);
                return null;
            }
            const result = skillPresets.compare(condition.op, stacks, condition.value, true);
            return result === null ? null : result;
        }
        const currentName = condition.isMp ? 'mana' : 'health';
        const maxName = condition.isMp ? 'manaMax' : 'healthMax';
        const answers = await Promise.all([read(currentName), read(maxName)]);
        ensureCurrent(version);
        const now = Number(answers[0].value);
        const max = Number(answers[1].value);
        if (answers[0].error || answers[1].error ||
            answers.some(function (answer) { return answer.value === null || answer.value === undefined; }) ||
            !isFinite(now) || !isFinite(max) || max <= 0) {
            const message = (row.type === 'if' ? 'condition' : 'skill ' + row.index) + ': ' +
                (answers[0].error || answers[1].error || 'the game reports no health or mana percentage');
            rowErrors.set(row, message);
            log(message);
            return null;
        }
        const percent = now / max * 100;
        const result = skillPresets.compare(condition.op, percent, condition.value, row.type !== undefined);
        return result === null ? null : result;
    }

    /**
     * A single If predicate, or every predicate of an `&&` group. One false closes the gate without
     * more reads; a refused read is reported and pauses the block, even ahead of a later false.
     */
    async function safeAllows(skill, version) {
        const conditions = skill.all || [skill];
        let unknown = false;
        for (let i = 0; i < conditions.length; i++) {
            const answer = await oneAllows(conditions[i], skill, version);
            if (answer === null) unknown = true;
            else if (answer === false && !unknown) {
                rowErrors.delete(skill);
                return false;
            }
        }
        if (unknown) return null;
        rowErrors.delete(skill);
        return true;
    }

    /** The unsaved draft loaded for this character's class, read when Auto Attack starts. */
    async function rotationForClass() {
        if (!deps.presets || typeof deps.presets.draftFor !== 'function') return [];
        const answer = await read('className');
        if (answer.error) return [];
        const draft = deps.presets.draftFor(answer.value);
        activeBasicAttack = draft ? draft.automaticBasicAttack !== false : !deps.store || deps.store.read().automaticBasicAttack !== false;
        return draft && Array.isArray(draft.skills) ? draft.skills : [];
    }

    /**
     * One pass of chkAutoAttack's own loop: attack when nothing is targeted, run the class combo,
     * then one step of the rotation. Driven by the interval below, and directly by the tests.
     */
    function ensureCurrent(version) {
        if (!autoAttack || generation !== version) throw cancelled;
    }

    async function tick() {
        if (ticking) return;
        ticking = true;
        try { await attackTick(generation); }
        catch (error) { if (error !== cancelled) throw error; }
        finally { ticking = false; }
    }

    /**
     * A one-skill If is a priority check: the gated skill fires on its own as soon as its
     * condition holds and it is ready, ahead of the rotation and of any spam, wait or delay
     * hold. The parser marks such a block (`priority`), and the normal walk skips it so it is
     * never cast twice. Multi-skill blocks keep their in-order semantics; slot 0 is never a
     * priority rule because it would run every tick.
     */
    function isPriorityBlock(index) {
        const row = rotation[index];
        return !!row && row.type === 'if' && row.priority === true;
    }

    async function priorityConditional(version, checked) {
        for (let i = 0; i < rotation.length; i++) {
            if (!isPriorityBlock(i) || i + 1 === autoStep) continue;
            const row = rotation[i];
            const body = rotation[i + 1];
            if (!body) continue;
            const gate = await checked(safeAllows(row, version));
            if (gate !== true) {
                closeBlock(i);
                continue;
            }
            if (body.safe === true) {
                const allowed = await checked(safeAllows(body, version));
                if (allowed !== true) {
                    if (allowed === false) priorityErrors.delete(row);
                    continue;
                }
            }
            const ready = await checked(read('skillAvailable', [body.index]));
            if (!isReady(ready)) continue;
            // Confirm this cast: a refused gated skill must not stop the rest of the rotation.
            const before = autoAttackError;
            if (await checked(cast(body.index, version, false, true))) {
                priorityErrors.delete(row);
                return true;
            }
            // The priority refusal lives on its row. It is not mirrored into the normal cast slot,
            // whose lifetime is the rotation rather than this gate; a gate that closes must be
            // able to take the reason with it.
            const fresh = autoAttackError !== before ? autoAttackError : null;
            const message = fresh || ('skill ' + body.index + ': the game did not use it');
            priorityErrors.set(row, message);
            autoAttackError = null;
            if (!fresh) log(message);
        }
        return false;
    }

    async function attackTick(version) {
        async function checked(promise) {
            const value = await promise;
            ensureCurrent(version);
            return value;
        }
        if (!autoAttack) return;
        const alive = await checked(signedIn());
        if (alive.ok !== true) {
            // The reference's loop condition: not signed in ends it, and the box goes back off.
            autoAttack = false;
            clearReasons();
            stopTimer();
            return;
        }
        const target = await checked(read('hasTarget'));
        if (target.value !== true) {
            const attack = await checked(read('attackMonster', basicAttackEnabled() ? ['*'] : ['*', false]));
            if (attack.error) {
                autoAttackError = attack.error;
                log(autoAttackError);
            }
            const again = await checked(read('hasTarget'));
            if (again.value !== true) return;
        }
        const stopped = await checked(basicAttackPolicy.keepOff(read, !basicAttackEnabled()));
        if (stopped && stopped.error) {
            autoAttackError = stopped.error;
            return;
        }
        // A single-skill conditional wins over the rotation and any hold.
        if (await priorityConditional(version, checked)) return;
        const cooldowns = rotation.filter(function (row) { return row.type === 'cooldown'; });
        // One optional cast per gap, rotating priority; the main cursor never moves here.
        // A pending main cast gets first refusal when its cooldown finally expires.
        if (pendingWait) {
            if (pendingWait.until !== undefined && now() >= pendingWait.until) cooldownTurn = false;
            else if (pendingWait.ready) {
                const ready = await checked(read('skillAvailable', [pendingWait.ready]));
                if (isReady(ready)) cooldownTurn = false;
            }
        }
        if (cooldownTurn && (!rotation[autoStep] || rotation[autoStep].type !== 'spam')) {
            for (let i = 0; i < cooldowns.length; i++) {
                const slot = (cooldownStep + i) % cooldowns.length;
                const skill = cooldowns[slot];
                const ready = await checked(read('skillAvailable', [skill.index]));
                if (isReady(ready)) {
                    await checked(cast(skill.index, version, true));
                    cooldownStep = (slot + 1) % cooldowns.length;
                    cooldownTurn = false;
                    return;
                }
            }
        }
        cooldownTurn = true;
        // Explicit rotations own every cast; class fallbacks apply only to Default.
        if (specialCombo === null) specialCombo = customRotation ? [] : ((await checked(classCombo())) || []).slice();
        if (specialCombo.length) {
            const index = specialCombo[0];
            const ready = await checked(read('skillAvailable', [index]));
            if (!isReady(ready)) {
                pendingWait = { ready: index };
                return;
            }
            pendingWait = null;
            await checked(cast(index, version));
            specialCombo.shift();
            if (!specialCombo.length) specialPauseUntil = now() + 200;
            return;
        }
        if (now() < specialPauseUntil) return;
        specialPauseUntil = 0;
        // Walk control rows once at most, so an all-false combo cannot spin forever.
        for (let visited = 0; visited < rotation.length; visited++) {
            const skill = rotation[autoStep];
            if (!skill) return;
            if (skill.type === 'if') {
                if (isPriorityBlock(autoStep)) {
                    // priorityConditional owns this row; the walk must not cast it again.
                    autoStep = skill.skip;
                    if (autoStep >= rotation.length) { autoStep = 0; return; }
                    continue;
                }
                const gate = await checked(safeAllows(skill, version));
                if (gate !== true) closeBlock(autoStep);
                autoStep = gate === true ? autoStep + 1 : skill.skip;
                if (autoStep >= rotation.length) { autoStep = 0; return; }
                continue;
            }
            if (skill.type === 'cooldown') {
                autoStep = (autoStep + 1) % rotation.length;
                continue;
            }
            if (skill.type === 'spam') {
                if (!pendingWait) pendingWait = { until: now() + skill.ms };
                if (now() < pendingWait.until) {
                    const finished = skill.until ? await checked(safeAllows(skill, version)) : false;
                    if (finished === null) return;
                    if ((skill.wait === true && !pendingWait.casted) || !finished) {
                        const ready = await checked(read('skillAvailable', [skill.index]));
                        if (isReady(ready)) {
                            if (await checked(cast(skill.index, version, false, skill.wait === true))) pendingWait.casted = true;
                        }
                        return;
                    }
                }
            } else if (skill.type === 'delay') {
                if (!pendingWait) pendingWait = { until: now() + skill.ms };
                if (now() < pendingWait.until) return;
            } else if (skill.type === 'ready' || skill.wait === true) {
                const ready = await checked(read('skillAvailable', [skill.index]));
                if (!isReady(ready)) {
                    pendingWait = { ready: skill.index };
                    return;
                }
            }
            pendingWait = null;
            const allowed = skill.safe !== true || await checked(safeAllows(skill, version));
            autoStep = (autoStep + 1) % rotation.length;
            specialCombo = null;
            if (skill.type || !allowed) return;
            await checked(cast(skill.index, version));
            return;
        }
    }

    function startTimer() {
        if (timer) return;
        timer = timers.setInterval(function () {
            Promise.resolve(tick()).catch(function (error) {
                log('auto attack stopped: ' + message(error));
            });
        }, TICK_MS);
    }

    function stopTimer() {
        if (!timer) return;
        timers.clearInterval(timer);
        timer = null;
    }

    async function autoAttackToggle(checked) {
        const requested = ++generation;
        if (checked !== true) {
            autoAttack = false;
            clearReasons();
            stopTimer();
            return { ok: true, error: null };
        }
        // chkAutoAttack_CheckedChanged's own two refusals: the bot is running, or nobody is signed
        // in. Both come from the engine's vocabulary so the strip and the editor say one thing.
        if (botState()) return { ok: false, error: engine.ERRORS.alreadyRunning };
        const alive = await signedIn();
        if (alive.ok !== true) return { ok: false, error: alive.error || engine.ERRORS.notSignedIn };
        if (requested !== generation) return { ok: false, error: 'Auto Attack selection changed.' };
        const preset = await rotationForClass();
        if (requested !== generation) return { ok: false, error: 'Auto Attack selection changed.' };
        customRotation = preset.length > 0;
        rotation = preset.length ? preset : skillPresets.defaultSkills();
        autoAttack = true;
        clearReasons();
        generation++;
        autoStep = 0;
        specialCombo = null;
        specialPauseUntil = 0;
        pendingWait = null;
        cooldownStep = 0;
        cooldownTurn = true;
        startTimer();
        return { ok: true, error: null };
    }

    /** A preset was selected in the editor: use it now, before Auto Attack is re-enabled. */
    function useSkillText(text, automaticBasicAttack) {
        if (automaticBasicAttack !== undefined) activeBasicAttack = automaticBasicAttack !== false;
        const skills = skillPresets.parsePreset(text);
        customRotation = skills.length > 0;
        rotation = skills.length ? skills : skillPresets.defaultSkills();
        clearReasons();
        generation++;
        autoStep = 0;
        specialCombo = null;
        specialPauseUntil = 0;
        pendingWait = null;
        cooldownStep = 0;
        cooldownTurn = true;
        return rotation.map(function (skill) { return Object.assign({}, skill); });
    }

    /** The hotkey action: tick or untick the same box the strip draws. */
    async function toggleAutoAttack() {
        return action('autoAttack', { checked: !autoAttack });
    }

    // -------------------------------------------------------- the cell and pad pickers

    /** Fill the cell box the way its own Click handler does, from the loader's GetCells. */
    function readCells() {
        return read('cells').then(function (answer) {
            if (answer.error) return answer;
            const list = Array.isArray(answer.value) ? answer.value : [];
            cells = list.map(function (one) { return String(one); })
                .filter(function (one) { return !!one; });
            return { value: cells, error: null };
        });
    }

    /**
     * btnGetCell_Click: refill the cell list, set both boxes to where the character stands, and
     * re-issue the move - which is how the reference nudges a character that came out of a cell.
     */
    async function refreshCell() {
        const alive = await signedIn();
        if (alive.ok !== true) return { ok: false, error: alive.error || engine.ERRORS.notSignedIn };
        const ready = await read('ready');
        if (ready.value === false) return { ok: false, error: ERRORS.mapLoading };
        const filled = await readCells();
        if (filled.error) return { ok: false, error: filled.error };
        const here = await Promise.all([read('cell'), read('pad')]);
        const cell = cellText(here[0].value);
        if (!cell) return { ok: false, error: here[0].error || 'the game reports no cell to stand in' };
        const moved = await read('jump', [cell, cellText(here[1].value) || 'Spawn']);
        return { ok: !moved.error, error: moved.error };
    }

    /**
     * cbCells_SelectedIndexChanged and cbPads_SelectedIndexChanged: move to the picked cell with
     * the picked pad, or to the picked pad in the cell the character is already standing in.
     */
    async function moveTo(pick) {
        const alive = await signedIn();
        if (alive.ok !== true) return { ok: false, error: alive.error || engine.ERRORS.notSignedIn };
        const here = await Promise.all([read('cell'), read('pad')]);
        const cell = pick.cell ? String(pick.cell) : cellText(here[0].value);
        const pad = pick.pad ? String(pick.pad) : (cellText(here[1].value) || 'Spawn');
        if (!cell) return { ok: false, error: here[0].error || 'the game reports no cell to move to' };
        const moved = await read('jump', [cell, pad]);
        return { ok: !moved.error, error: moved.error };
    }

    /** One control pressed. Answers {ok, error, view}; the page redraws from the view. */
    async function action(id, args) {
        const picked = args || {};
        let answer;
        try {
            if (id === 'startBot') answer = await startBot(picked.checked);
            else if (id === 'autoAttack') answer = await autoAttackToggle(picked.checked);
            else if (id === 'autoSkillSet') {
                if (picked.contextEditor) {
                    if (!deps.presets) throw new Error('Skill presets are unavailable.');
                    const detected = await read('className');
                    const name = String(detected.value || '').trim();
                    if (!name) throw new Error('Sign in to edit skill presets.');
                    if (picked.className && picked.className !== name) throw new Error('Class changed. Reopen Skill Set.');
                    deps.presets.reload();
                    if (picked.save) {
                        deps.presets.savePreset(name, picked.name, picked.text, picked.booleanOption);
                        deps.presets.setDraft(name, picked.text, picked.name, picked.booleanOption);
                    } else if (picked.draft) {
                        deps.presets.setDraft(name, picked.text, picked.name, picked.booleanOption);
                    } else if (picked.name !== undefined) {
                        if (picked.name === '__custom__') {
                            const current = deps.presets.draftFor(name);
                            deps.presets.setDraft(name, current ? current.text : '1;2;3;4', null);
                        } else if (picked.name) {
                            const loaded = deps.presets.loadPreset(name, picked.name);
                            if (!loaded) throw new Error('That preset no longer exists.');
                            useSkillText(loaded.text, loaded.automaticBasicAttack);
                        } else {
                            deps.presets.clearDraft(name);
                            useSkillText('', !deps.store || deps.store.read().automaticBasicAttack !== false);
                        }
                    }
                    const draft = deps.presets.draftFor(name);
                    answer = { ok: true, editor: {
                        title: name, className: name, selected: draft ? draft.name || '__custom__' : '',
                        text: draft ? draft.text : '1;2;3;4',
                        booleanOption: { label: 'Use basic attack automatically', checked: draft ? draft.automaticBasicAttack !== false : !deps.store || deps.store.read().automaticBasicAttack !== false },
                        items: [{ name: '', label: 'Default' }, { name: '__custom__', label: 'Custom (unsaved)' }].concat(deps.presets.presetList(name)
                            .map(function (one) { return { name: one.name, label: one.name }; }))
                    } };
                } else answer = typeof deps.openAutoSkillSet === 'function'
                    ? deps.openAutoSkillSet()
                    : { ok: false, error: 'the Auto Attack skill set window is not available' };
            }
            else if (id === 'equipmentSet') {
                if (picked.refresh) await refreshSets();
                answer = { ok: true, error: null };
            }
            else if (id === 'equipSavedSet') {
                answer = deps.equipmentSets
                    ? await deps.equipmentSets.handle('equipSavedSet', null, [picked.value])
                    : { error: 'Saved equipment sets are unavailable.' };
                answer.ok = !answer.error;
                if (answer.ok) answer.message = answer.requested > 0
                    ? 'Set equip requests sent: ' + answer.requested + ' changed, ' + (answer.skipped || 0) + ' already equipped.'
                    : 'Set already equipped.';
            }
            else if (id === 'cell') answer = await moveTo({ cell: picked.value });
            else if (id === 'pad') answer = await moveTo({ pad: picked.value });
            else if (id === 'refreshCell') answer = await refreshCell();
            else if (id === 'bank') {
                const shown = await read('showBank');
                answer = { ok: !shown.error, error: shown.error };
            } else return { ok: false, error: ERRORS.unknownControl(id), view: await state() };
        } catch (error) {
            answer = { ok: false, error: message(error) };
        }
        return Object.assign({}, answer, { view: await state() });
    }

    return {
        controls: controls,
        state: state,
        /**
         * The light strip status read: the same aggregate reason `state()` reports, without the
         * equipment-sets refresh. The condition/cast reasons come first, then the signed-out and
         * cell/pad refusals the page shows beside the controls.
         */
        status: async function () {
            const alive = await signedIn();
            if (alive.ok !== true) return reasonFrom(alive);
            const here = await Promise.all([read('cell'), read('pad')]);
            return reasonFrom(alive, here[0], here[1]);
        },
        action: action,
        /** One pass of the Auto Attack loop, the seam the tests drive. */
        tick: tick,
        /** Give the loop back: a plugin that stops must not leave a timer ticking. */
        stop: function () { generation++; autoAttack = false; clearReasons(); stopTimer(); },
        autoAttack: function () { return autoAttack; },
        toggleAutoAttack: toggleAutoAttack,
        useSkillText: useSkillText,
        /** One Auto Attack rotation, for the tests and for a window that wants to show it. */
        rotation: function () { return rotation.map(function (skill) { return Object.assign({}, skill); }); },
        /** @internal test seam */
        _cells: function () { return cells.slice(); }
    };
}

/**
 * The strip as the plugin uses it: the engine registry (#37), the document the Bot Manager holds
 * (#36), and this window's own session - the same one its bot runs against, so the strip and the
 * bot never disagree about which game they are looking at.
 *
 * @param {object} host the plugin Host
 * @param {object} deps {runtime, windowKey, bot, messages, session, log}
 */
function createFromHost(host, deps) {
    deps = deps || {};
    const runtime = deps.runtime;
    const windowKey = deps.windowKey || function () { return 'game'; };
    return createChrome({
        runtime: runtime,
        store: host.getStore(skillPresets.STORE_NAMESPACE),
        equipmentSets: deps.equipmentSets,
        windowKey: windowKey,
        bot: deps.bot || function () { return {}; },
        session: deps.session || function () {
            // The window's own bot entry owns the session (bot/runtime.js), and asking for a
            // window a bot has not run in yet makes that entry: the strip and a later bot then
            // read the same game through one session rather than two. A second session here would
            // subscribe to the packet tap a second time and hold an aura cache of its own, which
            // is the drift the whole per-window registry exists to prevent.
            if (!runtime || typeof runtime.forWindow !== 'function') return null;
            const entry = runtime.forWindow(windowKey());
            return entry && entry.engine ? entry.engine.session : null;
        },
        messages: deps.messages || {},
        log: deps.log || function (line) { host.log('chrome: ' + line); },
        presets: deps.presets,
        openAutoSkillSet: deps.openAutoSkillSet,
        sleep: deps.sleep,
        timers: deps.timers
    });
}

module.exports = {
    createChrome: createChrome,
    createFromHost: createFromHost,
    HEIGHT: HEIGHT,
    PADS: PADS,
    DEFAULT_SKILLS: DEFAULT_SKILLS,
    COMBO_AURAS: COMBO_AURAS,
    TICK_MS: TICK_MS,
    ERRORS: ERRORS,
    skillPresets: skillPresets
};
