// Maps keybind ids → actions for the client keybinds + platform chrome.

// Platform-reserved ids win over any client binding and stay visible in Settings.
const PLATFORM_RESERVED_KEYBIND_IDS = {
    settings: true,
    fullscreen: true,
    reload: true,
    reloadCache: true,
    help: true,
    about: true,
    forward: true,
    backward: true
};

/**
 * @param {{
 *   platformActions: Object.<string, Function>,
 *   pluginBindings: Array<{id: string, action: Function, global?: boolean}>,
 * }} sources
 * @returns {{ run: function(string, any): any, listPluginIds: function(): string[] }}
 */
function createDispatcher(sources) {
    sources = sources || {};
    const platformActions = sources.platformActions || {};
    const clientMap = {};
    (sources.pluginBindings || sources.clientBindings || []).forEach(function (binding) {
        if (!binding || !binding.id || typeof binding.action !== 'function') return;
        if (PLATFORM_RESERVED_KEYBIND_IDS[binding.id]) return;
        clientMap[binding.id] = binding;
    });

    function run(id, focusedWin) {
        if (PLATFORM_RESERVED_KEYBIND_IDS[id] && typeof platformActions[id] === 'function') {
            return platformActions[id](focusedWin);
        }
        if (clientMap[id]) return clientMap[id].action(focusedWin);
        if (typeof platformActions[id] === 'function') return platformActions[id](focusedWin);
        return undefined;
    }

    function listPluginIds() {
        return Object.keys(clientMap);
    }

    function getPluginBinding(id) {
        return clientMap[id] || null;
    }

    return {
        run: run,
        listPluginIds: listPluginIds,
        getPluginBinding: getPluginBinding,
        PLATFORM_RESERVED: PLATFORM_RESERVED_KEYBIND_IDS
    };
}

module.exports = {
    createDispatcher: createDispatcher,
    PLATFORM_RESERVED: PLATFORM_RESERVED_KEYBIND_IDS,
    PLATFORM_RESERVED_KEYBIND_IDS: PLATFORM_RESERVED_KEYBIND_IDS
};
