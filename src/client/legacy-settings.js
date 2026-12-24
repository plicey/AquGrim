// Legacy AQW companion keybind ids that older aquagrim.json files may still carry. The app
// ignores them on read and never writes them; existing values stay on disk untouched. Companion
// option keys and removed plugin flags live in the shell's settings-merge compatibility policy.
module.exports = [
    'wiki',
    'account',
    'design',
    'charpage',
    'newAqw',
    'newTest',
    'dragon',
    'reminders',
    'todo',
    'inventory',
    'strategy',
    'cpSshot',
    'studio'
];
