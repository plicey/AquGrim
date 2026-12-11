// The Auto Attack rotation, as one engine rather than a method on the window. Reference:
// Grimoire/UI/Root.cs:1588-1681 (chkAutoAttack_CheckedChanged) and Player.cs.
//
// It is split out of features/chrome/chrome.js because it now has two hosts: the strip's own
// fallback loop in the main process, and the game page's local loop (features/auto-attack/
// page-agent.js), which runs beside the movie so every read and cast is a local call. Both use
// this file; only the session behind it changes.
//
// The rotation is the reference's: one step per pass, a plain step cast without asking. What is
// this build's own is the look-ahead inside a contiguous run of plain steps: the first step that
// says it is ready is cast, so a skill coming off cooldown is pressed on this pass instead of on
// its turn in the round-robin. When the run can be read and nothing in it is ready, the pass
// waits instead of making the reference's blind press (the game would refuse it); an unreadable
// run keeps that blind press, because the guess is all there is.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./operators.js'));
    else root.autoAttackLoop = factory(root.autoAttackOperators);
})(typeof self !== 'undefined' ? self : this, function (shared) {
    'use strict';

    var compare = shared.compare;

    // The three class combos chkAutoAttack runs before its rotation (SpecialClassCombo,
    // Root.cs:1643). Each row is the reference's own class match and its own condition.
    var CLASS_COMBOS = [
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
    var COMBO_AURAS = ['Rounds Empty', 'XX - Judgement', 'End of the world', 'XXI - The World',
        '0 - The Fool', 'Arcane Flux', 'Corporeal Ascension', 'Arcane Sigil'];

    var ERRORS = {
        noSession: 'this window has no game session to read the world through'
    };

    function message(error) {
        return (error && error.message) || String(error);
    }

    function cloneSkills(skills) {
        return (Array.isArray(skills) ? skills : []).map(function (skill) {
            return Object.assign({}, skill);
        });
    }

    /**
     * @param {object} deps
     * @param {object|Function} deps.session the game session (bot/session.js) or a getter for it;
     *        the getter is what the strip needs, because a window's session is made lazily
     * @param {() => boolean} [deps.basicAttackEnabled] whether the automatic basic attack is on
     * @param {() => number} [deps.now] the clock, injected for tests
     * @param {(msg: string) => void} [deps.log]
     * @param {(reason: string) => void} [deps.onStop] the loop stopped itself (signed out)
     */
    function createLoop(deps) {
        deps = deps || {};
        var now = deps.now || Date.now;
        var log = typeof deps.log === 'function' ? deps.log : function () {};
        var basicAttackEnabled = typeof deps.basicAttackEnabled === 'function'
            ? deps.basicAttackEnabled
            : function () { return true; };

        var autoAttack = false;
        var autoAttackError = null;
        // Reasons are kept per parsed row, so one condition's success cannot clear another's
        // refusal. A row's entry is dropped when that row succeeds, or when the rotation changes.
        var rowErrors = new Map();
        // A priority cast's own refusal lives beside the condition reasons: a normal cast's success
        // clears autoAttackError, but this must stay until that gated cast succeeds.
        var priorityErrors = new Map();
        var autoStep = 0;
        var rotation = [];
        var customRotation = false;
        var ticking = false;
        var generation = 0;
        var cancelled = {};
        var pendingWait = null;
        var specialCombo = null;
        var specialPauseUntil = 0;
        var cooldownStep = 0;
        var cooldownTurn = true;

        function session() {
            try {
                return (typeof deps.session === 'function' ? deps.session() : deps.session) || null;
            } catch (error) {
                return null;
            }
        }

        /** One read of the game through the session, with a refusal handed back rather than thrown. */
        function read(name, args) {
            var game = session();
            if (!game || typeof game[name] !== 'function') {
                return Promise.resolve({ value: null, error: ERRORS.noSession });
            }
            var called;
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
                return { ok: answer.value === true, error: 'no character is signed in' };
            });
        }

        /** The loader's SkillAvailable answer: a finite number at or below zero means ready. */
        function isReady(answer) {
            return !answer.error && answer.value !== null && answer.value !== undefined &&
                isFinite(Number(answer.value)) && Number(answer.value) <= 0;
        }

        /** The first row still holding a condition or priority-cast reason, for the strip. */
        function firstRowError() {
            var found = null;
            rowErrors.forEach(function (one) { if (found === null) found = one; });
            if (found !== null) return found;
            priorityErrors.forEach(function (one) { if (found === null) found = one; });
            return found;
        }

        function clearReasons() {
            autoAttackError = null;
            rowErrors.clear();
            priorityErrors.clear();
        }

        /**
         * A closed If takes its body rows' reasons with it. The gate row's own unreadable reason is
         * set by safeAllows and stays; only the body's stale entries and the gate's priority refusal
         * go. Called whenever the gate is not true, from both the priority and normal walk paths.
         */
        function closeBlock(index) {
            var row = rotation[index];
            if (!row || row.type !== 'if') return;
            priorityErrors.delete(row);
            var end = row.skip === undefined ? index + 1 : Math.min(row.skip, rotation.length);
            for (var i = index + 1; i < end; i++) rowErrors.delete(rotation[i]);
        }

        function ensureCurrent(version) {
            if (!autoAttack || generation !== version) throw cancelled;
        }

        /** The session read behind Player.GetAuras(true/false, name). */
        function auraRead(name, target) {
            return target ? read('targetAura', [name]) : read('selfAura', [name]);
        }

        /** Player.GetAuras(true, name) for the class combos; an unreadable aura counts as none. */
        function aura(name) {
            return auraRead(name, false).then(function (answer) {
                var value = Number(answer.value);
                return !answer.error && isFinite(value) ? value : 0;
            });
        }

        /** SpecialClassCombo: this class's own skills when its own condition holds, else none. */
        async function classCombo() {
            var answer = await read('className');
            var name = String(answer.value || '').toLowerCase();
            var found = CLASS_COMBOS.filter(function (combo) {
                return combo.equals ? name === combo.match : name.indexOf(combo.match) !== -1;
            })[0];
            if (!found) return null;
            var values = await Promise.all(COMBO_AURAS.map(function (one) { return aura(one); }));
            var read_ = {};
            COMBO_AURAS.forEach(function (one, i) { read_[one] = values[i]; });
            var manaAnswer = await read('mana');
            var mana = Number(manaAnswer.value);
            return found.when(function (one) { return read_[one] || 0; }, isFinite(mana) ? mana : 0)
                ? found.skills
                : null;
        }

        /** Report refused casts; optional cooldown skills always use the plain cast. */
        async function cast(index, version, plain, confirm) {
            // Skill.useSkill: a Chrono Shadow casts forced, everyone else plain (Skill.cs:106-115).
            var name = await read('className');
            ensureCurrent(version);
            var forced = !plain && String(name.value || '').toLowerCase().indexOf('chrono shadow') !== -1;
            var used = forced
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
                var answer = await auraRead(condition.aura, condition.target === true);
                ensureCurrent(version);
                var stacks = Number(answer.value);
                if (answer.error || answer.value === null || answer.value === undefined || !isFinite(stacks)) {
                    var text = (condition.target ? 'target aura "' : 'aura "') + condition.aura + '": ' +
                        (answer.error || 'the game reports no stacks for that aura');
                    rowErrors.set(row, text);
                    log(text);
                    return null;
                }
                var result = compare(condition.op, stacks, condition.value, true);
                return result === null ? null : result;
            }
            var currentName = condition.isMp ? 'mana' : 'health';
            var maxName = condition.isMp ? 'manaMax' : 'healthMax';
            var answers = await Promise.all([read(currentName), read(maxName)]);
            ensureCurrent(version);
            var current = Number(answers[0].value);
            var max = Number(answers[1].value);
            if (answers[0].error || answers[1].error ||
                answers.some(function (one) { return one.value === null || one.value === undefined; }) ||
                !isFinite(current) || !isFinite(max) || max <= 0) {
                var why = (row.type === 'if' ? 'condition' : 'skill ' + row.index) + ': ' +
                    (answers[0].error || answers[1].error || 'the game reports no health or mana percentage');
                rowErrors.set(row, why);
                log(why);
                return null;
            }
            var percent = current / max * 100;
            var passes = compare(condition.op, percent, condition.value, row.type !== undefined);
            return passes === null ? null : passes;
        }

        /**
         * A single If predicate, or every predicate of an `&&` group. One false closes the gate
         * without more reads; a refused read is reported and pauses the block, even ahead of a
         * later false.
         */
        async function safeAllows(skill, version) {
            var conditions = skill.all || [skill];
            var unknown = false;
            for (var i = 0; i < conditions.length; i++) {
                var answer = await oneAllows(conditions[i], skill, version);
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
         * priority rule because it would run every pass.
         */
        function isPriorityBlock(index) {
            var row = rotation[index];
            return !!row && row.type === 'if' && row.priority === true;
        }

        async function priorityConditional(version, checked) {
            for (var i = 0; i < rotation.length; i++) {
                if (!isPriorityBlock(i) || i + 1 === autoStep) continue;
                var row = rotation[i];
                var body = rotation[i + 1];
                if (!body) continue;
                var gate = await checked(safeAllows(row, version));
                if (gate !== true) {
                    closeBlock(i);
                    continue;
                }
                if (body.safe === true) {
                    var allowed = await checked(safeAllows(body, version));
                    if (allowed !== true) {
                        if (allowed === false) priorityErrors.delete(row);
                        continue;
                    }
                }
                var ready = await checked(read('skillAvailable', [body.index]));
                if (!isReady(ready)) continue;
                // Confirm this cast: a refused gated skill must not stop the rest of the rotation.
                var before = autoAttackError;
                if (await checked(cast(body.index, version, false, true))) {
                    priorityErrors.delete(row);
                    return true;
                }
                var fresh = autoAttackError !== before ? autoAttackError : null;
                var text = fresh || ('skill ' + body.index + ': the game did not use it');
                priorityErrors.set(row, text);
                autoAttackError = null;
                if (!fresh) log(text);
            }
            return false;
        }

        /**
         * The contiguous run of unconditional plain steps starting at `from`, stopping at the
         * first control or conditional step. Only that run may be reordered by readiness: a
         * block's own condition and a wait/spam hold keep their turn.
         */
        function plainRun(from) {
            var rows = [];
            for (var i = 0; i < rotation.length; i++) {
                var at = (from + i) % rotation.length;
                var row = rotation[at];
                if (!row || row.type || row.safe === true) break;
                rows.push({ at: at, index: row.index });
            }
            return rows;
        }

        /**
         * The readiness of each row in a run. One batched session read when the session answers
         * `skillsAvailable` (the bridge and the page shim do); otherwise one read per row, which
         * is what the plain reference pacing did anyway.
         * @returns {Promise<boolean[]|null>} null means readiness could not be read, so the
         *          caller keeps the reference's blind attempt rather than inventing a no
         */
        async function runReady(rows, version, checked) {
            var game = session();
            try {
                if (game && typeof game.skillsAvailable === 'function') {
                    var values = await checked(game.skillsAvailable(rows.map(function (row) {
                        return row.index;
                    })));
                    if (!Array.isArray(values) || values.length !== rows.length) return null;
                    return values.map(function (value) {
                        return value !== null && value !== undefined && isFinite(Number(value)) &&
                            Number(value) <= 0;
                    });
                }
                return await Promise.all(rows.map(function (row) {
                    return checked(read('skillAvailable', [row.index])).then(isReady);
                }));
            } catch (error) {
                if (error === cancelled) throw error;
                return null;
            }
        }

        async function attackTick(version) {
            async function checked(promise) {
                var value = await promise;
                ensureCurrent(version);
                return value;
            }
            if (!autoAttack) return;
            var alive = await checked(signedIn());
            if (alive.ok !== true) {
                // The reference's loop condition: not signed in ends it, and the box goes back off.
                autoAttack = false;
                clearReasons();
                if (typeof deps.onStop === 'function') deps.onStop(alive.error || 'no character is signed in');
                return;
            }
            var target = await checked(read('hasTarget'));
            if (target.value !== true) {
                var attack = await checked(read('attackMonster', basicAttackEnabled() ? ['*'] : ['*', false]));
                if (attack.error) {
                    autoAttackError = attack.error;
                    log(autoAttackError);
                }
                var again = await checked(read('hasTarget'));
                if (again.value !== true) return;
            }
            if (!basicAttackEnabled()) {
                var stopped = await checked(read('cancelAutoAttack'));
                if (stopped.error) {
                    autoAttackError = stopped.error;
                    return;
                }
            }
            // A single-skill conditional wins over the rotation and any hold.
            if (await priorityConditional(version, checked)) return;
            var cooldowns = rotation.filter(function (row) { return row.type === 'cooldown'; });
            // One optional cast per gap, rotating priority; the main cursor never moves here.
            // A pending main cast gets first refusal when its cooldown finally expires.
            if (pendingWait) {
                if (pendingWait.until !== undefined && now() >= pendingWait.until) cooldownTurn = false;
                else if (pendingWait.ready) {
                    var pending = await checked(read('skillAvailable', [pendingWait.ready]));
                    if (isReady(pending)) cooldownTurn = false;
                }
            }
            if (cooldownTurn && (!rotation[autoStep] || rotation[autoStep].type !== 'spam')) {
                for (var i = 0; i < cooldowns.length; i++) {
                    var slot = (cooldownStep + i) % cooldowns.length;
                    var skill = cooldowns[slot];
                    var ready = await checked(read('skillAvailable', [skill.index]));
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
            if (specialCombo === null) {
                specialCombo = customRotation ? [] : ((await checked(classCombo())) || []).slice();
            }
            if (specialCombo.length) {
                var index = specialCombo[0];
                var readyCombo = await checked(read('skillAvailable', [index]));
                if (!isReady(readyCombo)) {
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
            for (var visited = 0; visited < rotation.length; visited++) {
                var step = rotation[autoStep];
                if (!step) return;
                if (step.type === 'if') {
                    if (isPriorityBlock(autoStep)) {
                        // priorityConditional owns this row; the walk must not cast it again.
                        autoStep = step.skip;
                        if (autoStep >= rotation.length) { autoStep = 0; return; }
                        continue;
                    }
                    var gate = await checked(safeAllows(step, version));
                    if (gate !== true) closeBlock(autoStep);
                    autoStep = gate === true ? autoStep + 1 : step.skip;
                    if (autoStep >= rotation.length) { autoStep = 0; return; }
                    continue;
                }
                if (step.type === 'cooldown') {
                    autoStep = (autoStep + 1) % rotation.length;
                    continue;
                }
                if (step.type === 'spam') {
                    if (!pendingWait) pendingWait = { until: now() + step.ms };
                    if (now() < pendingWait.until) {
                        var finished = step.until ? await checked(safeAllows(step, version)) : false;
                        if (finished === null) return;
                        if ((step.wait === true && !pendingWait.casted) || !finished) {
                            var spamReady = await checked(read('skillAvailable', [step.index]));
                            if (isReady(spamReady)) {
                                if (await checked(cast(step.index, version, false, step.wait === true))) {
                                    pendingWait.casted = true;
                                }
                            }
                            return;
                        }
                    }
                } else if (step.type === 'delay') {
                    if (!pendingWait) pendingWait = { until: now() + step.ms };
                    if (now() < pendingWait.until) return;
                } else if (step.type === 'ready' || step.wait === true) {
                    var waitReady = await checked(read('skillAvailable', [step.index]));
                    if (!isReady(waitReady)) {
                        pendingWait = { ready: step.index };
                        return;
                    }
                }
                pendingWait = null;
                var allowedStep = step.safe !== true || await checked(safeAllows(step, version));
                // Readiness look-ahead: a ready step inside a contiguous plain run is pressed now,
                // not when the round-robin reaches it. A run with nothing ready keeps the
                // reference's blind attempt on the current step.
                var chosenAt = autoStep;
                if (allowedStep && step.safe !== true && !step.type) {
                    var run = plainRun(autoStep);
                    if (run.length > 1) {
                        var readiness = await runReady(run, version, checked);
                        if (readiness) {
                            var found = readiness.indexOf(true);
                            if (found === -1) {
                                // The game answered and nothing is ready: a blind press now is a
                                // refusal, twenty times a second at page cadence. Keep walking so
                                // control rows still get their turn; the next pass re-reads.
                                autoStep = (autoStep + 1) % rotation.length;
                                return;
                            }
                            if (found > 0) chosenAt = run[found].at;
                        }
                    }
                }
                autoStep = (chosenAt + 1) % rotation.length;
                specialCombo = null;
                if (step.type || !allowedStep) return;
                var chosen = rotation[chosenAt] || step;
                await checked(cast(chosen.index, version));
                return;
            }
        }

        /** One pass, serialized: a timer that fires while a pass is running is dropped. */
        async function tick() {
            if (!autoAttack || ticking) return;
            ticking = true;
            try { await attackTick(generation); }
            catch (error) { if (error !== cancelled) throw error; }
            finally { ticking = false; }
        }

        function resetState() {
            autoStep = 0;
            specialCombo = null;
            specialPauseUntil = 0;
            pendingWait = null;
            cooldownStep = 0;
            cooldownTurn = true;
        }

        return {
            start: function (skills, custom) {
                rotation = cloneSkills(skills);
                customRotation = custom === true;
                autoAttack = true;
                generation++;
                clearReasons();
                resetState();
            },
            stop: function () {
                autoAttack = false;
                generation++;
                clearReasons();
            },
            /** A preset changed: use it now, before Auto Attack is re-enabled. */
            useRotation: function (skills, custom) {
                rotation = cloneSkills(skills);
                customRotation = custom === true;
                generation++;
                clearReasons();
                resetState();
            },
            tick: tick,
            reason: function () { return firstRowError() || autoAttackError || null; },
            rotation: function () { return cloneSkills(rotation); },
            running: function () { return autoAttack; },
            clearReasons: clearReasons
        };
    }

    return {
        createLoop: createLoop,
        CLASS_COMBOS: CLASS_COMBOS,
        COMBO_AURAS: COMBO_AURAS,
        ERRORS: ERRORS
    };
});
