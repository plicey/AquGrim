// Isolation boundary for the integrated app: the generic shell (main.js, res/, shared scripts)
// names no game, and only src/app/index.js may import the AquGrim client module.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');

// Names of the bundled game and of what only it does. If one of these shows up in shell
// code, the shell has started to know a game again; that belongs in src/client.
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

// The legacy custom-SWF filename is a data-compatibility constant, not game logic.
const LEGACY_COMPATIBILITY = /aqlite_old\.swf/g;

function shellFiles(rootDir) {
  const base = rootDir || root;
  const files = [
    path.join(base, 'main.js'),
    path.join(base, 'scripts', 'make-locale-templates.js'),
    path.join(base, 'scripts', 'verify-staging.js'),
    path.join(base, 'scripts', 'smoke-plugins.js')
  ];
  (function walk(dir) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir, { withFileTypes: true }).forEach(function (entry) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (full === path.join(base, 'res', 'ruffle')) return;
        walk(full);
      } else if (/\.(js|html|css|json)$/.test(entry.name)) {
        files.push(full);
      }
    });
  })(path.join(base, 'res'));
  return files.filter(function (file) {
    return fs.existsSync(file);
  });
}

function scanGameNames(entries) {
  const offenders = [];
  entries.forEach(function (entry) {
    String(entry.source || '')
      .split(/\r?\n/)
      .forEach(function (line, i) {
        if (GAME_SPECIFIC.test(line.replace(LEGACY_COMPATIBILITY, ''))) {
          offenders.push((entry.file || 'synthetic') + ':' + (i + 1) + ': ' + line.trim().slice(0, 100));
        }
      });
  });
  return offenders;
}

function productionJsFiles(rootDir) {
  const base = rootDir || root;
  const files = [path.join(base, 'main.js')];
  ['res', 'scripts', 'src'].forEach(function (top) {
    const dir = path.join(base, top);
    if (!fs.existsSync(dir)) return;
    (function walk(current) {
      fs.readdirSync(current, { withFileTypes: true }).forEach(function (entry) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'ruffle' || entry.name === 'mugetsu' || (entry.name === 'scripts' && top === 'src')) {
            // src/client/scripts holds client helper scripts, not production shell imports.
            if (top === 'src' && entry.name === 'scripts') {
              const rel = path.relative(base, full).replace(/\\/g, '/');
              if (rel === 'src/client/scripts') return;
            }
            if (entry.name === 'ruffle' || entry.name === 'mugetsu') return;
          }
          walk(full);
        } else if (/\.(js|cjs)$/.test(entry.name)) {
          files.push(full);
        }
      });
    })(dir);
  });
  return files.filter(function (file) {
    return fs.existsSync(file);
  });
}

