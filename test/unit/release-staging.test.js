const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { verifyStaging, RUNTIME_ENTRIES } = require('../../scripts/verify-staging.js');

test('release staging copies the runtime tree, the client source and the plugin shim', () => {
  const buildScript = fs.readFileSync(path.join(__dirname, '../../scripts/build-arch.sh'), 'utf8');
  const clientRoot = path.join(__dirname, '../../src/client');
  const bootstrapRoot = path.join(__dirname, '../../plugins/grimlite-parity');

  // build-arch.sh stages by an explicit list. Every entry the app reads at runtime must be on it
  // (plugins/ was missing once: the release started, found no game plugin and exited).
  const staged = (buildScript.match(/cp -r \\\n([\s\S]*?)"\$WORKDIR\/"/) || [])[1] || '';
  ['Icon', 'res', 'src', 'plugins', 'main.js', 'package.json', 'node_modules'].forEach((entry) => {
    assert.ok(staged.indexOf('"${ROOT}/' + entry + '"') !== -1, 'release staging must copy ' + entry);
  });
  assert.ok(buildScript.indexOf('verify-staging.js') !== -1, 'release staging must verify what it staged');
  assert.ok(buildScript.indexOf('FlashPlayer/') !== -1);
  ['main.js', 'assets/aqua-bridge.swf'].forEach((fileName) => {
    assert.ok(fs.existsSync(path.join(clientRoot, fileName)), fileName + ' must exist in src/client');
  });
  ['plugin.json', 'main.js'].forEach((fileName) => {
    assert.ok(fs.existsSync(path.join(bootstrapRoot, fileName)), fileName + ' must exist in the plugin shim');
  });
});

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'aquastar-staging-'));
}

test('verify-staging accepts the repository itself (the shape electron-builder --dir ships)', () => {
  assert.deepStrictEqual(verifyStaging(path.join(__dirname, '../..')), []);
});

test('verify-staging reports every runtime entry that is missing', () => {
  assert.ok(RUNTIME_ENTRIES.indexOf('src') !== -1, 'src must be a required runtime entry');
  const dir = tmpDir();
  try {
    const problems = verifyStaging(dir);
    RUNTIME_ENTRIES.forEach((entry) => {
      assert.ok(problems.indexOf("missing '" + entry + "'") !== -1, 'must report ' + entry);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verify-staging fails a staged app missing the relocated client source or bridge asset', () => {
  const root = path.join(__dirname, '../..');
  const dir = tmpDir();
  try {
    ['res', 'Icon', 'plugins', 'src'].forEach((name) =>
      fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true })
    );
    fs.mkdirSync(path.join(dir, 'FlashPlayer'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.copyFileSync(path.join(root, 'main.js'), path.join(dir, 'main.js'));
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    assert.deepStrictEqual(verifyStaging(dir), []);

    fs.rmSync(path.join(dir, 'src', 'client', 'main.js'));
    assert.ok(
      verifyStaging(dir).some((p) => p.indexOf("missing 'src/client/main.js'") !== -1),
      'a staged app without the relocated client entry must fail'
    );
    fs.copyFileSync(path.join(root, 'src', 'client', 'main.js'), path.join(dir, 'src', 'client', 'main.js'));

    fs.rmSync(path.join(dir, 'src', 'client', 'assets', 'aqua-bridge.swf'));
    assert.ok(
      verifyStaging(dir).some((p) => p.indexOf("missing 'src/client/assets/aqua-bridge.swf'") !== -1),
      'a staged app without the bridge asset must fail'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verify-staging fails a staged app that has no bundled game plugin (the release bug)', () => {
  const root = path.join(__dirname, '../..');
  const dir = tmpDir();
  try {
    // A staged folder as the old release built it: everything except plugins/ content.
    ['res', 'Icon', 'src'].forEach((name) =>
      fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true })
    );
    fs.mkdirSync(path.join(dir, 'FlashPlayer'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.mkdirSync(path.join(dir, 'plugins'));
    fs.copyFileSync(path.join(root, 'main.js'), path.join(dir, 'main.js'));
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));

    const problems = verifyStaging(dir);
    assert.ok(
      problems.some((p) => p.indexOf('no bundled plugin can be discovered') !== -1),
      problems.join('; ')
    );
    assert.ok(
      problems.some((p) => p.indexOf('no bundled default plugin') !== -1),
      problems.join('; ')
    );

    // Copy the real plugin back in: the same folder now passes.
    fs.cpSync(path.join(root, 'plugins'), path.join(dir, 'plugins'), { recursive: true });
    assert.deepStrictEqual(verifyStaging(dir), []);

    // A default plugin whose entry file is gone is caught too.
    fs.rmSync(path.join(dir, 'plugins', 'grimlite-parity', 'main.js'));
    assert.ok(verifyStaging(dir).some((p) => p.indexOf('default plugin main is missing') !== -1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
