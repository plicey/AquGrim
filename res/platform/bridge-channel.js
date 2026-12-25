// The bridge channel: the platform's side of "read and write the game from the app".
//
// The mechanism (settled by research tickets #2 and #7, and by #8's resolution): a bridge SWF
// registers ExternalInterface callbacks on its own <object>, so the page can call them as methods
// on the element. The platform never talks to the movie itself - it injects a small page-side
// script into the game window and routes client calls through it. Nothing here names a game:
// the call surface arrives from the client's callback declaration.
//
// The bridge SWF must sit in the same origin as the game SWF or Chromium's PPAPI Flash denies
// every ApplicationDomain access (#2119/#2121); that same-origin arrangement is what the loopback
// game origin provides, and it is the client's business, not the platform's.

const CALLBACK_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

// Names the page-side api uses on window. One word, no separators: it is injected as source.
const DEFAULT_WORLD_KEY = 'aquaBridge';

/**
 * The page-side half of the bridge, as source: it is injected into the game window with
 * executeJavaScript (the window's own origin, so it runs against the page that owns the <object>).
 * It finds the bridge element, waits for a callback the movie registers, and forwards calls.
 *
 * Written as a plain function body and stringified so the exact source is also readable in tests.
 * @param {{ worldKey?: string, probeNames?: string[] }} options
 */
function buildPageSource(options) {
  options = options || {};
  const worldKey = options.worldKey || DEFAULT_WORLD_KEY;
  const probes = Array.isArray(options.probeNames) ? options.probeNames : [];
  return [
    'window[' + JSON.stringify(worldKey) + '] = {',
    '  probeNames: ' + JSON.stringify(probes) + ',',
    '  element: function () {',
    '    var objects = document.getElementsByTagName("object");',
    '    for (var i = 0; i < objects.length; i++) {',
    '      if (objects[i].type === "application/x-shockwave-flash") return objects[i];',
    '    }',
    '    return document.querySelector("ruffle-player");',
    '  },',
    '  ready: function () {',
    '    var el = this.element();',
    '    if (!el) return false;',
    '    for (var i = 0; i < this.probeNames.length; i++) {',
    '      if (typeof el[this.probeNames[i]] !== "function") return false;',
    '    }',
    '    return true;',
    '  },',
    '  call: function (name, args) {',
    '    try {',
    '      var el = this.element();',
    '      if (!el) return { ok: false, error: "no Flash element in this page" };',
    '      if (typeof el[name] !== "function") {',
    '        return { ok: false, error: "the bridge does not register " + name };',
    '      }',
    '      var value = el[name].apply(el, args || []);',
    '      return { ok: true, value: value === undefined ? null : value };',
    '    } catch (error) {',
    '      return { ok: false, error: String(error && error.message ? error.message : error) };',
    '    }',
    '  },',
    // One IPC for a read set: the calls still reach the movie one at a time, but the renderer
    // hop (executeJavaScript) is paid once. This is what a per-frame snapshot uses.
    '  callMany: function (calls) {',
    '    var out = [];',
    '    for (var i = 0; i < calls.length; i++) {',
    '      out.push(this.call(calls[i].name, calls[i].args));',
    '    }',
    '    return out;',
    '  },',
    // The shell for a client-supplied page agent: it runs in this page (and so sees the bridge
    // above) and talks to the main process through the preload channel. The platform owns the
    // channel, never the agent; a page with no preload simply reports the post as unsent.
    '  post: function (message) {',
    '    try {',
    '      if (window.aquastarGamePage && typeof window.aquastarGamePage.post === "function") {',
    '        window.aquastarGamePage.post(message);',
    '        return true;',
    '      }',
    '    } catch (error) { /* the page channel is absent or gone */ }',
    '    return false;',
    '  }',
    '};',
    // executeJavaScript clones its result back to the main process; the assignment above is not
    // cloneable, so return a primitive and keep the bridge injection out of the error log.
    'true;'
  ].join('\n');
}