function findDirectClientImports(relativePath, source, rootDir) {
  const base = rootDir || root;
  const normalized = relativePath.replace(/\\/g, '/');
  const fileAbs = path.join(base, normalized);
  const clientRoot = path.join(base, 'src', 'client');
  const violations = [];
  const re = /require\(\s*(['"])([^'"]+)\1\s*\)/g;
  let match;
  while ((match = re.exec(String(source || ''))) !== null) {
    const spec = match[2];
    if (spec.charAt(0) !== '.' && spec.charAt(0) !== '/') continue;
    const resolved = path.resolve(path.dirname(fileAbs), spec);
    const inClient = resolved === clientRoot || resolved.indexOf(clientRoot + path.sep) === 0;
    if (!inClient) continue;
    if (normalized === 'src/app/index.js') continue;
    violations.push(normalized + ' requires ' + spec);
  }
  return violations;
}

function scanDirectClientImports(rootDir) {
  const base = rootDir || root;
  const violations = [];
  productionJsFiles(base).forEach(function (file) {
    const relative = path.relative(base, file).replace(/\\/g, '/');
    if (relative.indexOf('src/client/') === 0) return;
    const source = fs.readFileSync(file, 'utf8');
    violations.push.apply(violations, findDirectClientImports(relative, source, base));
  });
  return violations;
}

test('the generic shell names no game, host or companion feature', () => {
  const entries = shellFiles(root).map(function (file) {
    return { file: path.relative(root, file), source: fs.readFileSync(file, 'utf8') };
  });
  const offenders = scanGameNames(entries);
  assert.deepStrictEqual(offenders, [], 'game-specific code leaked into the shell:\n' + offenders.join('\n'));
});

test('the generic shell scanner still catches injected game names, with the legacy SWF exception', () => {
  assert.deepStrictEqual(
    scanGameNames([{ file: 'injected.js', source: "const url = 'https://game.aq.com/game/';\n" }]),
    ["injected.js:1: const url = 'https://game.aq.com/game/';"],
    'an injected game host must be reported'
  );
  assert.deepStrictEqual(
    scanGameNames([{ file: 'injected.js', source: "const legacy = 'aqlite_old.swf';\n" }]),
    [],
    'the legacy data-compatibility filename stays allowed'
  );
});

test('only src/app/index.js imports the client module among production code', () => {
  const violations = scanDirectClientImports(root);
  assert.deepStrictEqual(
    violations,
    [],
    'client imports leaked outside the composition root:\n' + violations.join('\n')
  );
});

test('the direct-client-import scanner catches injected imports but allows the composition root', () => {
  assert.deepStrictEqual(
    findDirectClientImports('src/app/context.js', "const client = require('../client/main.js');\n"),
    ['src/app/context.js requires ../client/main.js']
  );
  assert.deepStrictEqual(findDirectClientImports('res/platform/helper.js', "require('../../src/client/main.js');\n"), [
    'res/platform/helper.js requires ../../src/client/main.js'
  ]);
  assert.deepStrictEqual(findDirectClientImports('scripts/helper.js', "require('../src/client/main.js');\n"), [
    'scripts/helper.js requires ../src/client/main.js'
  ]);
  assert.deepStrictEqual(findDirectClientImports('src/app/index.js', "require('../client/main.js');\n"), []);
});

test('the main entry requires the composition root for app wiring and no removed plugin module', () => {
  const src = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  assert.ok(src.indexOf("require('./src/app')") !== -1);
  assert.strictEqual(src.indexOf('src/client'), -1);
  const removed =
    /plugin-loader|plugin-host|plugin-runtime|manifest-schema|settings-flags|settings-resolve|menu-registry|preload-bridge|preload-sandbox-template/;
  assert.strictEqual(removed.test(src), false);
});

test('plugins/ and all plugin machinery files are gone', () => {
  assert.strictEqual(fs.existsSync(path.join(root, 'plugins')), false, 'plugins/ directory must be removed');
  [
    'res/platform/plugin-loader.js',
    'res/platform/plugin-host.js',
    'res/platform/plugin-runtime.js',
    'res/platform/manifest-schema.js',
    'res/platform/settings-flags.js',
    'res/platform/settings-resolve.js',
    'res/platform/menu-registry.js',
    'res/platform/preload-bridge.js',
    'res/platform/preload-sandbox-template.js',
    'res/platform/settings-registry.js',
    'res/platform/helper-process.js',
    'res/platform/legacy-channels.js'
  ].forEach(function (rel) {
    assert.strictEqual(fs.existsSync(path.join(root, rel)), false, rel + ' must be removed');
  });
});

test('production code requires no removed plugin module', () => {
  const offenders = [];
  const removed =
    /require\(\s*['"][^'"]*(?:plugin-loader|plugin-host|plugin-runtime|manifest-schema|settings-flags|settings-resolve|menu-registry|preload-bridge|preload-sandbox-template)[^'"]*['"]\s*\)/;
  productionJsFiles(root).forEach(function (file) {
    const source = fs.readFileSync(file, 'utf8');
    if (removed.test(source)) offenders.push(path.relative(root, file));
  });
  assert.deepStrictEqual(offenders, []);
});

module.exports = {
  GAME_SPECIFIC: GAME_SPECIFIC,
  shellFiles: shellFiles,
  scanGameNames: scanGameNames,
  productionJsFiles: productionJsFiles,
  findDirectClientImports: findDirectClientImports,
  scanDirectClientImports: scanDirectClientImports
};
