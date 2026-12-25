// Local SWF override: Settings → "Custom SWF File" lets the user run a SWF from disk instead
// of the client's primary game. The platform owns the feature and its neutral file name; the
// legacy aqlite_old.swf name users already placed stays accepted unconditionally.
//
// Lookup order: the managed AppData file first, then its aliases, then the same names next to
// the app (old portable installs). Installed builds may live under Program Files, where the
// working directory is not reliably writable, hence the AppData target for new files.

const fs = require('fs');
const path = require('path');

const GENERIC_NAME = 'custom-game.swf';
// Legacy name from older builds; keep existing files working unconditionally.
const LEGACY_ALIASES = ['aqlite_old.swf'];

function createCustomSwf(opts) {
    const appDataDirectory = opts.appDataDirectory;
    const appCurrentDirectory = opts.appCurrentDirectory;
    const toFileUrl = opts.toFileUrl;
    function names() { return [GENERIC_NAME].concat(LEGACY_ALIASES); }

    function candidates() {
        const list = [];
        names().forEach(function (name) { list.push(path.join(appDataDirectory, name)); });
        names().forEach(function (name) { list.push(path.join(appCurrentDirectory, name)); });
        return list;
    }

    return {
        GENERIC_NAME: GENERIC_NAME,
        /** Where Settings writes a newly chosen SWF. */
        managedPath: path.join(appDataDirectory, GENERIC_NAME),
        /** The file in effect, or null. */
        activePath: function () {
            const hit = candidates().filter(function (p) { return fs.existsSync(p); })[0];
            return hit || null;
        },
        url: function () {
            const active = this.activePath();
            return active ? toFileUrl(active) : '';
        },
        /** Remove every file that would count as the override (all names, both places). */
        removeAll: function () {
            candidates().forEach(function (p) {
                try { if (fs.existsSync(p)) fs.unlinkSync(p); }
                catch (e) { console.log('[AquGrim] Could not remove ' + p + ': ' + e.message); }
            });
        },
        names: names
    };
}

module.exports = {
    createCustomSwf: createCustomSwf,
    GENERIC_NAME: GENERIC_NAME,
    LEGACY_ALIASES: LEGACY_ALIASES
};
