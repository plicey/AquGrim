// Legacy AQW companion keybinds and option keys that older aquagrim.json files may still
// carry. The app ignores them on read and never writes them; existing values stay on disk
// untouched. Removed plugin flags live in the shell's settings-merge compatibility policy.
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
    'studio',
    'localOrigin',
    'playerCharacter',
    'featurePlayerName',
    'autoSync',
    'liveLoaderUrl'
];
