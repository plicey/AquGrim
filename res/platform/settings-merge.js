// aquagrim.json read/save compatibility. Top-level values are canonical; the old nested
// plugins["grimlite-parity"] block is read only as a fallback for client keys absent at top
// level. Platform keys always come from top level/defaults, and saves write flat top-level
// keys only while preserving the existing plugins block untouched.
const fs = require('fs');
const { PLATFORM_RESERVED_KEYBIND_IDS } = require('./keybind-dispatcher.js');

const LEGACY_CLIENT_ID = 'grimlite-parity';

const LEGACY_PLUGIN_FLAG_KEYS = {
    activePluginId: true,
    pluginSystem: true,
    enableLocalPlugins: true,
    allowLocalPluginOverride: true,
    trustedLocalPlugins: true
};

const PLATFORM_OPTION_KEYS = {
    appLanguage: true,
    customUrl: true,
    renderMode: true,
    gameQuality: true,
    adaptiveResolution: true,
    ruffleUpdateChannel: true,
    ruffleAutoUpdate: true,
    ruffleAutoUpdateMigrated: true,
    ruffleDefaultMigrated: true,
    showGameMenu: true,
    enableDevTools: true,
    useDirectWmode: true,
    swfLog: true
};

// Removed plugin flags and companion-era option keys: ignored on read, never written on save.
// Existing values already in a file are left untouched for rollback safety. Client-specific
// legacy keybind ids are supplied by the client through ignoredKeys.
const REMOVED_SETTING_KEYS = Object.assign({}, LEGACY_PLUGIN_FLAG_KEYS, {
    localOrigin: true,
    playerCharacter: true,
    featurePlayerName: true,
    autoSync: true,
    liveLoaderUrl: true
});

function isLegacyPluginFlag(key) {
    return !!LEGACY_PLUGIN_FLAG_KEYS[key];
}

function isPlatformKey(key) {
    if (PLATFORM_RESERVED_KEYBIND_IDS[key]) return true;
    if (PLATFORM_OPTION_KEYS[key]) return true;
    return false;
}

function isRemovedSettingKey(key) {
    return !!REMOVED_SETTING_KEYS[key];
}

function ignoredMap(ignoredKeys) {
    const map = {};
    if (ignoredKeys === undefined) {
        try { ignoredKeys = require('./runtime.js').getIgnoredSettingKeys(); }
        catch (e) { ignoredKeys = []; }
    }
    if (Array.isArray(ignoredKeys)) {
        ignoredKeys.forEach(function (key) { if (typeof key === 'string') map[key] = true; });
    } else if (isPlainObject(ignoredKeys)) {
        Object.keys(ignoredKeys).forEach(function (key) { if (ignoredKeys[key]) map[key] = true; });
    }
    return map;
}

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Merge defaults, top-level settings and the legacy plugins["grimlite-parity"] fallback.
 * Order: platformDefaults -> clientDefaults -> top-level file -> legacy nested slice only for
 * client keys absent at top level. Platform keys in the nested slice are always ignored.
 */
function mergeLoadedSettings(opts) {
    opts = opts || {};
    const platformDefaults = isPlainObject(opts.platformDefaults) ? opts.platformDefaults : {};
    const clientDefaults = isPlainObject(opts.clientDefaults)
        ? opts.clientDefaults
        : (isPlainObject(opts.pluginDefaults) ? opts.pluginDefaults : {});
    const topLevel = isPlainObject(opts.topLevel) ? opts.topLevel : {};
    const plugins = isPlainObject(opts.plugins)
        ? opts.plugins
        : (isPlainObject(topLevel.plugins) ? topLevel.plugins : {});
    const legacyId = opts.legacyClientId || LEGACY_CLIENT_ID;
    const legacySlice = isPlainObject(plugins[legacyId]) ? plugins[legacyId] : {};
    const ignored = ignoredMap(opts.ignoredKeys);

    const merged = {};
    Object.assign(merged, platformDefaults);
    Object.assign(merged, clientDefaults);

    Object.keys(topLevel).forEach(function (key) {
        if (key === 'plugins' || isRemovedSettingKey(key) || ignored[key]) return;
        merged[key] = topLevel[key];
    });

    Object.keys(legacySlice).forEach(function (key) {
        if (key === 'plugins' || isRemovedSettingKey(key) || ignored[key] || isPlatformKey(key)) return;
        if (Object.prototype.hasOwnProperty.call(topLevel, key)) return;
        merged[key] = legacySlice[key];
    });

    return merged;
}

/**
 * Apply a flat changed map to an existing settings file for save. Top-level keys are written
 * in place; unknown keys and the existing plugins block stay untouched; removed keys are never
 * written even if present in the submitted map.
 */
function splitSavePatch(changed, existingFileOrId, maybeExisting, maybeIgnored) {
    let existingFile = existingFileOrId;
    let ignoredKeys = maybeExisting;
    // Accept the old (changed, activePluginId, existingFile) call shape without using the id.
    if (typeof existingFileOrId === 'string') {
        existingFile = maybeExisting;
        ignoredKeys = maybeIgnored;
    }
    existingFile = isPlainObject(existingFile) ? existingFile : {};
    const ignored = ignoredMap(ignoredKeys);
    const next = Object.assign({}, existingFile);
    Object.keys(isPlainObject(changed) ? changed : {}).forEach(function (key) {
        if (key === 'plugins' || isRemovedSettingKey(key) || ignored[key]) return;
        next[key] = changed[key];
    });
    return next;
}

function readSettingsObject(candidates) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    for (let i = 0; i < list.length; i++) {
        const filePath = list[i];
        if (!filePath || !fs.existsSync(filePath)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (parsed && typeof parsed === 'object') return parsed;
        } catch (e) {
            console.log('[AquGrim] Could not parse ' + filePath + ': ' + e.message);
        }
    }
    return {};
}

module.exports = {
    LEGACY_CLIENT_ID: LEGACY_CLIENT_ID,
    PLATFORM_OPTION_KEYS: PLATFORM_OPTION_KEYS,
    LEGACY_PLUGIN_FLAG_KEYS: LEGACY_PLUGIN_FLAG_KEYS,
    REMOVED_SETTING_KEYS: REMOVED_SETTING_KEYS,
    isLegacyPluginFlag: isLegacyPluginFlag,
    isPlatformKey: isPlatformKey,
    isRemovedSettingKey: isRemovedSettingKey,
    mergeLoadedSettings: mergeLoadedSettings,
    splitSavePatch: splitSavePatch,
    readSettingsObject: readSettingsObject
};
