const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const platform = require('../../res/platform');

const repoRoot = path.join(__dirname, '../..');

test('manifest schema accepts a valid manifest and rejects unknown permissions and path escapes', () => {
  const schema = platform.manifestSchema;
  const valid = schema.validateManifest(
    {
      id: 'probe-plugin',
      name: 'Probe',
      version: '1.0.0',
      apiVersion: 2,
      main: 'main.js',
      minAppVersion: '0.0.0'
    },
    { appVersion: '1.12.2' }
  );
  assert.strictEqual(valid.ok, true, (valid.errors || []).join('; '));

  const badPerm = schema.validateManifest(
    {
      id: 'bad-plugin',
      name: 'Bad',
      version: '1.0.0',
      apiVersion: 1,
      main: 'main.js',
      minAppVersion: '1.12.2',
      permissions: ['rootkit']
    },
    { appVersion: '1.12.2' }
  );
  assert.strictEqual(badPerm.ok, false);
  assert.ok(
    badPerm.errors.some(function (e) {
      return /Unknown permission/.test(e);
    })
  );

  const badMain = schema.validateManifest(
    {
      id: 'bad-plugin',
      name: 'Bad',
      version: '1.0.0',
      apiVersion: 1,
      main: '../escape.js',
      minAppVersion: '1.12.2'
    },
    { appVersion: '1.12.2' }
  );
  assert.strictEqual(badMain.ok, false);
  assert.ok(
    badMain.errors.some(function (e) {
      return /main must be a relative path/.test(e);
    })
  );
});

test('manifest schema requires fetchAllowlist when net-fetch is declared', () => {
  const result = platform.manifestSchema.validateManifest(
    {
      id: 'needs-allowlist',
      name: 'Needs',
      version: '1.0.0',
      apiVersion: 1,
      main: 'main.js',
      minAppVersion: '1.12.2',
      permissions: ['net-fetch']
    },
    { appVersion: '1.12.2' }
  );
  assert.strictEqual(result.ok, false);
  assert.ok(
    result.errors.some(function (e) {
      return /fetchAllowlist/.test(e);
    })
  );
});

test('discoverPlugins lists only the bundled client and ignores local-plugin settings', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aquastar-local-plugins-'));
  const localDir = path.join(tmp, 'plugins');
  const localPluginDir = path.join(localDir, 'local-probe');
  try {
    fs.mkdirSync(localPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(localPluginDir, 'plugin.json'),
      JSON.stringify({
        id: 'local-probe',
        name: 'Local probe',
        version: '1.0.0',
        apiVersion: 2,
        main: 'main.js',
        minAppVersion: '0.0.0'
      })
    );
    fs.writeFileSync(path.join(localPluginDir, 'main.js'), 'module.exports = {};');

    const discovered = platform.discoverPlugins({
      bundledDir: path.join(repoRoot, 'plugins'),
      localDir: localDir,
      enableLocalPlugins: true,
      allowLocalPluginOverride: true,
      trustedLocalPlugins: { 'local-probe': true },
      appVersion: '1.12.2',
      log: function () {}
    });
    assert.deepStrictEqual(discovered.errors, []);
    const ids = discovered.plugins.map(function (p) {
      return p.manifest.id;
    });
    assert.deepStrictEqual(ids, ['grimlite-parity']);
    assert.strictEqual(discovered.plugins[0].source, 'bundled');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('selection ignores old activePluginId, safe mode and local plugins', () => {
  const loader = require('../../res/platform/plugin-loader.js');
  function fakePlugin(id, source, extra) {
    return { source: source, root: '/x/' + id, manifest: Object.assign({ id: id }, extra || {}) };
  }
  const game = fakePlugin('grimlite-parity', 'bundled', { bundledDefault: true });
  const other = fakePlugin('other-game', 'bundled');
  const local = fakePlugin('my-local', 'local', { bundledDefault: true });
  const all = [other, local, game];

  const fallback = loader.selectPlugin(all, { activePluginId: 'other-game' });
  assert.strictEqual(fallback.selected, game, 'requested plugin id must be ignored');
  assert.strictEqual(fallback.bundledDefault, game);

  const oldSelection = loader.selectPlugin(all, { activePluginId: 'my-local' });
  assert.strictEqual(oldSelection.selected, game, 'local plugin must never be selected');

  const safeMode = loader.selectPlugin(all, { activePluginId: 'other-game' }, { safeMode: true });
  assert.strictEqual(safeMode.selected, game);

  const noDefault = loader.selectPlugin([local], { activePluginId: 'my-local' });
  assert.strictEqual(noDefault.selected, null);
});

test('activateSelected boots the bundled client despite old plugin flags and leaves local files untouched', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aquastar-boot-flags-'));
  const localDir = path.join(tmp, 'plugins');
  const localPluginDir = path.join(localDir, 'local-probe');
  const localFile = path.join(localPluginDir, 'main.js');
  const previousEnv = process.env.AQUASTAR_DISABLE_PLUGINS;
  try {
    fs.mkdirSync(localPluginDir, { recursive: true });
    fs.writeFileSync(
      path.join(localPluginDir, 'plugin.json'),
      JSON.stringify({
        id: 'local-probe',
        name: 'Local probe',
        version: '1.0.0',
        apiVersion: 2,
        main: 'main.js',
        minAppVersion: '0.0.0'
      })
    );
    fs.writeFileSync(localFile, 'global.__localProbeLoaded = true; module.exports = { activate: function () {} };');
    process.env.AQUASTAR_DISABLE_PLUGINS = '1';
    global.__localProbeLoaded = false;

    try {
      const activated = await platform.activateSelected({
        bundledDir: path.join(repoRoot, 'plugins'),
        localDir: localDir,
        enableLocalPlugins: true,
        allowLocalPluginOverride: true,
        safeMode: true,
        activePluginId: 'local-probe',
        trustedLocalPlugins: { 'local-probe': true },
        appVersion: '1.12.2',
        appDataDirectory: tmp,
        persistentAppDataDirectory: tmp,
        clearRequireCache: true,
        log: function () {},
        deps: {
          startGameOrigin: function () {
            return Promise.resolve('http://127.0.0.1:41234');
          },
          openFeatureWindow: function () {
            return {};
          }
        }
      });
      assert.ok(activated && activated.plugin);
      assert.strictEqual(activated.plugin.manifest.id, 'grimlite-parity');
      assert.strictEqual(global.__localProbeLoaded, false, 'local plugin must never load');
    } finally {
      delete global.__localProbeLoaded;
    }
    assert.strictEqual(
      fs.readFileSync(localFile, 'utf8'),
      'global.__localProbeLoaded = true; module.exports = { activate: function () {} };'
    );
  } finally {
    if (previousEnv === undefined) delete process.env.AQUASTAR_DISABLE_PLUGINS;
    else process.env.AQUASTAR_DISABLE_PLUGINS = previousEnv;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
