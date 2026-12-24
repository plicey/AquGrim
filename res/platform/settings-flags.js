// Lightweight aquagrim.json read for the plugin boot path (no Electron UI).
const fs = require('fs');

function readSettingsObject(candidates) {
    const list = Array.isArray(candidates) ? candidates : [candidates];
    for (let i = 0; i < list.length; i++) {
        const filePath = list[i];
        if (!filePath || !fs.existsSync(filePath)) continue;
        try {
            const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
            if (parsed && typeof parsed === 'object') return parsed;
        } catch (e) {
            console.log('[AquGrim:plugins] Could not parse ' + filePath + ': ' + e.message);
        }
    }
    return {};
}

module.exports = {
    readSettingsObject: readSettingsObject
};
