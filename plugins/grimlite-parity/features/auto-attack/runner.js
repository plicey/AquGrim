// The Auto Attack rotation loop: one pass of chkAutoAttack's tick, its class combos, and the
// cast policy, behind a small interface.
//
// The strip owns the controls and asks this module to start, stop and tool the rotation; the
// grammar module owns what a step means. Everything the loop reads or casts is injected, so a
// test can drive a rotation without a window, a store or a session.
//
// It is UMD because it has two hosts: the strip's main-process fallback (required here) and the
// game page's own loop (injected beside the movie by features/auto-attack/page-bundle.js, where
// grammar.js has already set self.autoAttackGrammar). Both run this one engine.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = factory(require('./grammar.js'), require('../../bot/auto-attack.js'),
            require('../../bot/rotation-readiness.js'));
    } else {
        root.autoAttackRunner = factory(root.autoAttackGrammar, root.autoAttackPolicy,
            root.rotationReadiness);
    }
})(typeof self !== 'undefined' ? self : this, function (grammar, basicAttackPolicy, readiness) {

// chkAutoAttack's own interval (Task.Delay(150) at the top of its loop), shared with the bot's
// DisableAutoBasicAttack guard (bot/auto-attack.js).
const TICK_MS = basicAttackPolicy.KEEP_CLEAR_MS;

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

function message(error) {
    return (error && error.message) || String(error);
}

/**
 * @param {object} deps
 * @param {Function} deps.read one session read, answering { value, error } and never throwing
 * @param {Function} deps.signedIn the strip's signed-in answer (reads the session's own name)
 * @param {Function} deps.basicAttackEnabled the live basic-attack policy
 * @param {Function} [deps.log]
 * @param {object} [deps.timers] setInterval/clearInterval, injected so tests need no wall clock
 * @param {Function} [deps.now]
 */
function createRunner(deps) {
    deps = deps || {};
    const read = deps.read;
    const signedIn = deps.signedIn || function () {
        return read('signedIn').then(function (answer) {
            return { ok: !answer.error && answer.value === true,
                error: answer.error || 'no character is signed in' };
        });
    };
    const basicAttackEnabled = deps.basicAttackEnabled || function () { return true; };
    const log = typeof deps.log === 'function' ? deps.log : function () {};
    const timers = deps.timers || {
        setInterval: function (fn, ms) { return setInterval(fn, ms); },
        clearInterval: function (id) { clearInterval(id); }
    };
    const now = deps.now || Date.now;

    let running = false;
    let autoAttackError = null;
    // Reasons are kept per parsed row, so one condition's success cannot clear another's
    // refusal. A row's entry is dropped when that row succeeds, or when the rotation changes.
    const rowErrors = new Map();
    // A priority cast's own refusal lives beside the condition reasons: a normal cast's success
    // clears autoAttackError, but this must stay until that gated cast succeeds.
    const priorityErrors = new Map();
    let autoStep = 0;
    let rotation = grammar.defaultSkills();
    let customRotation = false;
    let timer = null;
    let ticking = false;
    let generation = 0;
    const cancelled = {};
    let pendingWait = null;
    let pendingGroup = null;
    let specialCombo = null;
    let specialPauseUntil = 0;
    let cooldownStep = 0;
    let cooldownTurn = true;

    /** An answer wrapper that carried a readable number (no bridge/session error). */
    function readableAnswer(answer) {
        return !!answer && !answer.error && readiness.finiteNumber(answer.value);
    }

    /** The loader's SkillAvailable answer: a finite number at or below zero means ready. */
    function isReady(answer) {
        return readableAnswer(answer) && readiness.readyValue(answer.value);
    }

    /** The first row still holding a condition or priority-cast reason, for the strip. */
    function firstRowError() {
        for (const reason of rowErrors.values()) return reason;
        for (const reason of priorityErrors.values()) return reason;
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

    /** Forget every condition/priority reason and the last cast error. */
    function clearReasons() {
        autoAttackError = null;
        rowErrors.clear();
        priorityErrors.clear();
    }

    function ensureCurrent(version) {
        if (!running || generation !== version) throw cancelled;
    }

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
                const reason = (condition.target ? 'target aura "' : 'aura "') + condition.aura + '": ' +
                    (answer.error || 'the game reports no stacks for that aura');
                rowErrors.set(row, reason);
                log(reason);
                return null;
            }
            const result = grammar.compare(condition.op, stacks, condition.value, true);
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
            const reason = (row.type === 'if' ? 'condition' : 'skill ' + row.index) + ': ' +
                (answers[0].error || answers[1].error || 'the game reports no health or mana percentage');
            rowErrors.set(row, reason);
            log(reason);
            return null;
        }
        const percent = now / max * 100;
        const result = grammar.compare(condition.op, percent, condition.value, row.type !== undefined);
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
            const reason = fresh || ('skill ' + body.index + ': the game did not use it');
            priorityErrors.set(row, reason);
            autoAttackError = null;
            if (!fresh) log(reason);
        }
        return false;
    }

    /**
     * The contiguous run of unconditional plain steps starting at `from`, stopping at the first
     * control or conditional step. Only that run may be reordered by readiness: a block's own
     * condition and a wait/spam hold keep their turn.
     */
    function plainRun(from) {
        return readiness.plainRun(from, rotation.length,
            function (at) { return (at + 1) % rotation.length; },
            function (at) {
                const row = rotation[at];
                if (!row || row.type || row.safe === true || row.wait === true) return null;
                return { at: at, index: row.index };
            });
    }

    /**
     * The readiness of each row in a run. One batched read when the session answers
     * `skillsAvailable`; otherwise one read per row. Null means readiness could not be read (or
     * was not a finite number), so the caller keeps the reference's blind attempt rather than
     * inventing a "nothing is ready" that would stall the rotation.
     * @returns {Promise<boolean[]|null>}
     */
    async function runReady(rows, version, checked) {
        const values = await readiness.readReadiness(
            rows.map(function (row) { return row.index; }),
            {
                cancelled: cancelled,
                readBatch: async function (slots) {
                    const answer = await checked(read('skillsAvailable', [slots]));
                    return answer && !answer.error && Array.isArray(answer.value)
                        ? answer.value : null;
                },
                readOne: async function (slot) {
                    const answer = await checked(read('skillsAvailable', [[slot]]));
                    return answer && !answer.error && Array.isArray(answer.value) &&
                        answer.value.length === 1 ? answer.value[0] : null;
                }
            }
        );
        return values ? values.map(readiness.readyValue) : null;
    }

    /**
     * One bracket-group step: read readiness for the remaining members (including the global
     * cooldown a previous cast started) and cast the first when all are ready. Returns the
     * remaining members, or null while a member is still cooling.
     */
    async function castGroup(members, version, checked) {
        const ready = await runReady(members, version, checked);
        if (ready && ready.indexOf(false) !== -1) return null;
        await checked(cast(members[0].index, version));
        return members.slice(1);
    }

    async function attackTick(version) {
        async function checked(promise) {
            const value = await promise;
            ensureCurrent(version);
            return value;
        }
        if (!running) return;
        const alive = await checked(signedIn());
        if (alive.ok !== true) {
            // The reference's loop condition: not signed in ends it, and the box goes back off.
            stop();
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
        // A started bracket group keeps casting its remaining skills in written order before the
        // rotation resumes at the next position; no other skill cuts in.
        if (pendingGroup) {
            const remaining = await castGroup(pendingGroup, version, checked);
            if (remaining) pendingGroup = remaining.length ? remaining : null;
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
            if (skill.type === 'group') {
                pendingWait = null;
                autoStep = (autoStep + 1) % rotation.length;
                // Check every skill first; one cooling member holds the whole group this pass.
                const remaining = await castGroup(skill.skills, version, checked);
                if (remaining === null) return;
                specialCombo = null;
                pendingGroup = remaining.length ? remaining : null;
                return;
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
            // Readiness look-ahead: a ready step inside a contiguous plain run is pressed now,
            // not when the round-robin reaches it. A run the game says has nothing ready waits
            // instead of blind-pressing (the game would refuse every pass); an unreadable run
            // keeps the reference's blind attempt.
            let chosenAt = autoStep;
            if (allowed && !skill.type) {
                // A conditional row keeps its turn; only after its own condition holds does its
                // readiness gate the cast through the same single-row check as a plain run.
                const run = skill.safe === true
                    ? [{ at: autoStep, index: skill.index }]
                    : plainRun(autoStep);
                if (run.length) {
                    const readiness = await runReady(run, version, checked);
                    if (readiness) {
                        const found = readiness.indexOf(true);
                        if (found === -1) {
                            // No cast this pass: leave the class-combo check for the next one.
                            specialCombo = null;
                            autoStep = (autoStep + 1) % rotation.length;
                            return;
                        }
                        if (found > 0) chosenAt = run[found].at;
                    }
                }
            }
            autoStep = (chosenAt + 1) % rotation.length;
            specialCombo = null;
            if (skill.type || !allowed) return;
            const chosen = rotation[chosenAt] || skill;
            await checked(cast(chosen.index, version));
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

    /** One pass of chkAutoAttack's own loop, the seam the tests and the interval drive. */
    async function tick() {
        if (ticking) return;
        ticking = true;
        try { await attackTick(generation); }
        catch (error) { if (error !== cancelled) throw error; }
        finally { ticking = false; }
    }

    /** Load one parsed rotation and run it: what ticking the strip's Auto Attack box does. */
    function start(rows) {
        const next = setRotation(rows);
        running = true;
        startTimer();
        return next;
    }

    /**
     * Load one rotation without changing whether the loop runs: text is parsed, an already
     * parsed row list (what the page agent receives from main) is used as it is.
     */
    function use(value) {
        return setRotation(Array.isArray(value) ? value : grammar.parse(value));
    }

    function setRotation(rows) {
        rows = Array.isArray(rows) ? rows : [];
        customRotation = rows.length > 0;
        rotation = rows.length ? rows : grammar.defaultSkills();
        clearReasons();
        generation++;
        autoStep = 0;
        specialCombo = null;
        specialPauseUntil = 0;
        pendingWait = null;
        pendingGroup = null;
        cooldownStep = 0;
        cooldownTurn = true;
        return rotation.map(function (skill) { return Object.assign({}, skill); });
    }

    function stop() {
        generation++;
        running = false;
        clearReasons();
        stopTimer();
    }

    return {
        start: start,
        use: use,
        stop: stop,
        tick: tick,
        running: function () { return running; },
        revision: function () { return generation; },
        /** Invalidate work captured against an earlier revision; the latest caller wins. */
        invalidate: function () { generation++; return generation; },
        reason: function () { return firstRowError() || autoAttackError || null; },
        /** One Auto Attack rotation, for the strip and for a window that wants to show it. */
        rows: function () { return rotation.map(function (skill) { return Object.assign({}, skill); }); }
    };
}

    return {
        createRunner: createRunner,
        TICK_MS: TICK_MS
    };
});
