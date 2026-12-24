// The game page's Auto Attack bundle: plain scripts, in dependency order, injected as one.
// auto-attack.js is the shared keep-off policy; auto-attack-contract.js and loader-surface.js
// are the read names, paths, arithmetic and loader table both hosts use; rotation-readiness.js
// is the readiness and plain-run policy shared with the Bot Manager; grammar.js is the rotation
// language; runner.js is the rotation engine shared with the strip's fallback; page-agent.js is
// the page side that owns the timer and the local bridge transport.
const fs = require('fs');
const path = require('path');

const FILES = [
    '../../bot/auto-attack.js',
    '../../bot/auto-attack-contract.js',
    '../../bot/rotation-readiness.js',
    '../../loader-surface.js',
    'grammar.js',
    'runner.js',
    'page-agent.js'
];

let cached = null;

/** The source the platform injects into the game page, or '' when a file is unreadable. */
function source() {
    if (cached !== null) return cached;
    try {
        cached = FILES.map(function (file) {
            return fs.readFileSync(path.join(__dirname, file), 'utf8');
        }).join('\n;\n');
    } catch (error) {
        cached = '';
    }
    return cached;
}

module.exports = {
    source: source,
    FILES: FILES
};
