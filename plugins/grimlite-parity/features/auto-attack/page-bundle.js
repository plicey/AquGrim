// The game page's Auto Attack bundle: three plain scripts, in dependency order, injected as one.
// operators.js is UMD (the parser and the loop share it); loop.js is the rotation engine the
// strip's fallback also uses; page-agent.js is the page side that owns the timer and the session.
const fs = require('fs');
const path = require('path');

const FILES = ['operators.js', 'loop.js', 'page-agent.js'];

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
