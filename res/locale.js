const path = require("path");

// Default is english.
let   lang       = "en-US";
let   pathToFile;
const langFolder = "po";

// Pending client catalog keyed by locale id (e.g. 'en-US'). Applied in detectLang and whenever
// mergeClientLocales is called after strings are loaded.
let pendingClientCatalog = null;

const PLATFORM_PROTECTED_NS = {
    platformMessages: true
};

const NESTED_MERGE_KEYS = {
    settingsMessages: ['labels', 'optionLabels', 'optionHints', 'optionWarnings'],
    menuMessages: null,
    dialogMessages: null
};

// Accelerators are kept as Electron's "CmdOrCtrl" internally (needed for key
// registration); only the text shown to the user in the F1 help dialog is
// swapped to the actual key for the OS its running on.
function _displayKeybinds(keyb){
    const modLabel = (process.platform === 'darwin') ? 'Cmd' : 'Ctrl';
    function fmt(v){
        return typeof v === 'string' ? v.replace(/CmdOrCtrl/g, modLabel) : v;
    }
    var display = {};
    Object.keys(keyb).forEach((k) => {
        display[k] = Array.isArray(keyb[k]) ? keyb[k].map(fmt) : fmt(keyb[k]);
    });
    return display;
}

function _mergeNamespace(target, source, ns) {
    if (source == null) return;
    const nested = NESTED_MERGE_KEYS[ns];
    if (nested === null || (Array.isArray(nested) && target && typeof target === 'object' &&
        source && typeof source === 'object' && typeof source !== 'function')) {
        const merged = Object.assign({}, target || {}, source);
        if (Array.isArray(nested)) {
            nested.forEach(function (key) {
                if (source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {
                    merged[key] = Object.assign({}, (target && target[key]) || {}, source[key]);
                }
            });
        }
        return merged;
    }
    return source;
}

function mergeCatalogLayer(target, layer) {
    if (!layer || typeof layer !== 'object') return;
    Object.keys(layer).forEach(function (ns) {
        if (PLATFORM_PROTECTED_NS[ns]) {
            console.log('[AquGrim:i18n] Ignoring client key under reserved namespace "' + ns + '"');
            return;
        }
        target[ns] = _mergeNamespace(target[ns], layer[ns], ns);
    });
}

function applyClientCatalog(strings, catalog) {
    if (!catalog || typeof catalog !== 'object') return;
    const base = catalog['en-US'];
    const specific = catalog[lang];
    // Client catalogs commonly ship only en-US: use it under any language, and overlay a
    // language-specific client catalog when present.
    if (base && typeof base === 'object') mergeCatalogLayer(strings, base);
    if (lang !== 'en-US' && specific && typeof specific === 'object') {
        mergeCatalogLayer(strings, specific);
    }
}

/**
 * Merge the AquGrim client's locale catalog into the loaded platform strings.
 * Catalog shape: { 'en-US': { settingsMessages: {...}, ... }, 'pt-BR': {...} }
 * Reserved platformMessages from a client catalog are ignored with a warning.
 */
function mergeClientLocales(catalog) {
    if (!catalog || typeof catalog !== 'object') return;
    pendingClientCatalog = catalog;
    if (!exports.strings) return;
    applyClientCatalog(exports.strings, catalog);
}

function resolveLangFile(requestedLang) {
    const fs = require('fs');
    const candidates = [];
    if (requestedLang) candidates.push(requestedLang);
    // pt → pt-BR, en → en-US, etc.
    if (requestedLang && requestedLang.indexOf('-') === -1) {
        if (requestedLang.toLowerCase() === 'pt') candidates.push('pt-BR');
        if (requestedLang.toLowerCase() === 'en') candidates.push('en-US');
        candidates.push(requestedLang + '-' + requestedLang.toUpperCase());
    } else if (requestedLang && requestedLang.indexOf('-') !== -1) {
        candidates.push(requestedLang.split('-')[0]);
    }
    candidates.push('en-US');
    for (let i = 0; i < candidates.length; i++) {
        const code = candidates[i];
        const filePath = path.join(__dirname, langFolder, code + '.js');
        if (fs.existsSync(filePath)) {
            return { code: code, filePath: filePath };
        }
    }
    return {
        code: 'en-US',
        filePath: path.join(__dirname, langFolder, 'en-US.js')
    };
}

function helpDetailFrom(source, keys) {
    if (typeof source === 'function') return source(keys) || '';
    if (typeof source === 'string') return source;
    return '';
}

function detectLang(systemLang, keyb){
    const resolved = resolveLangFile(systemLang);
    lang = resolved.code;
    pathToFile = resolved.filePath;
    let langFile;
    function loadPo(filePath) {
        // Fresh copy so prior client merges do not stick on the cached module.
        try { delete require.cache[require.resolve(filePath)]; } catch (e) { /* ignore */ }
        return require(filePath);
    }
    if (resolved.code !== systemLang) {
        console.log('[AquGrim:i18n] Locale "' + systemLang + '" → using "' + resolved.code + '"');
    }
    langFile = loadPo(pathToFile);

    const platformDialog = langFile.dialogMessages;
    const platformHelpDetail = platformDialog ? platformDialog.helpDetail : undefined;
    const platformHelpExtra = platformDialog ? platformDialog.helpDetailExtra : undefined;

    exports.strings = langFile;

    // Apply the client catalog before materializing helpDetail.
    if (pendingClientCatalog) {
        applyClientCatalog(langFile, pendingClientCatalog);
    }

    // Platform helpDetail + client helpDetailExtra (appended after merge).
    if (langFile.dialogMessages) {
        const keys = _displayKeybinds(keyb);
        let detail = helpDetailFrom(platformHelpDetail, keys);
        const extra = langFile.dialogMessages.helpDetailExtra || platformHelpExtra;
        if (typeof extra === 'function') {
            const extraText = extra(keys);
            if (extraText) detail = detail + (detail ? '\n\n' : '') + extraText;
        } else if (typeof extra === 'string' && extra) {
            detail = detail + (detail ? '\n\n' : '') + extra;
        }
        langFile.dialogMessages.helpDetail = detail;
    }

    return lang;
}

exports.detectLang = detectLang;
exports.mergeClientLocales = mergeClientLocales;
exports.getLang = function () { return lang; };