function isCallbackName(name) {
  return typeof name === 'string' && CALLBACK_NAME_RE.test(name);
}

/**
 * @param {object} deps
 * @param {() => object|null} deps.getGameWindow  the window holding the game, or null
 * @param {(webContents: object, source: string, label: string) => Promise<any>} deps.executeJavaScript
 * @param {number} [deps.readyTimeoutMs] how long to let the movie register its callbacks
 * @param {(msg: string) => void} [deps.log]
 */
function createBridgeChannel(deps) {
  deps = deps || {};
  const log = deps.log || function () {};
  const readyTimeoutMs = deps.readyTimeoutMs || 20000;
  const worldKey = deps.worldKey || DEFAULT_WORLD_KEY;
  let attached = null;   // { window, webContents }
  let attachInFlight = null;
  // The client's page agent (context.gamePage), if it registered one. It is injected into the same
  // page as the bridge api, after the movie's callbacks are ready, and re-injected whenever the
  // page is replaced. Main never re-runs it on every attach: one page, one agent.
  let agent = null;      // { webContents, source }

  function target() {
    if (typeof deps.getGameWindow !== 'function') return null;
    const win = deps.getGameWindow();
    if (!win || win.isDestroyed() || !win.webContents) return null;
    return win;
  }

  function execute(win, source, label) {
    return Promise.resolve(deps.executeJavaScript(win.webContents, source, label));
  }

  // One spelling of the injected page api lookup and its absent-result fallback, so ready(),
  // call() and callMany() cannot drift from each other.
  const NOT_ATTACHED = '{ ok: false, error: "the bridge page side is not attached" }';
  function pageExpression(call, fallback) {
    const api = 'window[' + JSON.stringify(worldKey) + ']';
    return api + ' ? ' + api + '.' + call + ' : ' + fallback;
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function ready(win) {
    return execute(win, pageExpression('ready()', 'false'), 'Bridge readiness probe');
  }

  /**
   * Put the client's page agent into this game page, once per page. A client that registers the
   * agent after the first attach still gets it on the next attach (context.gamePage.attach()).
   */
  async function injectAgent(win) {
    let source = '';
    try {
      source = typeof deps.getAgentSource === 'function' ? deps.getAgentSource() : '';
    } catch (error) {
      log('bridge page agent not read: ' + ((error && error.message) || String(error)));
      return false;
    }
    if (typeof source !== 'string' || !source) return true;
    if (agent && agent.webContents === win.webContents && agent.source === source) return true;
    // Reserve the slot before awaiting: two overlapping injections must not both run the bundle.
    const next = { webContents: win.webContents, source: source };
    agent = next;
    let result;
    try {
      result = await execute(win, source, 'Bridge page agent');
    } catch (error) {
      if (agent === next) agent = null;
      log('bridge page agent failed: ' + ((error && error.message) || String(error)));
      return false;
    }
    // executeJavaScriptSafely resolves null on failure; the bundle returns true only when the
    // agent actually installed. Anything else must not be cached as a successful injection.
    if (result !== true) {
      if (agent === next) agent = null;
      log('bridge page agent did not confirm injection');
      return false;
    }
    return true;
  }

  async function doAttach() {
    const win = target();
    if (!win) return { ok: false, error: 'no game window' };
    if (attached && attached.webContents === win.webContents && await ready(win)) {
      if (!(await injectAgent(win))) {
        return { ok: false, error: 'the bridge page agent did not inject' };
      }
      return { ok: true };
    }
    await execute(win, buildPageSource({
      worldKey: worldKey,
      probeNames: Array.isArray(deps.probeNames) ? deps.probeNames : []
    }), 'Bridge page side');
    // A full injection means a new page: the agent that was running in the old one is gone.
    agent = null;

    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      const current = target();
      if (!current || current.webContents !== win.webContents) {
        return { ok: false, error: 'the game window went away' };
      }
      if (await ready(win)) break;
      if (Date.now() >= deadline) {
        return {
          ok: false,
          error: 'the bridge movie did not register its callbacks within ' +
            readyTimeoutMs + 'ms: is the bridge SWF the game window loads?'
        };
      }
      await sleep(200);
    }
    attached = { window: win, webContents: win.webContents };
    if (!(await injectAgent(win))) {
      return { ok: false, error: 'the bridge page agent did not inject' };
    }
    log('bridge attached to ' + win.getURL());
    return { ok: true };
  }

  return {
    /**
     * Inject the page side and wait for the movie's callbacks to appear. Idempotent per window:
     * re-attaching to the same window does not inject a second script, and overlapping attaches
     * share one run so the page agent is never injected twice.
     * @returns {Promise<{ ok: boolean, error?: string }>}
     */
    attach: function () {
      if (attachInFlight) return attachInFlight;
      let wrapped;
      wrapped = doAttach().then(function (value) {
        if (attachInFlight === wrapped) attachInFlight = null;
        return value;
      }, function (error) {
        if (attachInFlight === wrapped) attachInFlight = null;
        throw error;
      });
      attachInFlight = wrapped;
      return wrapped;
    },

    /**
     * Call a registered bridge callback. Never throws: a bridge that is absent, not attached yet
     * or otherwise unable to answer reports why, so a caller can show it.
     * @returns {Promise<{ ok: true, value: any } | { ok: false, error: string }>}
     */
    call: async function (name, args) {
      if (!isCallbackName(name)) {
        return { ok: false, error: 'not a bridge callback name: ' + JSON.stringify(name) };
      }
      const win = target();
      if (!win) return { ok: false, error: 'no game window' };
      const expression = pageExpression('call(' + JSON.stringify(name) + ', ' +
        JSON.stringify(Array.isArray(args) ? args : []) + ')', NOT_ATTACHED);
      const result = await execute(win, expression, 'Bridge call ' + name);
      if (!result || typeof result !== 'object') {
        return { ok: false, error: 'the page returned no bridge result' };
      }
      return result;
    },

    /**
     * Several registered callbacks in one renderer hop. The page still calls the movie one at a
     * time (that part is local to it); what is saved is one executeJavaScript/IPC round trip per
     * read set. `calls` is [{name, args}].
     * @returns {Promise<{ok: true, value: Array}|{ok: false, error: string}>}
     */
    callMany: async function (calls) {
      if (!Array.isArray(calls)) {
        return { ok: false, error: 'bridge callMany expects an array of {name, args}' };
      }
      for (let i = 0; i < calls.length; i++) {
        const call = calls[i];
        if (!call || !isCallbackName(call.name) || (call.args !== undefined && !Array.isArray(call.args))) {
          return { ok: false, error: 'not a bridge call: ' + JSON.stringify(call) };
        }
      }
      if (!calls.length) return { ok: true, value: [] };
      const win = target();
      if (!win) return { ok: false, error: 'no game window' };
      const expression = pageExpression('callMany(' +
        JSON.stringify(calls.map(function (call) {
          return { name: call.name, args: call.args || [] };
        })) + ')', NOT_ATTACHED);
      const result = await execute(win, expression, 'Bridge callMany');
      if (Array.isArray(result)) return { ok: true, value: result };
      if (result && typeof result === 'object' && result.ok === false) return result;
      return { ok: false, error: 'the page did not return a call list' };
    },

    /** The game window the channel is attached to, or null. */
    attachedWindow: function () {
      return attached ? attached.window : null;
    },

    /** @internal test seam */
    _worldKey: worldKey
  };
}

module.exports = {
  createBridgeChannel: createBridgeChannel,
  buildPageSource: buildPageSource,
  isCallbackName: isCallbackName,
  DEFAULT_WORLD_KEY: DEFAULT_WORLD_KEY
};
