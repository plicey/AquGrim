// Packaging, CI, tooling and docs contracts for the integrated AquGrim app (ticket #96).
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '../..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function walk(dir, extensions, out) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) return out;
  fs.readdirSync(full, { withFileTypes: true }).forEach((entry) => {
    const relative = path.join(dir, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      if (relative === 'res/ruffle') return;
      walk(relative, extensions, out);
    } else if (extensions.test(entry.name)) {
      out.push(relative);
    }
  });
  return out;
}

test('package scripts target the integrated layout and the old smoke/plugin script is gone', () => {
  assert.strictEqual(pkg.name, 'aquagrim');
  assert.strictEqual(pkg.productName, 'AquGrim');
  assert.strictEqual(pkg.build.appId, 'aquastar');
  assert.ok(!/companion|flash/i.test(pkg.description), 'description must not describe a companion or Flash launcher');
  assert.ok(!pkg.keywords.some((word) => /;$/.test(word)), 'keywords must not carry stray semicolons');
  ['aqw', 'aquagrim', 'aqlite', 'ruffle'].forEach((word) => {
    assert.ok(pkg.keywords.includes(word), 'keywords must include ' + word);
  });
  assert.strictEqual(pkg.scripts['smoke:client'], 'node scripts/smoke-client.js');
  assert.strictEqual(pkg.scripts['smoke:plugins'], undefined);
  assert.ok(!Object.keys(pkg.scripts).some((name) => /^web:/.test(name)), 'no web build scripts remain');
  assert.ok(pkg.scripts['test:ci'].indexOf('npm run smoke:client') !== -1, 'test:ci runs the client smoke');
  assert.ok(pkg.scripts.lint.indexOf('src') !== -1, 'lint covers src/');
  assert.ok(/\.cjs/.test(pkg.scripts.lint), 'lint covers .cjs files');
  assert.ok(pkg.scripts.format.indexOf('src') !== -1, 'format covers src/');
  assert.ok(pkg.scripts['format:check'].indexOf('src') !== -1, 'format:check covers src/');
  assert.ok(!fs.existsSync(path.join(root, 'scripts/smoke-plugins.js')));
  assert.ok(fs.existsSync(path.join(root, 'scripts/smoke-client.js')));
});

test('the client smoke script runs and reports under its new name', () => {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts/smoke-client.js')], {
    encoding: 'utf8',
    timeout: 30000
  });
  assert.strictEqual(result.status, 0, result.stderr + result.stdout);
  assert.ok(/smoke-client/.test(result.stdout), 'smoke output names smoke-client');
  assert.strictEqual(/smoke-plugins/.test(result.stdout + result.stderr), false);
});

test('removed plugin docs, web tooling and Pages workflows do not exist', () => {
  [
    'docs/PLUGINS.md',
    'docs/design/plugin-architecture.md',
    'docs/design',
    'plugins',
    '.github/workflows/pages.yml',
    'scripts/build-web.js',
    'scripts/serve-web.js'
  ].forEach((relative) => {
    assert.strictEqual(fs.existsSync(path.join(root, relative)), false, relative + ' must be gone');
  });
});

test('CI workflows run the client smoke and keep no plugin/PPAPI/web references', () => {
  const workflowDir = path.join(root, '.github/workflows');
  const names = fs.readdirSync(workflowDir).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(names.length > 0);
  names.forEach((name) => {
    const text = read(path.join('.github/workflows', name));
    assert.ok(
      !/PPAPI|pepflash|plugins\/|smoke:plugins|smoke-plugins|pages\.yml|GitHub Pages/i.test(text),
      name + ' carries stale packaging/plugin references'
    );
  });
  const testWorkflow = read('.github/workflows/test.yml');
  assert.ok(testWorkflow.indexOf('npm run smoke:client') !== -1, 'test workflow runs smoke:client');
  assert.ok(testWorkflow.indexOf('npm run lint') !== -1);
  assert.ok(testWorkflow.indexOf('npm run format:check') !== -1);
  const releaseWorkflow = read('.github/workflows/release.yml');
  assert.ok(releaseWorkflow.indexOf('scripts/build-arch.sh') !== -1);
});

test('source and scripts no longer reference the removed plugin, PPAPI or Electron 11 machinery', () => {
  const files = [
    'main.js',
    ...walk('res', /\.(js|html|css|json)$/, []),
    ...walk('scripts', /\.(js|cjs)$/, []),
    ...walk('src', /\.(js|cjs|html|md)$/, [])
  ];
  const stale =
    /Electron 11|PPAPI|PLUGINS\.md|plugin-architecture|smoke-plugins|smoke:plugins|plugins\/grimlite-parity|plugins', 'grimlite-parity/i;
  const offenders = [];
  files.forEach((relative) => {
    const text = read(relative);
    if (stale.test(text)) offenders.push(relative);
  });
  assert.deepStrictEqual(offenders, [], 'stale references remain in:\n' + offenders.join('\n'));
});

