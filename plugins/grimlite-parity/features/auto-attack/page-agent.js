// The game page's Auto Attack agent. It runs in the renderer that owns the movie, beside the
// bridge api the platform injects, so every read and every cast is a local call instead of an
// executeJavaScript round trip per read. The main process keeps the rotation editor and the
// bot/preset state; it sends them here and receives the loop's status.
//
// Concatenated after operators.js and loop.js by page-bundle.js: this file assumes
// window.autoAttackOperators and window.autoAttackLoop exist, and window.aquaBridge is the
// platform's page side.
(function (root) {
    'use strict';
    if (!root || !root.aquaBridge || !root.autoAttackLoop) return;

    var bridge = root.aquaBridge;
    var loopFactory = root.autoAttackLoop;
    var TICK_MS = 50;   // one game frame at the client's ~20 fps; the game's own resolution

    var auraState = { map: {}, error: null };
    var settings = { automaticBasicAttack: true };
    var rotation = [];
    var customRotation = false;
    var loop = null;
    var timer = null;
    var lastReason = '';

    function post(message) {
        try {
            if (root.aquastarGamePage && typeof root.aquastarGamePage.post === 'function') {
                root.aquastarGamePage.post(message);
                return true;
            }
            if (typeof bridge.post === 'function') return bridge.post(message);
        } catch (error) { /* the page channel is gone */ }
        return false;
    }

    /** The movie answers a JSON string (or the loader's own "ok"); decode it the way bridge.js does. */
    function decoded(value) {
        if (typeof value !== 'string') return value;
        try {
            return JSON.parse(value);
        } catch (error) {
            return value;
        }
    }

    function answerOf(name, args) {
        var answer = bridge.call(name, args || []);
        if (!answer || answer.ok !== true) {
            throw new Error((answer && answer.error) || ('the bridge refused ' + name));
        }
        return decoded(answer.value);
    }

    function get(path) {
        return answerOf('getGameObject', [path]);
    }

    /** The per-path answers of a batch, with a refused path kept as null rather than thrown. */
    function manyValues(calls) {
        var answers = bridge.callMany(calls);
        if (!Array.isArray(answers)) throw new Error('the bridge did not answer a call list');
        return answers.map(function (one) {
            return one && one.ok === true ? decoded(one.value) : null;
        });
    }

    function number(value, label) {
        if (value === null || value === undefined || value === '') {
            throw new Error(label + ' answered nothing, so the game has no number there yet');
        }
        var parsed = Number(value);
        if (!isFinite(parsed)) throw new Error(label + ' is not a number the game answered');
        return parsed;
    }

    function manyNumber(value) {
        var parsed = Number(value);
        return isFinite(parsed) ? parsed : 0;
    }

    function readyOf(cd, ts, gcd, gcdts, haste, now) {
        var own = Math.round(manyNumber(cd) * haste) - (now - manyNumber(ts));
        var global = manyNumber(gcd) - (now - manyNumber(gcdts));
        return Math.max(global < 0 ? 0 : global, own < 0 ? 0 : own);
    }

    function slotPath(slot) {
        var parsed = parseInt(String(slot), 10);
        return 'world.actions.active.' + (isFinite(parsed) ? parsed : 0);
    }

    /** Milliseconds until these skills are ready, the loader's own arithmetic, in one call batch. */
    function skillsAvailable(slots) {
        var list = (Array.isArray(slots) ? slots : []).map(String);
        if (!list.length) return [];
        var calls = [];
        list.forEach(function (slot) {
            var at = slotPath(slot);
            calls.push({ name: 'getGameObject', args: [at + '.cd'] });
            calls.push({ name: 'getGameObject', args: [at + '.ts'] });
        });
        calls.push({ name: 'getGameObject', args: ['world.GCD'] });
        calls.push({ name: 'getGameObject', args: ['world.GCDTS'] });
        calls.push({ name: 'getGameObject', args: ['world.myAvatar.dataLeaf.sta.$tha'] });
        var values = manyValues(calls);
        var rawHaste = Number(values[list.length * 2 + 2]);
        var haste = isFinite(rawHaste) ? 1 - Math.min(Math.max(rawHaste, -1), 0.5) : 1;
        var gcd = values[list.length * 2];
        var gcdts = values[list.length * 2 + 1];
        var now = Date.now();
        return list.map(function (slot, i) {
            return readyOf(values[i * 2], values[i * 2 + 1], gcd, gcdts, haste, now);
        });
    }

    function hasTarget() {
        try {
            var hp = Number(get('world.myAvatar.target.dataLeaf.intHP'));
            return isFinite(hp) && hp > 0;
        } catch (error) {
            return false;   // an unreadable target is a no, as the session answers it
        }
    }

    function auraRow(key) {
        var row = auraState.map && auraState.map[key];
        return row && typeof row === 'object' ? row : null;
    }

    function auraValue(key, name) {
        var row = auraRow(key);
        if (!row) return 0;
        // One snapshot cell: the clamps value the tap derived and the expiry it re-arms. The
        // page owns the clock check so an aura that lapses between frames reads 0, like the
        // cache's own AuraManager.GetValue.
        var cell = row[String(name).toLowerCase()];
        if (!cell || typeof cell !== 'object') return 0;
        if (Date.now() >= Number(cell.e)) return 0;
        var value = Number(cell.v);
        return isFinite(value) ? value : 0;
    }

    function auraOrThrow() {
        if (auraState.error) {
            throw new Error('auras come from the packet tap: ' + auraState.error);
        }
    }

    var session = {
        signedIn: function () {
            var connected = get('sfc.isConnected');
            return connected === true || connected === 1 || connected === 'true';
        },
        hasTarget: function () { return hasTarget(); },
        className: function () {
            return String(get('world.myAvatar.objData.strClassName') || '').toUpperCase();
        },
        health: function () { return number(get('world.myAvatar.dataLeaf.intHP'), 'Health'); },
        healthMax: function () { return number(get('world.myAvatar.dataLeaf.intHPMax'), 'HealthMax'); },
        mana: function () { return number(get('world.myAvatar.dataLeaf.intMP'), 'Mana'); },
        manaMax: function () { return number(get('world.myAvatar.dataLeaf.intMPMax'), 'ManaMax'); },
        skillAvailable: function (index) {
            try {
                return skillsAvailable([index])[0];
            } catch (error) {
                // An action the game cannot measure is nothing to wait for, as the session says.
                return 0;
            }
        },
        skillsAvailable: skillsAvailable,
        useSkill: function (index, basicAttack, confirm) {
            return answerOf('UseSkill', confirm === true
                ? [String(index), basicAttack !== false, true]
                : (basicAttack === false ? [String(index), false] : [String(index)]));
        },
        forceUseSkill: function (index, confirm) {
            return answerOf('ForceUseSkill', confirm === true ? [String(index), true] : [String(index)]);
        },
        attackMonster: function (name, basicAttack) {
            return answerOf('AttackMonster', basicAttack === false
                ? [String(name), false]
                : [String(name)]);
        },
        // The bridge registers no CancelAutoAttack callback: the loader surface reaches the
        // game's own world.cancelAutoAttack, so the page asks for that path the same way.
        cancelAutoAttack: function () {
            return answerOf('callGameFunction0', ['world.cancelAutoAttack']);
        },
        selfAura: function (name) {
            auraOrThrow();
            // The reference reads a name containing "locked" through the loader's own
            // GetAurasValue, which this bridge does not implement (bot/session.js makes the same
            // refusal); a cache answer there would be a number the reference never had.
            if (String(name).toLowerCase().indexOf('locked') !== -1) {
                throw new Error('a "locked" aura is a lookup this bridge does not answer');
            }
            var uid = get('world.myAvatar.uid');
            if (uid === null || uid === undefined) return 0;
            return auraValue('p:' + String(uid), name);
        },
        targetAura: function (name) {
            auraOrThrow();
            if (!hasTarget()) return 0;
            var id = get('world.myAvatar.target.objData.MonMapID');
            if (id === null || id === undefined) return 0;
            return auraValue('m:' + String(id), name);
        }
    };

    function report(reason) {
        var next = reason ? String(reason) : '';
        if (next === lastReason) return;
        lastReason = next;
        post({ type: 'status', reason: next || null });
    }

    function stop(reason) {
        if (timer !== null) {
            clearInterval(timer);
            timer = null;
        }
        if (loop) {
            loop.stop();
            loop = null;
        }
        post({ type: 'stopped', reason: reason ? String(reason) : null });
        report(reason);
    }

    function tick() {
        if (!loop) return Promise.resolve();
        return loop.tick().then(function () {
            if (loop) report(loop.reason());
        }, function (error) {
            stop((error && error.message) || String(error));
        });
    }

    function start(message) {
        var wanted = Array.isArray(message.rotation) ? message.rotation : [];
        var custom = message.customRotation === true;
        settings.automaticBasicAttack = message.automaticBasicAttack !== false;
        if (loop && loop.running()) {
            loop.useRotation(wanted, custom);
            post({ type: 'started' });
            return;
        }
        rotation = wanted;
        customRotation = custom;
        loop = loopFactory.createLoop({
            session: session,
            basicAttackEnabled: function () { return settings.automaticBasicAttack; },
            log: function (line) { post({ type: 'log', line: String(line) }); },
            onStop: function (reason) { stop(reason); }
        });
        loop.start(rotation, customRotation);
        lastReason = '';
        timer = setInterval(tick, TICK_MS);
        post({ type: 'started' });
    }

    function config(message) {
        settings.automaticBasicAttack = message.automaticBasicAttack !== false;
        rotation = Array.isArray(message.rotation) ? message.rotation : rotation;
        customRotation = message.customRotation === true;
        if (loop && loop.running()) loop.useRotation(rotation, customRotation);
    }

    function handle(message) {
        var told = message && typeof message === 'object' ? message : {};
        if (told.type === 'start') start(told);
        else if (told.type === 'stop') stop(null);
        else if (told.type === 'config') config(told);
        else if (told.type === 'auras') auraState = { map: told.map || {}, error: null };
        else if (told.type === 'aurasUnavailable') {
            auraState = { map: {}, error: told.error ? String(told.error) : 'the tap is unavailable' };
        }
    }

    if (root.aquastarGamePage && typeof root.aquastarGamePage.on === 'function') {
        root.aquastarGamePage.on(handle);
    }
    post({ type: 'hello' });

    // The test and smoke seam: the real caller is the page channel above.
    root.__aquaAutoAttackAgent = {
        handle: handle,
        tick: tick,
        session: session,
        running: function () { return !!(loop && loop.running()); },
        state: function () {
            return {
                running: !!(loop && loop.running()),
                reason: loop ? loop.reason() : null,
                rotation: loop ? loop.rotation() : []
            };
        }
    };
})(typeof window !== 'undefined' ? window : this);
