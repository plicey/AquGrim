// The game page's Auto Attack agent. It runs in the renderer that owns the movie, beside the
// bridge api the platform injects, so every read and every cast is a local call instead of an
// executeJavaScript round trip per read. The main process keeps the rotation editor and the
// bot/preset state; it sends them here and receives the loop's status.
//
// This side owns only the local bridge transport, the 50 ms timer, the pushed aura snapshot,
// and the message channel. The read surface (names, argument shapes, error handling, readiness
// and aura arithmetic) is auto-attack-contract.js, shared with the main-process session; the
// game calls go through loader-surface.js by the same helper names the session asks for.
//
// Concatenated by page-bundle.js after auto-attack.js, auto-attack-contract.js, loader-surface.js,
// grammar.js and runner.js; window.aquaBridge is the platform's page side.
(function (root) {
    'use strict';
    if (!root || !root.aquaBridge || !root.autoAttackRunner || !root.autoAttackGrammar ||
        !root.autoAttackContract || !root.grimliteLoaderSurface) return;
    // One agent per page: a second injection must not create a second loop and listener.
    if (root.__aquaAutoAttackAgent) return true;

    var runnerFactory = root.autoAttackRunner;
    var contract = root.autoAttackContract;
    var surfaceFactory = root.grimliteLoaderSurface.createLoaderSurface;
    var TICK_MS = 50;   // one game frame at the client's ~20 fps; the game's own resolution

    var auraState = { map: {}, error: null };
    var settings = { automaticBasicAttack: true };
    var runner = null;
    var timer = null;
    var lastReason = '';
    var activeEpoch = null;

    function post(message) {
        try {
            if (typeof root.aquaBridge.post !== 'function') return false;
            return root.aquaBridge.post(message) !== false;
        } catch (error) {
            return false;   /* the page channel is gone */
        }
    }

    function log(line) {
        post({ type: 'log', line: String(line) });
    }

    /**
     * One local bridge callback, decoded. A JSON error object is a refusal (contract.decode,
     * the same rule as bridge.js), not a value the loop can mistake for a successful answer.
     */
    function localCall(callback, args) {
        var answer;
        try {
            answer = root.aquaBridge.call(callback, args || []);
        } catch (error) {
            return Promise.reject(error);
        }
        if (!answer || answer.ok !== true) {
            return Promise.reject(new Error((answer && answer.error) ||
                ('the bridge could not ' + callback)));
        }
        try {
            return Promise.resolve(contract.decode(answer.value));
        } catch (error) {
            return Promise.reject(error);
        }
    }

    var surface = surfaceFactory(localCall, log);

    /** One loader-surface helper by the same name the main-process session asks for. */
    function helper(name, args) {
        return surface.call(name, args || []);
    }

    function readPath(path) {
        return localCall('getGameObject', [path]);
    }

    // The same read surface the main-process session exposes, over this page's local bridge.
    var reads = contract.createReads({
        helper: helper,
        getPath: readPath,
        callMany: function (calls) {
            var answers = root.aquaBridge.callMany(calls);
            if (!Array.isArray(answers)) return { ok: false, error: 'the bridge did not answer a call list' };
            return { ok: true, value: answers };
        },
        auraReady: function () {
            if (auraState.error) {
                throw new Error('auras come from the packet tap: ' + auraState.error);
            }
        },
        auraValue: function (key, name) {
            return contract.snapshotValue(auraState.map, key, name, Date.now());
        },
        log: log
    });

    function read(name, args) {
        return reads.read(name, args);
    }

    function report(reason) {
        var next = reason ? String(reason) : '';
        if (next === lastReason) return;
        lastReason = next;
        post({ type: 'status', epoch: activeEpoch, reason: next || null });
    }

    function stop(reason) {
        var epoch = activeEpoch;
        activeEpoch = null;
        if (timer !== null) {
            root.clearInterval(timer);
            timer = null;
        }
        if (runner) {
            runner.stop();
            runner = null;
        }
        post({ type: 'stopped', epoch: epoch, reason: reason ? String(reason) : null });
    }

    function tick() {
        if (!runner) return Promise.resolve();
        return runner.tick().then(function () {
            if (!runner) return;
            if (!runner.running()) {
                // The runner stops itself when the character signs out; say so, because its own
                // reason map was cleared with the loop.
                return read('signedIn').then(function (alive) {
                    if (!runner) return;
                    stop(alive.error ? alive.error :
                        (alive.value === true ? 'the rotation stopped' : 'no character is signed in'));
                });
            }
            report(runner.reason());
        }, function (error) {
            stop((error && error.message) || String(error));
        });
    }

    function start(message) {
        var wanted = Array.isArray(message.rotation) ? message.rotation : [];
        activeEpoch = message.epoch === undefined ? null : message.epoch;
        settings.automaticBasicAttack = message.automaticBasicAttack !== false;
        if (runner && runner.running()) {
            runner.use(wanted);
            lastReason = '';
            post({ type: 'started', epoch: activeEpoch });
            return;
        }
        runner = runnerFactory.createRunner({
            read: read,
            basicAttackEnabled: function () { return settings.automaticBasicAttack; },
            log: log,
            // The page agent owns the timer (50 ms), so the runner's own 150 ms timer stays off.
            timers: { setInterval: function () { return 1; }, clearInterval: function () {} }
        });
        runner.start(wanted);
        lastReason = '';
        if (timer === null) timer = root.setInterval(tick, TICK_MS);
        post({ type: 'started', epoch: activeEpoch });
    }

    function config(message) {
        settings.automaticBasicAttack = message.automaticBasicAttack !== false;
        if (!runner || !runner.running()) return;
        // Text is the one representation, and it carries the Default/custom distinction:
        // '' is Default, so the class combos stay enabled.
        if (typeof message.text === 'string') runner.use(message.text);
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
        read: read,
        running: function () { return !!(runner && runner.running()); },
        state: function () {
            return {
                running: !!(runner && runner.running()),
                reason: runner ? runner.reason() : null,
                rotation: runner ? runner.rows() : []
            };
        }
    };
    // Primitive completion sentinel: executeJavaScript resolves this back to the platform, which
    // caches the agent only when the bundle confirms it installed.
    return true;
})(typeof window !== 'undefined' ? window : this);
