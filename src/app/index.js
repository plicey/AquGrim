// Internal composition root. This is the only production module that requires the AquGrim
// client: it builds the generic app context, registers the client with it, and publishes the
// resulting state to the shared internal runtime.

const runtime = require('../../res/platform/runtime.js');
const { createAppContext } = require('../../res/platform/app-context.js');
const client = require('../client/main.js');

/** Build the generic app context around the client's identity and bridge callback list. */
function createContext(options) {
    options = options || {};
    const deps = Object.assign({}, runtime.createWindowDeps(), options.deps || {});
    return createAppContext({
        // The legacy IPC/store namespace is fixed to the client's compatibility id.
        clientId: client.CLIENT_ID,
        appVersion: options.appVersion,
        appRootPath: options.appRootPath,
        appDataDirectory: options.appDataDirectory,
        persistentAppDataDirectory: options.persistentAppDataDirectory,
        platformSettings: options.platformSettings,
        bridgeCallbacks: options.bridgeCallbacks || client.BRIDGE_CALLBACKS,
        log: options.log,
        deps: deps
    });
}

/** Register the client with an existing context, then expose its state through the runtime. */
async function register(context) {
    if (!context || typeof client.register !== 'function') {
        throw new Error('the app client is unavailable');
    }
    await client.register(context);
    const state = context.getState();
    runtime.setState(state);
    runtime.setClientId(context.clientId);
    runtime.setIgnoredSettingKeys(client.IGNORED_SETTING_KEYS || []);
    return { context: context, runtime: runtime, state: state };
}

/** One-shot app boot: build context, register client, publish state. */
async function boot(options) {
    const context = createContext(options);
    return register(context);
}

module.exports = {
    boot: boot,
    createContext: createContext,
    register: register
};
