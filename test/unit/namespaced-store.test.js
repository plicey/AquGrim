const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createNamespacedStore, resolveStoreFileName } = require('../../res/platform/storage/namespaced-store.js');

test('a plugin keeps permanent legacy filenames by declaring storeAliases in its manifest', () => {
  // The platform no longer knows any plugin: aliases come from the manifest the loader reads.
  const manifest = {
    id: 'legacy-plugin',
    storeAliases: {
      notes: 'aquagrim_notes.json',
      presets: 'aquagrim_presets.json'
    }
  };
  const aliases = manifest.storeAliases;
  assert.strictEqual(resolveStoreFileName(manifest.id, 'notes', aliases), 'aquagrim_notes.json');
  assert.strictEqual(resolveStoreFileName(manifest.id, 'presets', aliases), 'aquagrim_presets.json');
  // Names it did not alias still get the namespaced file.
  assert.strictEqual(resolveStoreFileName(manifest.id, 'meta', aliases), 'aquagrim.' + manifest.id + '.meta.json');
});

test('without aliases every plugin uses aquagrim.<pluginId>.<ns>.json (no plugin is special)', () => {
  assert.strictEqual(resolveStoreFileName('other-game-lite', 'notes'), 'aquagrim.other-game-lite.notes.json');
  assert.strictEqual(resolveStoreFileName('another-plugin', 'presets'), 'aquagrim.another-plugin.presets.json');
});

test('the AquGrim client stores keep their exact legacy filenames', () => {
  const namespaces = ['options', 'hotkeys', 'login', 'sets', 'spammer', 'bots', 'botManager', 'auto-attack'];
  namespaces.forEach(function (ns) {
    assert.strictEqual(resolveStoreFileName('grimlite-parity', ns), 'aquagrim.grimlite-parity.' + ns + '.json');
  });
});

test('explicit aliases override permanent and default filenames', () => {
  assert.strictEqual(
    resolveStoreFileName('legacy-plugin', 'notes', {
      notes: 'custom_notes.json'
    }),
    'custom_notes.json'
  );
  assert.strictEqual(resolveStoreFileName('other-plugin', 'prefs', { prefs: 'prefs.json' }), 'prefs.json');
});

test('namespaced store read/write/readOrCreate bind to resolved path', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aquagrim-ns-store-'));
  try {
    const legacy = createNamespacedStore({
      appDataDirectory: directory,
      pluginId: 'legacy-plugin',
      aliases: { notes: 'aquagrim_notes.json' }
    });
    assert.strictEqual(legacy.resolveStorePath('notes'), path.join(directory, 'aquagrim_notes.json'));

    const notes = legacy.getStore('notes');
    assert.deepStrictEqual(
      notes.readOrCreate(() => ({ version: 1, items: [] })),
      { version: 1, items: [] }
    );
    assert.deepStrictEqual(notes.read(), { version: 1, items: [] });
    notes.write({ version: 2, items: ['daily'] });
    assert.deepStrictEqual(notes.read(), { version: 2, items: ['daily'] });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim_notes.json')));

    const client = createNamespacedStore({
      appDataDirectory: directory,
      pluginId: 'grimlite-parity'
    });
    assert.strictEqual(
      client.resolveStorePath('options'),
      path.join(directory, 'aquagrim.grimlite-parity.options.json')
    );

    const other = createNamespacedStore({
      appDataDirectory: directory,
      pluginId: 'sample-plugin'
    });
    const meta = other.getStore('meta');
    meta.write({ ok: true });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.sample-plugin.meta.json')));
    assert.deepStrictEqual(meta.read(), { ok: true });
  } finally {
    fs.readdirSync(directory).forEach((name) => {
      fs.unlinkSync(path.join(directory, name));
    });
    fs.rmdirSync(directory);
  }
});

test('createNamespacedStore rejects missing appDataDirectory or pluginId', () => {
  assert.throws(function () {
    createNamespacedStore({ pluginId: 'x' });
  }, /appDataDirectory/);
  assert.throws(function () {
    createNamespacedStore({ appDataDirectory: os.tmpdir() });
  }, /pluginId/);
  assert.throws(function () {
    createNamespacedStore({
      appDataDirectory: os.tmpdir(),
      pluginId: 'x'
    }).getStore('');
  }, /namespace/);
});
