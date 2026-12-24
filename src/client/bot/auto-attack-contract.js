// The game-read contract shared by the two hosts of the Auto Attack runner: the strip's
// main-process fallback (bot/session.js) and the game page's local loop (page-agent.js).
//
// Everything here is either a name/path the game answers, the loader's own arithmetic, or a
// coercion rule the two hosts must agree on. The noisy host-specific parts - attaching,
// transport, logging, the packet tap itself - stay in the host. This module is UMD so the page
// bundle can inject it beside the runner without a Node module system.
(function (root, factory) {
    if (typeof module !== 'undefined' && module.exports) module.exports = factory();
    else root.autoAttackContract = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    // The loader helper names the runner's reads ask for (loader-surface.js owns their bodies).
    var HELPERS = {
        signedIn: 'IsLoggedIn',
        hasTarget: 'HasTarget',
        className: 'Class',
        health: 'Health',
        healthMax: 'HealthMax',
        mana: 'Mana',
        manaMax: 'ManaMax',
        userId: 'UserID',
        skillAvailable: 'SkillAvailable',
        getAurasValue: 'GetAurasValue',
        useSkill: 'UseSkill',
        forceUseSkill: 'ForceUseSkill',
        attackMonster: 'AttackMonster',
        cancelAutoAttack: 'CancelAutoAttack'
    };

    // The one read the loader registers no helper for (Player.CurrentTargetId's own body).
    var PATHS = {
        targetId: 'world.myAvatar.target.objData.MonMapID'
    };

    var GCD_PATH = 'world.GCD';
    var GCDTS_PATH = 'world.GCDTS';
    var HASTE_PATH = 'world.myAvatar.dataLeaf.sta.$tha';

    /**
     * The bridge answers a JSON string, and its own error object for a call it could not make.
     * Parse it, and raise the game's own message when that is what came back (bridge.js decode).
     */
    function decode(value) {
        if (typeof value !== 'string') return value;
        var parsed;
        try {
            parsed = JSON.parse(value);
        } catch (error) {
            return value;
        }
        if (parsed && typeof parsed === 'object' && typeof parsed.error === 'string') {
            throw new Error(parsed.error);
        }
        return parsed;
    }

    /** The game's own boolean spellings, as the bridge and loader surface hand them over. */
    function isTrue(value) {
        return value === true || value === 1 || value === 'true';
    }

    /** A number read: nothing or a non-number is a refusal, not a zero. */
    function numberValue(name, value) {
        if (value === null || value === undefined || value === '') {
            throw new Error(name + ' answered nothing, so the game has no number there yet');
        }
        var number = Number(value);
        if (!isFinite(number)) {
            throw new Error(name + ' is not a number the game answered (' +
                JSON.stringify(value) + ')');
        }
        return number;
    }

    /** Player.CurrentTargetId: nothing targeted is null; anything else must be a number. */
    function parseTargetId(value) {
        if (value === null || value === undefined) return null;
        var number = Number(value);
        if (!isFinite(number)) {
            throw new Error('CurrentTargetId is not a number the game answered (' +
                JSON.stringify(value) + ')');
        }
        return number;
    }

    /** The reference's `auraName.ContainsIgnoreCase("locked")` split: cache vs loader lookup. */
    function isLockedAura(name) {
        return String(name === null || name === undefined ? '' : name)
            .toLowerCase().indexOf('locked') !== -1;
    }

    function selfAuraKey(uid) { return 'p:' + String(uid); }
    function targetAuraKey(id) { return 'm:' + String(id); }

    function slotIndex(slot) {
        var parsed = parseInt(String(slot), 10);
        return isFinite(parsed) ? parsed : 0;
    }

    /** The raw paths SkillAvailable's arithmetic reads for one slot. */
    function skillPaths(slot) {
        var at = 'world.actions.active.' + slotIndex(slot);
        return { cd: at + '.cd', ts: at + '.ts' };
    }

    /**
     * The raw paths a readiness read needs, in the order readinessFromValues expects: cd/ts per
     * slot, then GCD, GCDTS and the haste modifier. Both the batch calls and the loader surface's
     * single-skill read derive their reads from this one order.
     */
    function skillReadPaths(slots) {
        var list = (Array.isArray(slots) ? slots : []).map(String);
        if (!list.length) return [];
        var paths = [];
        list.forEach(function (slot) {
            var one = skillPaths(slot);
            paths.push(one.cd, one.ts);
        });
        paths.push(GCD_PATH, GCDTS_PATH, HASTE_PATH);
        return paths;
    }

    /** The raw getGameObject calls for a skill-readiness batch, in skillReadPaths order. */
    function skillCalls(slots) {
        return skillReadPaths(slots).map(function (path) {
            return { name: 'getGameObject', args: [path] };
        });
    }

    /**
     * The loader's SkillAvailable arithmetic over the values skillCalls reads: milliseconds
     * until each slot is ready, floored at zero. This is the one formula both hosts apply.
     */
    function readinessFromValues(slots, values, now) {
        var list = (Array.isArray(slots) ? slots : []).map(String);
        var rawHaste = Number(values[list.length * 2 + 2]);
        var haste = isFinite(rawHaste) ? 1 - Math.min(Math.max(rawHaste, -1), 0.5) : 1;
        var rawGcd = Number(values[list.length * 2]);
        var gcd = isFinite(rawGcd) ? rawGcd : 0;
        var rawGcdts = Number(values[list.length * 2 + 1]);
        var gcdts = isFinite(rawGcdts) ? rawGcdts : now;
        return list.map(function (slot, i) {
            var rawCd = Number(values[i * 2]);
            var cd = isFinite(rawCd) ? rawCd : 0;
            var rawTs = Number(values[i * 2 + 1]);
            var ts = isFinite(rawTs) ? rawTs : now;
            var own = Math.round(cd * haste) - (now - ts);
            var global = gcd - (now - gcdts);
            return Math.max(global < 0 ? 0 : global, own < 0 ? 0 : own);
        });
    }

    /**
     * AuraManager's expiry rule and stack clamp (bot/auras.js): IsExpired is `at >= expiry`, and
     * GetValue clamps a live entry to at least 1 and truncates it to an int.
     */
    function auraLive(entry, at) {
        return !!entry && at < Number(entry.expiry);
    }

    function auraValueOf(entry, at) {
        if (!auraLive(entry, at)) return 0;
        var stack = Number(entry.value);
        return Math.trunc(stack <= 1 ? 1 : stack);
    }

    /** One snapshotted aura cell: the value the tap derived and the expiry it re-arms. */
    function auraCell(entry, at) {
        return { v: auraValueOf(entry, at), e: entry.expiry };
    }

    /** The value of one snapshotted aura stack, checking the same expiry against the page clock. */
    function snapshotValue(map, key, name, at) {
        var row = map && map[key];
        if (!row || typeof row !== 'object') return 0;
        var cell = row[String(name).toLowerCase()];
        if (!cell || typeof cell !== 'object') return 0;
        return auraValueOf({ value: cell.v, expiry: cell.e }, at);
    }

    function errorMessage(error) {
        return (error && error.message) || String(error);
    }

    /**
     * The Auto Attack read surface both hosts run: every name the runner reads, with the same
     * coercion, argument shape and error handling, over a host-provided transport.
     *
     * @param {object} deps
     * @param {Function} deps.helper (helperName, args) => Promise<value> through loader-surface
     * @param {Function} deps.getPath (path) => Promise<value> for the one non-helper path
     * @param {Function} [deps.callMany] (calls) => Promise<{ok, value}> for the skill-read batch
     * @param {Function} [deps.auraReady] throws when the aura tap is unavailable
     * @param {Function} deps.auraValue (tInf, name) => number from the host's aura state
     * @param {Function} [deps.onSelfId] called with the character id once it is read
     * @param {Function} [deps.log]
     */
    function createReads(deps) {
        deps = deps || {};
        var log = typeof deps.log === 'function' ? deps.log : function () {};

        function helper(name, args) {
            return Promise.resolve().then(function () {
                return deps.helper(name, args || []);
            });
        }

        function numberFrom(name, promise) {
            return promise.then(function (value) {
                return numberValue(name, value);
            });
        }

        function signedIn() {
            return helper(HELPERS.signedIn).then(isTrue);
        }

        function hasTarget() {
            return helper(HELPERS.hasTarget).then(isTrue, function (error) {
                if (error && error.windowGone === true) throw error;
                return false;
            });
        }

        function className() {
            return helper(HELPERS.className).then(function (value) {
                return value === null || value === undefined ? '' : String(value);
            });
        }

        function health() { return numberFrom('Health', helper(HELPERS.health)); }
        function healthMax() { return numberFrom('HealthMax', helper(HELPERS.healthMax)); }
        function mana() { return numberFrom('Mana', helper(HELPERS.mana)); }
        function manaMax() { return numberFrom('ManaMax', helper(HELPERS.manaMax)); }

        /** Strict per-skill readiness: null when the game could not answer a number. */
        async function skillRead(index) {
            try {
                var value = await helper(HELPERS.skillAvailable, [String(index)]);
                if (value === null || value === undefined) return null;
                var number = Number(value);
                return isFinite(number) ? number : null;
            } catch (error) {
                if (error && error.windowGone === true) throw error;
                log('skill ' + index + ' could not be measured (' + errorMessage(error) + ')');
                return null;
            }
        }

        /** The session's SkillAvailable convenience: an unreadable skill is 0 (nothing to wait). */
        function skillAvailable(index) {
            return skillRead(index).then(function (value) {
                return value === null ? 0 : value;
            });
        }

        async function skillsAvailable(slots) {
            var list = (Array.isArray(slots) ? slots : []).map(String);
            if (!list.length) return [];
            if (typeof deps.callMany !== 'function') {
                var one = [];
                for (var i = 0; i < list.length; i++) {
                    var value = await skillRead(list[i]);
                    if (value === null) return null;
                    one.push(value);
                }
                return one;
            }
            var answer;
            try {
                answer = await deps.callMany(skillCalls(list));
            } catch (error) {
                return null;
            }
            if (!answer || answer.ok !== true || !Array.isArray(answer.value)) return null;
            var unreadable = false;
            var values = answer.value.map(function (cell) {
                if (!cell || cell.ok !== true) {
                    unreadable = true;
                    return null;
                }
                try {
                    var value = decode(cell.value);
                    if (value === null || value === undefined || !isFinite(Number(value))) {
                        unreadable = true;
                        return null;
                    }
                    return value;
                } catch (error) {
                    unreadable = true;
                    return null;
                }
            });
            if (unreadable) return null;
            return readinessFromValues(list, values, Date.now());
        }

        function useSkill(index, basicAttack, confirm) {
            return helper(HELPERS.useSkill, confirm === true
                ? [String(index), basicAttack !== false, true]
                : (basicAttack === false ? [String(index), false] : [String(index)]));
        }

        function forceUseSkill(index, confirm) {
            return helper(HELPERS.forceUseSkill,
                confirm === true ? [String(index), true] : [String(index)]);
        }

        function attackMonster(name, basicAttack) {
            return helper(HELPERS.attackMonster,
                basicAttack === false ? [String(name), false] : [String(name)]);
        }

        function cancelAutoAttack() {
            return helper(HELPERS.cancelAutoAttack);
        }

        async function targetId() {
            return parseTargetId(await deps.getPath(PATHS.targetId));
        }

        async function selfId() {
            var id = await numberFrom('UserID', helper(HELPERS.userId));
            if (typeof deps.onSelfId === 'function') deps.onSelfId(id);
            return id;
        }

        function auraReady() {
            if (typeof deps.auraReady === 'function') deps.auraReady();
        }

        async function selfAura(name) {
            var wanted = name === undefined || name === null ? '' : String(name);
            if (isLockedAura(wanted)) {
                // The C# argument is `isSelf.ToString()`, which the loader's own body reads back
                // as the string "True"; the name is handed on as written, spaces and all. This is
                // a loader lookup, not the tapped cache, so it does not need the packet tap.
                return helper(HELPERS.getAurasValue, ['True', wanted]);
            }
            auraReady();
            var id = await selfId();
            return deps.auraValue(selfAuraKey(id), wanted);
        }

        async function targetAura(name) {
            auraReady();
            if (!(await hasTarget())) return 0;
            var id = await targetId();
            if (id === null || id === undefined) return 0;
            return deps.auraValue(targetAuraKey(id), name);
        }

        var methods = {
            signedIn: signedIn,
            hasTarget: hasTarget,
            className: className,
            health: health,
            healthMax: healthMax,
            mana: mana,
            manaMax: manaMax,
            skillAvailable: skillAvailable,
            skillsAvailable: skillsAvailable,
            useSkill: useSkill,
            forceUseSkill: forceUseSkill,
            attackMonster: attackMonster,
            cancelAutoAttack: cancelAutoAttack,
            targetId: targetId,
            selfId: selfId,
            selfAura: selfAura,
            targetAura: targetAura
        };

        /** The runner's read shape: every method handed back as {value, error}, never thrown. */
        async function read(name, args) {
            if (!Object.prototype.hasOwnProperty.call(methods, name)) {
                return { value: null, error: 'the Auto Attack session does not answer ' + name };
            }
            try {
                var value = await methods[name].apply(null, Array.isArray(args) ? args : []);
                return { value: value, error: null };
            } catch (error) {
                return { value: null, error: errorMessage(error) };
            }
        }

        return Object.assign({}, methods, { read: read });
    }

    return {
        HELPERS: HELPERS,
        PATHS: PATHS,
        decode: decode,
        numberValue: numberValue,
        selfAuraKey: selfAuraKey,
        skillReadPaths: skillReadPaths,
        readinessFromValues: readinessFromValues,
        auraLive: auraLive,
        auraValueOf: auraValueOf,
        auraCell: auraCell,
        snapshotValue: snapshotValue,
        createReads: createReads
    };
});
