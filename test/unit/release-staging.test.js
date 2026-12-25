const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { verifyStaging, RUNTIME_ENTRIES, REQUIRED_FILES } = require('../../scripts/verify-staging.js');

test('release staging copies the runtime tree and internal app/client entry files', () => {
  const buildScript = fs.readFileSync(path.join(__dirname, '../../scripts/build-arch.sh'), 'utf8');

  // build-arch.sh stages by an explicit list. Every entry the app reads at runtime must be on it.
  const staged = (buildScript.match(/cp -r \\\n([\s\S]*?)"\$WORKDIR\/"/) || [])[1] || '';
  RUNTIME_ENTRIES.filter((entry) => entry !== 'FlashPlayer').forEach((entry) => {
    assert.ok(staged.indexOf('"${ROOT}/' + entry + '"') !== -1, 'release staging must copy ' + entry);
  });
  assert.strictEqual(staged.indexOf('"${ROOT}/plugins"'), -1, 'release staging no longer copies plugins/');
  assert.ok(buildScript.indexOf('verify-staging.js') !== -1, 'release staging must verify what it staged');
  assert.ok(buildScript.indexOf('FlashPlayer/') !== -1);
  REQUIRED_FILES.forEach((fileName) => {
    assert.ok(fs.existsSync(path.join(__dirname, '../..', fileName)), fileName + ' must exist');
  });
  ['src/app/index.js', 'src/client/main.js', 'src/client/assets/aqua-bridge.swf'].forEach((file) => {
    assert.ok(REQUIRED_FILES.indexOf(file) !== -1, 'required files must include ' + file);
  });
  assert.ok(
    REQUIRED_FILES.some((file) => /^src\/client\/features\/.+\/.*\.html$/.test(file)),
    'required files must include at least one client feature page'
  );
  assert.strictEqual(RUNTIME_ENTRIES.indexOf('plugins'), -1, 'plugins/ is no longer a runtime entry');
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

test('verify-staging fails a staged app missing the internal runtime or client files', () => {
  const root = path.join(__dirname, '../..');
  const dir = tmpDir();
  try {
    ['res', 'Icon', 'src'].forEach((name) =>
      fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true })
    );
    fs.mkdirSync(path.join(dir, 'FlashPlayer'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.copyFileSync(path.join(root, 'main.js'), path.join(dir, 'main.js'));
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    assert.deepStrictEqual(verifyStaging(dir), []);

    REQUIRED_FILES.forEach((rel) => {
      const full = path.join(dir, rel);
      const saved = fs.readFileSync(full);
      fs.rmSync(full);
      assert.ok(
        verifyStaging(dir).some((p) => p.indexOf("missing '" + rel + "'") !== -1),
        'a staged app missing ' + rel + ' must fail'
      );
      fs.writeFileSync(full, saved);
    });

    fs.rmSync(path.join(dir, 'src'), { recursive: true, force: true });
    assert.ok(verifyStaging(dir).some((p) => p.indexOf("missing 'src'") !== -1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verify-staging CLI exits non-zero and names a missing runtime file', () => {
  const root = path.join(__dirname, '../..');
  const dir = tmpDir();
  try {
    ['res', 'Icon', 'src'].forEach((name) =>
      fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true })
    );
    fs.mkdirSync(path.join(dir, 'FlashPlayer'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.copyFileSync(path.join(root, 'main.js'), path.join(dir, 'main.js'));
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    fs.rmSync(path.join(dir, 'src', 'app', 'index.js'));

    const result = spawnSync(process.execPath, [path.join(root, 'scripts/verify-staging.js'), dir], {
      encoding: 'utf8'
    });
    assert.strictEqual(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stderr.indexOf("missing 'src/app/index.js'") !== -1, result.stderr);

    fs.writeFileSync(path.join(dir, 'src', 'app', 'index.js'), '');
    fs.rmSync(path.join(dir, 'src', 'client', 'assets', 'aqua-bridge.swf'));
    const second = spawnSync(process.execPath, [path.join(root, 'scripts/verify-staging.js'), dir], {
      encoding: 'utf8'
    });
    assert.strictEqual(second.status, 1, second.stdout + second.stderr);
    assert.ok(second.stderr.indexOf("missing 'src/client/assets/aqua-bridge.swf'") !== -1, second.stderr);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('verify-staging requires no plugins directory or manifest', () => {
  const root = path.join(__dirname, '../..');
  const dir = tmpDir();
  try {
    ['res', 'Icon', 'src'].forEach((name) =>
      fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true })
    );
    fs.mkdirSync(path.join(dir, 'FlashPlayer'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.copyFileSync(path.join(root, 'main.js'), path.join(dir, 'main.js'));
    fs.copyFileSync(path.join(root, 'package.json'), path.join(dir, 'package.json'));
    assert.strictEqual(fs.existsSync(path.join(dir, 'plugins')), false);
    assert.deepStrictEqual(verifyStaging(dir), []);
    fs.rmSync(path.join(dir, 'src', 'client', 'main.js'));
    assert.ok(verifyStaging(dir).some((p) => p.indexOf("missing 'src/client/main.js'") !== -1));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
