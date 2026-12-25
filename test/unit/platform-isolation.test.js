// Isolation boundary for the integrated app: the generic shell (main.js, res/, shared scripts)
// names no game, and only src/app/index.js may import the AquGrim client module.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '../..');
const { REMOVED_FILES, REMOVED_MODULE_RE, REMOVED_REQUIRE_RE } = require('../helpers/removed-plugin-machinery.js');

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
const CLIENT_IDENTITY = /grimlite-parity/i;

// The shell isolation scan and the production-import scan use one walker, with their roots
// and vendored/generated exclusions declared side by side here.
const SHELL_SCAN = {
  entries: [
    'main.js',
    'scripts/make-locale-templates.js',
    'scripts/verify-staging.js',
    'scripts/smoke-plugins.js',
    'res'
  ],
  excludeDirs: ['res/ruffle'],
  extensions: /\.(js|html|css|json)$/
};

const PRODUCTION_SCAN = {
  entries: ['main.js', 'res', 'scripts', 'src'],
  excludeDirs: ['res/ruffle', 'scripts/mugetsu', 'src/client/scripts'],
  extensions: /\.(js|cjs)$/
};

function collectFiles(rootDir, scan) {
  const base = rootDir || root;
  const excluded = new Set(scan.excludeDirs || []);
  const files = [];

  function visit(relative) {
    const full = path.join(base, relative);
    if (!fs.existsSync(full)) return;
    if (fs.statSync(full).isDirectory()) {
      fs.readdirSync(full, { withFileTypes: true }).forEach(function (entry) {
        const child = relative + '/' + entry.name;
        if (entry.isDirectory()) {
          if (!excluded.has(child)) visit(child);
        } else if (scan.extensions.test(entry.name)) {
          files.push(path.join(base, child));
        }
      });
    } else if (scan.extensions.test(path.basename(full))) {
      files.push(full);
    }
  }

  (scan.entries || []).forEach(visit);
  return files;
}

function shellFiles(rootDir) {
  return collectFiles(rootDir, SHELL_SCAN);
}

function scanLines(entries, pattern, prepareLine) {
  const offenders = [];
  entries.forEach(function (entry) {
    String(entry.source || '')
      .split(/\r?\n/)
      .forEach(function (line, i) {
        const candidate = prepareLine ? prepareLine(line) : line;
        if (pattern.test(candidate)) {
          offenders.push((entry.file || 'synthetic') + ':' + (i + 1) + ': ' + line.trim().slice(0, 100));
        }
      });
  });
  return offenders;
}

function scanGameNames(entries) {
  return scanLines(entries, GAME_SPECIFIC, function (line) {
    return line.replace(LEGACY_COMPATIBILITY, '');
  });
}

function scanClientIdentities(entries) {
  return scanLines(entries, CLIENT_IDENTITY);
}

function productionJsFiles(rootDir) {
  return collectFiles(rootDir, PRODUCTION_SCAN);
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

test('isolation scans keep their configured roots and excluded directories', () => {
  const relativePaths = function (files) {
    return files.map(function (file) {
      return path.relative(root, file).replace(/\\/g, '/');
    });
  };

  const shell = relativePaths(shellFiles(root));
  [
    'main.js',
    'scripts/make-locale-templates.js',
    'scripts/verify-staging.js',
    'scripts/smoke-plugins.js',
    'res/locale.js'
  ].forEach(function (file) {
    assert.ok(shell.indexOf(file) !== -1, file + ' must stay in the shell scan');
  });
  assert.strictEqual(
    shell.some(function (file) {
      return file.indexOf('res/ruffle/') === 0;
    }),
    false,
    'vendored Ruffle sources are excluded from shell scanning'
  );

  const production = relativePaths(productionJsFiles(root));
  ['main.js', 'res/locale.js', 'src/app/index.js'].forEach(function (file) {
    assert.ok(production.indexOf(file) !== -1, file + ' must stay in the production scan');
  });
  ['res/ruffle/', 'scripts/mugetsu/', 'src/client/scripts/'].forEach(function (prefix) {
    assert.strictEqual(
      production.some(function (file) {
        return file.indexOf(prefix) === 0;
      }),
      false,
      prefix + ' must stay excluded from production scanning'
    );
  });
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

test('the generic shell names no client identity', () => {
  const entries = shellFiles(root).map(function (file) {
    return { file: path.relative(root, file), source: fs.readFileSync(file, 'utf8') };
  });
  const offenders = scanClientIdentities(entries);
  assert.deepStrictEqual(offenders, [], 'client identity leaked into the shell:\n' + offenders.join('\n'));
  assert.deepStrictEqual(
    scanClientIdentities([{ file: 'injected.js', source: "const id = 'grimlite-parity';\n" }]),
    ["injected.js:1: const id = 'grimlite-parity';"],
    'an injected client identity must be caught'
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
  assert.strictEqual(REMOVED_MODULE_RE.test(src), false);
});

test('plugins/ and all plugin machinery files are gone', () => {
  assert.strictEqual(fs.existsSync(path.join(root, 'plugins')), false, 'plugins/ directory must be removed');
  REMOVED_FILES.forEach(function (rel) {
    assert.strictEqual(fs.existsSync(path.join(root, rel)), false, rel + ' must be removed');
  });
});

test('production code requires no removed plugin module', () => {
  const offenders = [];
  productionJsFiles(root).forEach(function (file) {
    const source = fs.readFileSync(file, 'utf8');
    if (REMOVED_REQUIRE_RE.test(source)) offenders.push(path.relative(root, file));
  });
  assert.deepStrictEqual(offenders, []);
});