test('docs describe the integrated Electron 45 + Ruffle/Mugetsu app without plugin/companion guidance', () => {
  const docs = {};
  ['README.md', 'AGENTS.md', 'docs/FLASH_CHECKLIST.md', 'docs/mugetsu-web.md', 'src/client/README.md'].forEach(
    (name) => {
      docs[name] = read(name);
    }
  );
  const electronVersion = pkg.devDependencies.electron;
  const electronPattern = new RegExp(electronVersion.replace(/\./g, '\\.'));
  Object.entries(docs).forEach(([name, text]) => {
    assert.ok(electronPattern.test(text), name + ' must name Electron ' + electronVersion);
  });
  ['README.md', 'AGENTS.md', 'docs/FLASH_CHECKLIST.md', 'docs/mugetsu-web.md'].forEach((name) => {
    assert.ok(/Ruffle/.test(docs[name]) && /Mugetsu/.test(docs[name]), name + ' must describe Ruffle/Mugetsu');
  });
  assert.ok(/no PPAPI/i.test(docs['README.md'] + '\n' + docs['AGENTS.md']), 'docs state there is no PPAPI');
  assert.ok(docs['README.md'].indexOf('aquagrim.json') !== -1, 'README names the settings file');
  assert.ok(docs['README.md'].indexOf('aqlite_old.swf') !== -1, 'README names the legacy SWF override');
  assert.ok(docs['README.md'].indexOf('smoke:client') !== -1, 'README names the smoke command');
  assert.ok(docs['AGENTS.md'].indexOf('src/app/index.js') !== -1, 'AGENTS describes the composition root');
  assert.ok(docs['AGENTS.md'].indexOf('src/client') !== -1, 'AGENTS describes the client location');
  assert.ok(docs['AGENTS.md'].indexOf('plugin:grimlite-parity') !== -1, 'AGENTS records the IPC channel prefix');
  assert.ok(docs['AGENTS.md'].indexOf('aquagrim.grimlite-parity') !== -1, 'AGENTS records the legacy store prefix');
  assert.ok(docs['AGENTS.md'].indexOf('aqlite_old.swf') !== -1, 'AGENTS records the legacy override');
  assert.ok(docs['AGENTS.md'].indexOf('smoke:client') !== -1, 'AGENTS names the smoke command');
  assert.ok(
    docs['src/client/README.md'].indexOf('docs/PLUGINS.md') === -1,
    'client README no longer points at plugin docs'
  );
  assert.ok(docs['src/client/README.md'].indexOf('one active plugin') === -1);

  const forbidden =
    /PLUGINS\.md|plugin-architecture|smoke:plugins|smoke-plugins|Example Companion|active plugin|local plugin|permission gate|Char Page Studio|charpage|PPAPI Flash/i;
  Object.entries(docs).forEach(([name, text]) => {
    assert.ok(!forbidden.test(text), name + ' still carries stale plugin/companion guidance');
    assert.ok(!/Electron 11(?:\.5\.0)?\b/.test(text), name + ' still names Electron 11');
  });
});

test('the manual checklist covers the required integrated-app flows', () => {
  const checklist = read('docs/FLASH_CHECKLIST.md');
  const required = [
    [/boot/i, 'boot'],
    [/settings/i, 'settings'],
    [/restart/i, 'restart'],
    [/custom SWF/i, 'custom SWF'],
    [/custom URL/i, 'custom URL'],
    [/precedence|priority|wins over/i, 'custom URL precedence'],
    [/packet steering/i, 'packet steering'],
    [/keybind/i, 'keybinds'],
    [/reserved/i, 'reserved keys'],
    [/sniffer|bot manager/i, 'client windows'],
    [/language|locale/i, 'language/locale'],
    [/menus?/i, 'menus'],
    [/ruffle/i, 'Ruffle'],
    [/mugetsu/i, 'Mugetsu'],
    [/update/i, 'engine update']
  ];
  required.forEach(([pattern, label]) => {
    assert.ok(pattern.test(checklist), 'checklist must cover ' + label);
  });
});

test('ClientConfig.cfg lookup uses only the app data directory, not the removed plugin directory', () => {
  const presets = require('../../src/client/features/chrome/skill-presets.js');
  assert.deepStrictEqual(presets.candidateFiles('/appdata'), [path.join('/appdata', 'ClientConfig.cfg')]);
});
