// Internal runtime surface for the app shell. Client behavior is registered through the
// internal app context instead of discovery or manifests.
module.exports = {
    runtime: require('./runtime.js'),
    createAppContext: require('./app-context.js').createAppContext,
    PLATFORM_RESERVED_KEYBIND_IDS: require('./keybind-dispatcher.js').PLATFORM_RESERVED_KEYBIND_IDS,
    applySessionRules: require('./session-rules.js').applySessionRules,
    createPlatformSessionRules: require('./platform-rules.js').createPlatformSessionRules,
    createPacketTap: require('./packet-tap.js').createPacketTap,
    createNamespacedStore: require('./storage/namespaced-store.js').createNamespacedStore,
    createClientStore: require('./storage/namespaced-store.js').createClientStore,
    keybindDispatcher: require('./keybind-dispatcher.js'),
    settingsMerge: require('./settings-merge.js')
};
