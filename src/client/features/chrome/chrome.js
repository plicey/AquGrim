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
// half - the controls, their labels and what each one does - handed over through the Host. The
// rotation loop itself lives beside the Auto Attack editor (features/auto-attack/runner.js), and
// the language it runs is features/auto-attack/grammar.js.
//
// Every game call is a loader name the surface (#48) answers, asked for by that name: the same
// rule the rest of this plugin follows, so a name this build cannot answer refuses with its reason
// rather than with a bare "no member". The two casts (UseSkill, ForceUseSkill) went from refused
// to answered in ticket #49, which the strip needs no change for: it asks for the name either way.

const engine = require('../../bot/engine.js');
const skillPresets = require('./skill-presets.js');
const autoAttackRunner = require('../auto-attack/runner.js');

/** splitContainer1's own height in Root.cs, which is the strip's height here. */
const HEIGHT = 27;

// cbPads.Items, in the reference's own order (Root.cs:698-706).
const PADS = ['Center', 'Spawn', 'Left', 'Right', 'Top', 'Bottom', 'Up', 'Down'];

// chkAutoAttack's own fallback rotation, when the class carries no skill preset (Root.cs:1601).
const DEFAULT_SKILLS = skillPresets.DEFAULT_SKILLS.map(function (skill) { return skill.index; });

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
 * @param {object} [deps.gamePage] host.gamePage: when it is there, Auto Attack runs in the game
 *        page beside the movie (features/auto-attack/page-agent.js) and this module only starts,
 *        configures and reports it. Without it the same runner runs here as the fallback.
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

    // The rotation loop itself: grammar, class combos and the cast policy live in one module.
    const autoAttack = autoAttackRunner.createRunner({
        read: read,
        signedIn: signedIn,
        basicAttackEnabled: basicAttackEnabled,
        log: log,
        timers: timers,
        now: deps.now
    });

    // When the page channel is there, the loop runs in the game page beside the movie (the same
    // runner engine, local calls); the main-process runner above is the fallback. One session
    // object owns the page handshake, epochs, aura feed and reason so every lifecycle branch
    // consults the same state machine.
    const pageSession = {
        driven: false,
        reason: null,
        request: 0,
        preparing: 0,
        epoch: 0,
        activeEpoch: null,
        pending: null,
        auraToken: null,
        releaseAuras: null,

        /** New request token: later operations of an older request own nothing. */
        begin: function () { return ++this.request; },
        enter: function () { this.preparing++; },
        leave: function () { this.preparing--; },
        isPreparing: function () { return this.preparing > 0; },
        /**
         * Open one `start` handshake: resolves true only when the page answers with this epoch
         * and request, false on timeout/cancel/failed send.
         */
        open: function (token, timeoutMs, onTimeout) {
            const session = this;
            const epoch = ++this.epoch;
            const pending = { epoch: epoch, token: token, timer: null, settle: null };
            const promise = new Promise(function (resolve) {
                pending.settle = function (started) {
                    if (session.pending !== pending) return;
                    if (pending.timer) clearTimeout(pending.timer);
                    session.pending = null;
                    resolve(started);
                };
                pending.timer = setTimeout(function () {
                    if (session.pending !== pending) return;
                    onTimeout();
                    pending.settle(false);
                }, timeoutMs);
            });
            this.pending = pending;
            return {
                epoch: epoch,
                promise: promise,
                fail: function () { pending.settle(false); }
            };
        },
        /** Resolve any live handshake false; optionally tell the page to stop too. */
        cancel: function (notifyPage) {
            const pending = this.pending;
            if (!pending) return false;
            pending.settle(false);
            if (notifyPage) pageSend({ type: 'stop' });
            return true;
        },
        ownsEpoch: function (epoch, token) {
            return !!this.pending && this.pending.epoch === epoch &&
                (token === undefined || this.pending.token === token);
        },
        /** Accept a `started` reply only from the current handshake (epoch and request). */
        acceptStarted: function (epoch) {
            const pending = this.pending;
            if (!pending || epoch !== pending.epoch || pending.token !== this.request) return false;
            this.driven = true;
            this.activeEpoch = epoch;
            this.reason = null;
            pending.settle(true);
            return true;
        },
        acceptStatus: function (epoch, reason) {
            if (!this.driven) return false;
            if (epoch !== undefined && epoch !== this.activeEpoch) return false;
            this.reason = reason;
            return true;
        },
        acceptStopped: function (epoch) {
            if (this.pending && epoch !== undefined && epoch === this.pending.epoch) {
                this.pending.settle(false);
            }
            if (!this.driven) return false;
            if (epoch !== undefined && epoch !== this.activeEpoch) return false;
            return true;
        },
        reset: function () {
            this.driven = false;
            this.activeEpoch = null;
            this.reason = null;
            this.auraToken = null;
            this.releaseAuras = null;
        }
    };

    /**
     * The rotation's own reason: the page's live report while it drives, else the main runner's
     * reason, else a reason the page left behind when it stopped itself.
     */
    function loopReason() {
        if (pageSession.driven) return pageSession.reason;
        const reason = autoAttack.reason();
        return reason !== null ? reason : pageSession.reason;
    }

    function loopRunning() {
        return pageSession.driven || autoAttack.running();
    }

    /**
     * The strip's aggregate reason, in the page's own order: row/cast reasons, then the
     * signed-in refusal, then the cell and pad reads. `state()` and `status()` share this rule.
     */
    function reasonFrom(alive, cell, pad) {
        const reason = loopReason();
        if (reason) return reason;
        if (alive && alive.ok !== true) return alive.error || null;
        if (cell && cell.error) return cell.error;
        if (pad && pad.error) return pad.error;
        return null;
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
        const valuesReason = loopReason();
        const reason = reasonFrom(alive);
        const values = {
            startBot: botState(),
            autoAttack: loopRunning(),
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

    /** The unsaved draft loaded for this character's class, read when Auto Attack starts. */
    async function rotationForClass() {
        if (!deps.presets || typeof deps.presets.draftFor !== 'function') return [];
        const answer = await read('className');
        if (answer.error) return [];
        const draft = deps.presets.draftFor(answer.value);
        activeBasicAttack = draft ? draft.automaticBasicAttack !== false : !deps.store || deps.store.read().automaticBasicAttack !== false;
        return draft && Array.isArray(draft.skills) ? draft.skills : [];
    }

    // ------------------------------------------------- the game page's local loop (page agent)

    /** One message to the game page; a page that is not wired is a refusal, not a throw. */
    function pageSend(payload) {
        if (!deps.gamePage || typeof deps.gamePage.send !== 'function') {
            return { ok: false, error: 'this build has no game page channel' };
        }
        try {
            return deps.gamePage.send(payload) || { ok: false, error: 'the game page did not take it' };
        } catch (error) {
            return { ok: false, error: message(error) };
        }
    }

    /**
     * Hand the rotation to the game page, which runs it beside the movie: every read and cast is
     * then local. False means the page is not there, and the caller keeps the main-process loop.
     */
    async function startPageLoop(skills, token) {
        if (!deps.gamePage || typeof deps.gamePage.send !== 'function') return false;
        pageSession.enter();
        try {
            if (typeof deps.gamePage.attach === 'function') {
                const attached = await deps.gamePage.attach();
                if (token !== pageSession.request) return false;
                if (!attached || attached.ok !== true) return false;
            }
            // The aura cache keys this character's `p:` frames by UserID. The page loop shares
            // that cache, so a failed identity read fails the page start and the main fallback
            // (which retries the read per aura lookup) takes over.
            const game = session();
            if (game && typeof game.selfId === 'function') {
                try {
                    await game.selfId();
                } catch (error) {
                    if (token !== pageSession.request) return false;
                    log('page loop: ' + message(error));
                    return false;
                }
                if (token !== pageSession.request) return false;
            }
            // Auras before start: the loop's first pass may test an If-aura, and a missing
            // snapshot must not read as "the aura is gone".
            pageSession.reason = null;
            subscribeAuras(token);
            const handshake = pageSession.open(token, 500, function () {
                // The page was slow or never took it: do not leave a second loop behind.
                pageSend({ type: 'stop' });
            });
            const sent = pageSend({
                type: 'start',
                epoch: handshake.epoch,
                rotation: skills,
                automaticBasicAttack: basicAttackEnabled()
            });
            if (!sent || sent.ok !== true) handshake.fail();
            return await handshake.promise;
        } catch (error) {
            log('page loop: ' + message(error));
            return false;
        } finally {
            pageSession.leave();
        }
    }

    /** Tear down every page-loop resource (or a main fallback loop) and clear its reason. */
    function clearPageLoop() {
        autoAttack.stop();
        unsubscribeAuras();
        pageSession.reset();
    }

    /** Release the aura feed only if it still belongs to this request. */
    function releaseAuraFeed(token) {
        if (pageSession.auraToken !== token) return;
        unsubscribeAuras();
    }

    function stopPageLoop() {
        // Snapshot the handshake before cancel clears it: stopping while the page is still
        // answering `start` must still tell it to stop, or it starts an untracked loop.
        const active = pageSession.driven || !!pageSession.pending;
        pageSession.cancel(false);
        if (active) pageSend({ type: 'stop' });
        clearPageLoop();
    }

    /**
     * Aura state comes from the packet tap, which lives in main (bot/auras.js). The page gets the
     * live map on every aura-bearing frame, so its If-aura conditions do not need a bridge read.
     */
    function subscribeAuras(token) {
        unsubscribeAuras();
        const game = session();
        if (!game || typeof game.onAura !== 'function' || typeof game.auraSnapshot !== 'function') {
            pageSend({ type: 'aurasUnavailable',
                error: 'this window has no packet tap, so aura conditions cannot be read' });
            return;
        }
        pageSession.releaseAuras = game.onAura(pushAuras);
        pageSession.auraToken = token;
        pushAuras();
    }

    function unsubscribeAuras() {
        if (typeof pageSession.releaseAuras === 'function') {
            const release = pageSession.releaseAuras;
            pageSession.releaseAuras = null;
            release();
        }
        pageSession.releaseAuras = null;
        pageSession.auraToken = null;
    }

    function pushAuras() {
        const game = session();
        if (!game || typeof game.auraSnapshot !== 'function') return;
        try {
            const snapshot = game.auraSnapshot();
            if (snapshot && snapshot.error) {
                pageSend({ type: 'aurasUnavailable', error: snapshot.error });
                return;
            }
            pageSend({ type: 'auras', map: (snapshot && snapshot.map) || {} });
        } catch (error) {
            pageSend({ type: 'aurasUnavailable', error: message(error) });
        }
    }

    /** What the page agent reports: a fresh page, a live reason, or that it stopped itself. */
    function pageMessage(input) {
        const told = input && typeof input === 'object' ? input : {};
        if (told.type === 'hello') {
            // A page being attached (or a start handshake) posts its own hello; that is the page
            // we are about to start, not a reload. A hello with no start in flight is a fresh
            // page: reset only a page-driven loop, never the main-process fallback (which does
            // not depend on the page), and do not bump an idle runner's revision.
            if (pageSession.pending || pageSession.isPreparing()) return;
            if (pageSession.driven) clearPageLoop();
            else pageSession.reason = null;
            return;
        }
        if (told.type === 'unloading') {
            // Navigation/reload destroys the page (and any loop there): invalidate in-flight
            // starts, cancel the handshake and reset the strip, main fallback included.
            pageSession.begin();
            pageSession.cancel(false);
            clearPageLoop();
            return;
        }
        if (told.type === 'started') {
            // A start whose wait already expired or was superseded is a page we told to stop;
            // only the current handshake's own epoch and request may take the loop over.
            if (!pageSession.ownsEpoch(told.epoch, pageSession.request)) return;
            pageSession.acceptStarted(told.epoch);
            return;
        }
        if (told.type === 'status') {
            // A status after the page was stopped or from an earlier loop is not this strip's.
            pageSession.acceptStatus(told.epoch, told.reason ? String(told.reason) : null);
            return;
        }
        if (told.type === 'stopped') {
            // A stop from an earlier loop must not cancel the handshake of the new one.
            if (!pageSession.acceptStopped(told.epoch)) return;
            // Keep the page's own stop reason visible after the loop is gone (status()/state()
            // read it through loopReason while the main runner has no reason of its own).
            const reason = told.reason ? String(told.reason) : null;
            clearPageLoop();
            pageSession.reason = reason;
        }
    }

    // A toggle that awaits the game can be overtaken by a stop, a rotation change or a later
    // toggle. Every one of those bumps the runner's revision; taking a fresh one here is what
    // makes the latest request win. The page request token additionally scopes page teardown to
    // the request that owns it.
    async function autoAttackToggle(checked) {
        const requested = autoAttack.invalidate();
        const token = pageSession.begin();
        if (checked !== true) {
            stopPageLoop();
            return { ok: true, error: null };
        }
        // A previous enable still waiting for its started reply is superseded by this one.
        pageSession.cancel(true);
        // chkAutoAttack_CheckedChanged's own two refusals: the bot is running, or nobody is signed
        // in. Both come from the engine's vocabulary so the strip and the editor say one thing.
        if (botState()) return { ok: false, error: engine.ERRORS.alreadyRunning };
        const alive = await signedIn();
        if (token !== pageSession.request || autoAttack.revision() !== requested) {
            return { ok: false, error: 'Auto Attack selection changed.' };
        }
        if (alive.ok !== true) return { ok: false, error: alive.error || engine.ERRORS.notSignedIn };
        const preset = await rotationForClass();
        if (token !== pageSession.request || autoAttack.revision() !== requested) {
            return { ok: false, error: 'Auto Attack selection changed.' };
        }
        // Stop whatever loop is already running (page or main fallback) before starting the
        // selected host, so a repeated enable or host switch never leaves two loops casting.
        stopPageLoop();
        const activeRequested = autoAttack.invalidate();
        const page = await startPageLoop(preset, token);
        if (token !== pageSession.request) {
            releaseAuraFeed(token);
            return { ok: false, error: 'Auto Attack selection changed.' };
        }
        if (autoAttack.revision() !== activeRequested) {
            stopPageLoop();
            return { ok: false, error: 'Auto Attack selection changed.' };
        }
        if (!page) {
            // The page did not take it: the main-process loop runs, and the page gets no more
            // aura pushes or stale page reason.
            pageSession.reason = null;
            unsubscribeAuras();
            autoAttack.start(preset);
        }
        return { ok: true, error: null };
    }

    /** A preset was selected in the editor: use it now, before Auto Attack is re-enabled. */
    function useSkillText(text, automaticBasicAttack) {
        if (automaticBasicAttack !== undefined) activeBasicAttack = automaticBasicAttack !== false;
        const rows = autoAttack.use(text);
        if (pageSession.driven) {
            pageSend({
                type: 'config',
                // '' is Default: the page parses the text itself, so the Default/custom
                // distinction survives and the class combos are not skipped.
                text: typeof text === 'string' ? text : '',
                automaticBasicAttack: basicAttackEnabled()
            });
        }
        return rows;
    }

    /** The hotkey action: tick or untick the same box the strip draws. */
    async function toggleAutoAttack() {
        return action('autoAttack', { checked: !loopRunning() });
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
        tick: function () { return autoAttack.tick(); },
        /** Give the loop back: a plugin that stops must not leave a timer or a page loop running. */
        stop: function () {
            pageSession.begin();
            stopPageLoop();
        },
        autoAttack: function () { return loopRunning(); },
        toggleAutoAttack: toggleAutoAttack,
        useSkillText: useSkillText,
        /** What the game page's own loop reports (start, config, status, stopped). */
        pageMessage: pageMessage,
        /** One Auto Attack rotation, for the tests and for a window that wants to show it. */
        rotation: function () { return autoAttack.rows(); },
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
        gamePage: deps.gamePage,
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
    TICK_MS: autoAttackRunner.TICK_MS,
    ERRORS: ERRORS,
    skillPresets: skillPresets
};
