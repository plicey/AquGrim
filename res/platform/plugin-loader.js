// Discovers, validates, and activates the bundled AquGrim client plugin.

const fs = require('fs');
const path = require('path');
const schema = require('./manifest-schema.js');
const { createPluginHost } = require('./plugin-host.js');

function defaultLog(msg) {
    console.log('[AquGrim:plugins] ' + msg);
}

function readJson(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function listPluginDirs(rootDir) {
    if (!rootDir || !fs.existsSync(rootDir)) return [];
    return fs.readdirSync(rootDir).filter(function (name) {
        const full = path.join(rootDir, name);
        try {
            return fs.statSync(full).isDirectory() &&
                fs.existsSync(path.join(full, 'plugin.json'));
        } catch (e) {
            return false;
        }
    }).map(function (name) {
        return path.join(rootDir, name);
    });
}

/**
 * @typedef {Object} DiscoveredPlugin
 * @property {string} root
 * @property {object} manifest
 * @property {'bundled'} source
 * @property {string[]} [errors]
 */

/**
 * Discover bundled plugins under the app's plugins directory.
 * @param {{
 *   bundledDir: string,
 *   appVersion?: string,
 *   log?: Function
 * }} options
 * @returns {{ plugins: DiscoveredPlugin[], errors: string[] }}
 */
function discoverPlugins(options) {
    options = options || {};
    const appVersion = options.appVersion;
    const plugins = [];
    const errors = [];
    const byId = {};

    function consider(dir) {
        const manifestPath = path.join(dir, 'plugin.json');
        let raw;
        try {
            raw = readJson(manifestPath);
        } catch (e) {
            errors.push('Failed to read ' + manifestPath + ': ' + e.message);
            return;
        }
        const result = schema.validateManifest(raw, { appVersion: appVersion });
        if (!result.ok) {
            errors.push(
                'Invalid manifest in ' + dir + ': ' + result.errors.join('; ')
            );
            return;
        }
        const manifest = result.manifest;
        const existing = byId[manifest.id];
        if (existing) {
            errors.push('Duplicate plugin id "' + manifest.id + '" at ' + dir);
            return;
        }
        const entry = {
            root: dir,
            manifest: manifest,
            source: 'bundled'
        };
        byId[manifest.id] = entry;
        plugins.push(entry);
    }

    listPluginDirs(options.bundledDir).forEach(consider);

    return { plugins: plugins, errors: errors };
}

/**
 * Load plugin main module and call activate(host).
 * @param {DiscoveredPlugin} plugin
 * @param {{
 *   appVersion?: string,
 *   appRootPath?: string,
 *   appDataDirectory?: string,
 *   platformSettings?: object,
 *   deps?: object,
 *   legacyIpc?: boolean,
 *   log?: Function
 * }} options
 */
function activatePlugin(plugin, options) {
    options = options || {};
    const log = options.log || defaultLog;
    const settings = options.platformSettings || {};

    const mainRel = plugin.manifest.main;
    const mainPath = path.join(plugin.root, mainRel);
    if (!fs.existsSync(mainPath)) {
        throw new Error('Plugin main not found: ' + mainPath);
    }

    // Clear cache so tests can reload fixtures; production activates once per process.
    if (options.clearRequireCache) {
        try { delete require.cache[require.resolve(mainPath)]; } catch (e) { /* ignore */ }
    }

    const mod = require(mainPath);
    if (!mod || typeof mod.activate !== 'function') {
        throw new Error('Plugin main must export activate(host)');
    }

    // Unprefixed (legacy) IPC channel names are a bundled-only privilege that the plugin
    // asks for in its manifest. Everything else uses plugin:<id>:<channel> (preload and
    // Host must agree).
    const useLegacyIpc = plugin.source === 'bundled' &&
        plugin.manifest.unprefixedIpc === true &&
        (options.legacyIpc === true || options.legacyIpc == null);

    const host = createPluginHost({
        manifest: plugin.manifest,
        pluginRoot: plugin.root,
        appVersion: options.appVersion,
        appRootPath: options.appRootPath,
        appDataDirectory: options.appDataDirectory,
        persistentAppDataDirectory: options.persistentAppDataDirectory,
        pluginDataDirectory: options.pluginDataDirectory ||
            path.join(options.appDataDirectory || '', 'plugins', plugin.manifest.id),
        platformSettings: settings,
        deps: options.deps,
        legacyIpc: useLegacyIpc,
        log: log
    });

    log('Activating plugin "' + plugin.manifest.id + '" from ' + plugin.root);
    return Promise.resolve(mod.activate(host)).then(function () {
        return {
            plugin: plugin,
            host: host,
            module: mod
        };
    });
}

/** The bundled plugin that declares bundledDefault in its manifest, or null. */
function pickBundledDefault(plugins) {
    for (let i = 0; i < (plugins || []).length; i++) {
        if (plugins[i].source === 'bundled' && plugins[i].manifest.bundledDefault === true) return plugins[i];
    }
    return null;
}

/**
 * Pick the bundled plugin to run. Old plugin selection flags are ignored: only bundled
 * plugins are considered and the manifest's bundledDefault wins.
 * @returns {{ selected: object|null, bundledDefault: object|null, plugins: object[], notes: string[] }}
 */
function selectPlugin(discoveredPlugins) {
    const plugins = (discoveredPlugins || []).filter(function (plugin) {
        return plugin && plugin.source === 'bundled';
    });
    const bundledDefault = pickBundledDefault(plugins);
    const selected = bundledDefault || plugins[0] || null;
    return { selected: selected, bundledDefault: bundledDefault, plugins: plugins, notes: [] };
}

/**
 * Discover and activate the bundled client.
 * @returns {Promise<{ plugin, host, module }|null>}
 */
function activateSelected(options) {
    options = options || {};
    const discovered = discoverPlugins(options);
    const log = options.log || defaultLog;

    discovered.errors.forEach(function (err) {
        log('Discovery: ' + err);
    });

    const choice = selectPlugin(discovered.plugins);
    if (!choice.selected) {
        log('No plugins discovered');
        return Promise.resolve(null);
    }
    return activatePlugin(choice.selected, options);
}

module.exports = {
    discoverPlugins: discoverPlugins,
    activatePlugin: activatePlugin,
    activateSelected: activateSelected,
    pickBundledDefault: pickBundledDefault,
    selectPlugin: selectPlugin,
    listPluginDirs: listPluginDirs
};
