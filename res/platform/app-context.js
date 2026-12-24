// Internal app context/service facade. This replaces the old Host with the same helper shape
// minus manifest validation and permission gates: the shell provides generic services (stores,
// bridge, packets, game page, chrome, windows, IPC, settings/locales) and the client registers
// its own behavior through them.

const path = require('path');
const { createBridgeChannel } = require('./bridge-channel.js');
const { createNamespacedStore } = require('./storage/namespaced-store.js');
const { PLATFORM_RESERVED_KEYBIND_IDS } = require('./keybind-dispatcher.js');

function createAppContext(options) {
    if (!options || typeof options !== 'object') {
        throw new Error('createAppContext requires an options object');
    }
    const clientId = options.clientId || options.pluginId || 'grimlite-parity';
    if (typeof clientId !== 'string' || !clientId) {
        throw new Error('createAppContext requires clientId');
    }
    const state = {
        primaryGame: null,
        gameChrome: null,
        gamePage: null,
        gameOrigin: null,
        sessionRules: [],
        packetSteering: [],
        featureWindows: [],
        keybindDefaults: {},
        keybinds: [],
        menus: [],
        locales: {},
        ipcHandlers: [],
        ipcListeners: [],
        stores: {}
    };
    const deps = Object.assign({}, options.deps || {});
    const log = typeof options.log === 'function'
        ? options.log
        : function (msg) { console.log('[AquGrim] ' + msg); };
    const bridgeCallbacks = Array.isArray(options.bridgeCallbacks)
        ? options.bridgeCallbacks.slice()
        : [];

    // Auto-wire main-process IPC when running under Electron.
    try {
        const electron = require('electron');
        if (electron && electron.ipcMain) {
            if (typeof deps.ipcHandle !== 'function') {
                deps.ipcHandle = function (channel, listener) {
                    electron.ipcMain.handle(channel, listener);
                };
            }
            if (typeof deps.ipcOn !== 'function') {
                deps.ipcOn = function (channel, listener) {
                    electron.ipcMain.on(channel, listener);
                };
            }
            if (typeof deps.ipcRemoveHandler !== 'function') {
                deps.ipcRemoveHandler = function (channel) {
                    if (typeof electron.ipcMain.removeHandler === 'function') {
                        electron.ipcMain.removeHandler(channel);
                    }
                };
            }
        }
    } catch (e) { /* unit tests without Electron */ }

    let storeResolver = null;
    if (typeof deps.createStore !== 'function' && options.appDataDirectory) {
        try {
            storeResolver = createNamespacedStore({
                appDataDirectory: options.appDataDirectory,
                clientId: clientId
            });
        } catch (e) {
            log('store resolver unavailable: ' + (e && e.message ? e.message : e));
        }
    }

    function assertUniqueIds(list, item, label) {
        for (let i = 0; i < list.length; i++) {
            if (list[i].id === item.id) {
                throw new Error('Duplicate ' + label + ' id "' + item.id + '"');
            }
        }
    }

    function resolveChannel(channel, opts) {
        opts = opts || {};
        if (opts.raw === true) return channel;
        return 'plugin:' + clientId + ':' + channel;
    }

    function assertUniqueChannel(channel) {
        const exists = state.ipcHandlers.some(function (entry) { return entry.channel === channel; }) ||
            state.ipcListeners.some(function (entry) { return entry.channel === channel; });
        if (exists) {
            throw new Error('duplicate IPC channel registration: ' + channel);
        }
    }

    function memoryStore() {
        const memory = { value: undefined };
        return {
            read: function () { return memory.value; },
            write: function (value) { memory.value = value; return value; },
            readOrCreate: function (createValue) {
                if (memory.value === undefined) memory.value = createValue();
                return memory.value;
            }
        };
    }

    function getGameWindow() {
        return typeof deps.getGameWindow === 'function' ? deps.getGameWindow() : null;
    }

    function executeJavaScript(webContents, source, label) {
        if (typeof deps.executeJavaScript !== 'function') return Promise.resolve(null);
        return deps.executeJavaScript(webContents, source, label);
    }

    const bridgeChannel = createBridgeChannel({
        getGameWindow: getGameWindow,
        executeJavaScript: executeJavaScript,
        probeNames: bridgeCallbacks,
        // Live, so a client that registers its page agent after the first bridge attach still
        // gets it injected; the channel injects once per page and again after a reload.
        getAgentSource: function () {
            return state.gamePage && typeof state.gamePage.script === 'string'
                ? state.gamePage.script
                : '';
        },
        log: function (msg) { log('bridge: ' + msg); }
    });

    const context = {
        appVersion: options.appVersion || '0.0.0',
        appRootPath: options.appRootPath || '',
        appDataDirectory: options.appDataDirectory || '',
        persistentAppDataDirectory: options.persistentAppDataDirectory ||
            options.appDataDirectory || '',
        pluginId: clientId,
        clientId: clientId,

        getStore: function (ns) {
            if (typeof ns !== 'string' || !ns) {
                throw new Error('getStore requires a namespace string');
            }
            if (state.stores[ns]) return state.stores[ns];
            if (typeof deps.createStore === 'function') {
                state.stores[ns] = deps.createStore(ns, context);
                return state.stores[ns];
            }
            if (storeResolver) {
                state.stores[ns] = storeResolver.getStore(ns);
                return state.stores[ns];
            }
            state.stores[ns] = memoryStore();
            return state.stores[ns];
        },

        registerKeybindDefaults: function (defs) {
            if (!defs || typeof defs !== 'object') {
                throw new Error('registerKeybindDefaults expects an object');
            }
            Object.keys(defs).forEach(function (key) {
                state.keybindDefaults[key] = defs[key];
            });
        },

        registerKeybinds: function (bindings) {
            if (!Array.isArray(bindings)) {
                throw new Error('registerKeybinds expects an array');
            }
            bindings.forEach(function (binding) {
                if (!binding || typeof binding.id !== 'string') {
                    throw new Error('keybind requires id');
                }
                if (PLATFORM_RESERVED_KEYBIND_IDS[binding.id]) {
                    throw new Error('keybind id "' + binding.id + '" is reserved for the platform');
                }
                assertUniqueIds(state.keybinds, binding, 'keybind');
                state.keybinds.push(binding);
            });
        },

        registerMenus: function (contributor) {
            if (typeof contributor !== 'function') {
                throw new Error('registerMenus expects a function');
            }
            state.menus.push(contributor);
        },

        registerFeatureWindows: function (windows) {
            if (!Array.isArray(windows)) {
                throw new Error('registerFeatureWindows expects an array');
            }
            windows.forEach(function (winDef) {
                if (!winDef || typeof winDef.id !== 'string') {
                    throw new Error('feature window requires id');
                }
                assertUniqueIds(state.featureWindows, winDef, 'feature window');
                state.featureWindows.push(winDef);
            });
        },

        registerSessionRules: function (rules) {
            if (!Array.isArray(rules)) {
                throw new Error('registerSessionRules expects an array');
            }
            rules.forEach(function (rule) {
                if (!rule || typeof rule.id !== 'string') {
                    throw new Error('session rule requires id');
                }
                assertUniqueIds(state.sessionRules, rule, 'session rule');
                state.sessionRules.push(rule);
            });
        },

        /**
         * Declare where this client takes its server list and how the rows are shaped, so the
         * platform can steer the client onto the local relay (res/platform/packet-layer.js).
         */
        registerPacketSteering: function (declaration) {
            if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) {
                throw new Error('registerPacketSteering expects a declaration object');
            }
            if (typeof declaration.id !== 'string' || !declaration.id) {
                throw new Error('packet steering declaration requires id');
            }
            if (!Array.isArray(declaration.urls) || !declaration.urls.length) {
                throw new Error('packet steering declaration requires urls');
            }
            if (typeof declaration.hostField !== 'string' || typeof declaration.portField !== 'string') {
                throw new Error('packet steering declaration requires hostField and portField');
            }
            if (typeof declaration.policyDomain !== 'string' || !declaration.policyDomain) {
                throw new Error('packet steering declaration requires policyDomain');
            }
            if (!Array.isArray(declaration.allowedHosts) || !declaration.allowedHosts.length) {
                throw new Error('packet steering declaration requires allowedHosts');
            }
            assertUniqueIds(state.packetSteering, declaration, 'packet steering declaration');
            state.packetSteering.push(declaration);
        },

        setPrimaryGame: function (cfg) {
            if (!cfg || typeof cfg.id !== 'string' || typeof cfg.getUrl !== 'function') {
                throw new Error('setPrimaryGame requires id and getUrl()');
            }
            if (typeof cfg.isGameUrl !== 'function') {
                throw new Error('setPrimaryGame requires isGameUrl()');
            }
            state.primaryGame = cfg;
        },

        registerGameChrome: function (declaration) {
            if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) {
                throw new Error('registerGameChrome expects a declaration object');
            }
            if (!(Number(declaration.height) > 0)) {
                throw new Error('registerGameChrome needs a positive height: ' +
                    'the strip is what the game surface gives up');
            }
            if (typeof declaration.controls !== 'function') {
                throw new Error('registerGameChrome expects controls()');
            }
            if (typeof declaration.state !== 'function') {
                throw new Error('registerGameChrome expects state()');
            }
            if (typeof declaration.action !== 'function') {
                throw new Error('registerGameChrome expects action(id, args)');
            }
            const controls = declaration.controls();
            if (!Array.isArray(controls) || !controls.length) {
                throw new Error('registerGameChrome needs at least one control');
            }
            const seen = {};
            controls.forEach(function (control) {
                if (!control || typeof control.id !== 'string' || !control.id) {
                    throw new Error('registerGameChrome control needs an id');
                }
                if (typeof control.label !== 'string') {
                    throw new Error('registerGameChrome control "' + control.id +
                        '" needs a label (an empty string is allowed for a picker)');
                }
                if (!control.label && control.kind !== 'select') {
                    throw new Error('registerGameChrome control "' + control.id + '" needs a label');
                }
                if (seen[control.id]) {
                    throw new Error('Duplicate chrome control id "' + control.id + '"');
                }
                seen[control.id] = true;
            });
            state.gameChrome = declaration;
        },

        /**
         * Serve the client's game paths from a loopback origin and answer with its base URL.
         * routes: [{ prefix, origin }] - longest matching prefix wins, path preserved.
         * files: optional { "/path": absoluteFile } - local files the origin serves itself.
         * userAgent: optional (received) => sent policy for the client's own hosts.
         */
        declareGameOrigin: function (declaration) {
            declaration = declaration || {};
            const routes = declaration.routes;
            if (!Array.isArray(routes) || !routes.length || !routes.every(function (route) {
                if (!route || typeof route.prefix !== 'string' || !route.prefix) return false;
                if (typeof route.origin !== 'string') return false;
                try {
                    const protocol = new URL(route.origin).protocol;
                    return protocol === 'http:' || protocol === 'https:';
                } catch (e) { return false; }
            })) {
                throw new Error('declareGameOrigin expects routes: [{ prefix, origin }]');
            }
            if (state.gameOrigin) {
                throw new Error('game origin already declared');
            }
            let files = {};
            if (declaration.files != null) {
                if (typeof declaration.files !== 'object' || Array.isArray(declaration.files)) {
                    throw new Error('declareGameOrigin files must be an object');
                }
                Object.keys(declaration.files).forEach(function (servedPath) {
                    const target = declaration.files[servedPath];
                    if (servedPath.charAt(0) !== '/' || typeof target !== 'string' || !target) {
                        throw new Error('declareGameOrigin files must map "/path" to an absolute file');
                    }
                    files[servedPath] = target;
                });
            }
            if (typeof deps.startGameOrigin !== 'function') {
                throw new Error('game origin not wired');
            }
            state.gameOrigin = { routes: routes, files: files };
            return Promise.resolve(deps.startGameOrigin({
                routes: routes,
                files: files,
                userAgent: typeof declaration.userAgent === 'function' ? declaration.userAgent : null,
                clientId: clientId
            })).then(function (baseUrl) {
                state.gameOrigin.baseUrl = baseUrl;
                return baseUrl;
            });
        },

        registerLocales: function (catalog) {
            if (!catalog || typeof catalog !== 'object') {
                throw new Error('registerLocales expects an object');
            }
            Object.keys(catalog).forEach(function (localeId) {
                state.locales[localeId] = catalog[localeId];
            });
        },

        /** The game bridge: the client's call surface on the game window's movie. */
        bridge: {
            attach: function () {
                return bridgeChannel.attach();
            },
            call: function (name, args) {
                return bridgeChannel.call(name, args);
            },
            callMany: function (calls) {
                return bridgeChannel.callMany(calls);
            },
            attachedWindow: function () {
                return bridgeChannel.attachedWindow();
            },
            callbacks: function () {
                return bridgeCallbacks.slice();
            }
        },

        /** The client's script for its game page (the counterpart of context.bridge). */
        gamePage: {
            register: function (agent) {
                if (!agent || typeof agent !== 'object' || Array.isArray(agent)) {
                    throw new Error('gamePage.register expects an object');
                }
                if (typeof agent.script !== 'string' || !agent.script) {
                    throw new Error('gamePage.register needs a script string');
                }
                if (agent.onMessage !== undefined && typeof agent.onMessage !== 'function') {
                    throw new Error('gamePage.register onMessage must be a function');
                }
                state.gamePage = {
                    script: agent.script,
                    onMessage: typeof agent.onMessage === 'function' ? agent.onMessage : null
                };
            },
            attach: function () {
                return bridgeChannel.attach();
            },
            send: function (message) {
                if (typeof deps.sendGamePageMessage !== 'function') {
                    return { ok: false, error: 'the game page channel is not wired' };
                }
                try {
                    return deps.sendGamePageMessage(message);
                } catch (error) {
                    return { ok: false, error: (error && error.message) || String(error) };
                }
            }
        },

        getPlatformSettings: function () {
            if (typeof deps.getPlatformSettings === 'function') {
                return deps.getPlatformSettings();
            }
            try {
                const keyb = require('../keybindings.js');
                if (keyb.keybinds && typeof keyb.keybinds === 'object') {
                    return Object.assign({}, options.platformSettings || {}, keyb.keybinds);
                }
            } catch (e) { /* ignore */ }
            return options.platformSettings || {};
        },

        getLocaleStrings: function (namespace) {
            try {
                const locale = require('../locale.js');
                if (!namespace) return locale.strings || {};
                return (locale.strings && locale.strings[namespace]) || {};
            } catch (e) {
                return {};
            }
        },

        getAppIconPath: function () {
            try {
                return require('../const.js').iconPath;
            } catch (e) {
                return path.join(options.appRootPath || '', 'Icon', 'Icon_1024.png');
            }
        },

        ipc: {
            handle: function (channel, listener, opts) {
                const resolved = resolveChannel(channel, opts);
                assertUniqueChannel(resolved);
                state.ipcHandlers.push({ channel: resolved, listener: listener });
                if (typeof deps.ipcHandle === 'function') {
                    deps.ipcHandle(resolved, listener);
                }
            },
            on: function (channel, listener, opts) {
                const resolved = resolveChannel(channel, opts);
                assertUniqueChannel(resolved);
                state.ipcListeners.push({ channel: resolved, listener: listener });
                if (typeof deps.ipcOn === 'function') {
                    deps.ipcOn(resolved, listener);
                }
            },
            removeHandler: function (channel, opts) {
                const resolved = resolveChannel(channel, opts);
                state.ipcHandlers = state.ipcHandlers.filter(function (item) {
                    return item.channel !== resolved;
                });
                if (typeof deps.ipcRemoveHandler === 'function') {
                    deps.ipcRemoveHandler(resolved);
                }
            }
        },

        /** Game traffic (console packet tap/send). */
        packets: {
            on: function (event, listener) {
                if (event !== 'frame') {
                    throw new Error('packets.on knows one event, "frame" (got "' + event + '")');
                }
                if (typeof listener !== 'function') {
                    throw new Error('packets.on expects a listener function');
                }
                const tap = typeof deps.getPacketTap === 'function' ? deps.getPacketTap() : null;
                if (!tap || typeof tap.subscribe !== 'function') {
                    throw new Error('the packet tap is not available in this app session: ' +
                        'game traffic is not being steered');
                }
                return tap.subscribe(listener);
            },
            send: function (frame) {
                const candidate = frame || {};
                if (candidate.direction !== 'toServer' && candidate.direction !== 'toClient') {
                    throw new Error('packets.send writes one of two directions, "toServer" or ' +
                        '"toClient" (got "' + candidate.direction + '")');
                }
                if (typeof candidate.text !== 'string' || !candidate.text.length) {
                    throw new Error('packets.send expects the frame text');
                }
                const send = typeof deps.getPacketSender === 'function' ? deps.getPacketSender() : null;
                if (typeof send !== 'function') {
                    throw new Error('this app session is not steering game traffic, so there is ' +
                        'no relay to write a frame through');
                }
                return send(candidate.direction, candidate.text) === true;
            }
        },

        windows: {
            openPrimaryGame: function (opts) {
                if (typeof deps.openPrimaryGame === 'function') {
                    return deps.openPrimaryGame(opts);
                }
                throw new Error('windows.openPrimaryGame not wired');
            },
            openFeatureWindow: function (featureId) {
                if (typeof deps.openFeatureWindow === 'function') {
                    return deps.openFeatureWindow(featureId);
                }
                throw new Error('windows.openFeatureWindow not wired');
            },
            openUrl: function (url, mode) {
                if (typeof deps.openUrl === 'function') {
                    return deps.openUrl(url, mode || 'new-window');
                }
                throw new Error('windows.openUrl not wired');
            },
            openExternal: function (url) {
                if (typeof deps.openExternal === 'function') {
                    return deps.openExternal(url);
                }
                try {
                    return require('electron').shell.openExternal(url);
                } catch (e) {
                    throw new Error('windows.openExternal not wired');
                }
            }
        },

        log: log,

        getState: function () { return state; },
        _getState: function () { return state; }
    };

    return context;
}

module.exports = {
    createAppContext: createAppContext
};
