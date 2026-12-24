const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');

// Everything that is the platform's: the entry point, res/, and the build tooling that
// serves every plugin. Vendored code (the Ruffle player) is not ours to police.
function platformFiles() {
  const files = [path.join(root, 'main.js'), path.join(root, 'scripts', 'make-locale-templates.js')];
  (function walk(dir) {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full === path.join(root, 'res', 'ruffle')) return;
        walk(full);
      } else if (/\.(js|html|css|json)$/.test(entry.name)) {
        files.push(full);
      }
    });
  })(path.join(root, 'res'));
  return files;
}

// Names of the bundled game and of what only it does. If one of these shows up in platform
// code, the platform has started to know a game again: it belongs in that game's plugin.
const GAME_SPECIFIC = new RegExp(
  [
    'aqw',
    'adventure[ -]?quest',
    'aq\\.com',
    'artix',
    'dragon ?fable',
    'aqlite',
    'charpage',
    'char page',
    'wikidot',
    'wikiview',
    'reminders?\\b',
    'to-?do\\b',
    'inventory',
    'strategy',
    'spider',
    'loader[0-9]'
  ].join('|'),
  'i'
);

test('the platform (main.js, res/, shared build tooling) names no game, host or feature of a plugin', () => {
  const offenders = [];
  // The legacy custom-SWF filename is a data-compatibility constant, not game logic.
  const LEGACY_COMPATIBILITY = /aqlite_old\.swf/g;
  platformFiles().forEach(function (file) {
    fs.readFileSync(file, 'utf8')
      .split(/\r?\n/)
      .forEach(function (line, i) {
        if (GAME_SPECIFIC.test(line.replace(LEGACY_COMPATIBILITY, ''))) {
          offenders.push(path.relative(root, file) + ':' + (i + 1) + ': ' + line.trim().slice(0, 100));
        }
      });
  });
  assert.deepStrictEqual(offenders, [], 'game-specific code leaked into the platform:\n' + offenders.join('\n'));
});

test('the platform never requires a plugin by path or id', () => {
  const offenders = [];
  platformFiles()
    .filter(function (f) {
      return /\.js$/.test(f);
    })
    .forEach(function (file) {
      const src = fs.readFileSync(file, 'utf8');
      // Plugins are discovered from the plugins directory; nothing may require one directly.
      if (/require\([^)]*plugins\/[a-z-]+\//.test(src)) offenders.push(path.relative(root, file));
    });
  assert.deepStrictEqual(offenders, []);
});

test('the bundled game plugin is the default because its manifest says so, not by name', () => {
  const platform = require('../../res/platform');
  const discovered = platform.discoverPlugins({
    bundledDir: path.join(root, 'plugins'),
    appVersion: '1.12.2'
  });
  // Exactly one bundled plugin may claim to be the default.
  const claimants = discovered.plugins.filter(function (p) {
    return p.source === 'bundled' && p.manifest.bundledDefault === true;
  });
  assert.strictEqual(claimants.length, 1);
  const chosen = platform.pickBundledDefault(discovered.plugins);
  assert.ok(chosen && chosen.manifest.id === claimants[0].manifest.id);
});

function fakePlugin(id, source, extra) {
  return { source: source, root: '/x/' + id, manifest: Object.assign({ id: id }, extra || {}) };
}

test('plugin selection: the bundled default wins unless another plugin is requested', () => {
  const loader = require('../../res/platform/plugin-loader.js');
  const game = fakePlugin('some-game', 'bundled', { bundledDefault: true });
  const other = fakePlugin('other-game', 'bundled');
  const local = fakePlugin('my-local', 'local');
  const all = [other, local, game];

  const choice = loader.selectPlugin(all, { activePluginId: 'other-game' });
  assert.strictEqual(choice.selected, game, 'old activePluginId must be ignored');
  const safe = loader.selectPlugin(all, { activePluginId: 'my-local' }, { safeMode: true });
  assert.strictEqual(safe.selected, game, 'old safe mode must still pick the bundled default');
  assert.strictEqual(
    safe.plugins.some(function (p) {
      return p.source !== 'bundled';
    }),
    false,
    'local plugins are never selectable'
  );
});

test('a local plugin can never become the bundled default', () => {
  const loader = require('../../res/platform/plugin-loader.js');
  const imposter = fakePlugin('imposter', 'local', { bundledDefault: true });
  assert.strictEqual(loader.pickBundledDefault([imposter]), null);
});
