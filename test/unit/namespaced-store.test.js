const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createNamespacedStore,
  createClientStore,
  resolveStoreFileName,
  resolveStorePath
} = require('../../res/platform/storage/namespaced-store.js');

test('the client stores keep their exact legacy filenames with no manifest aliases', () => {
  const namespaces = ['options', 'hotkeys', 'login', 'sets', 'spammer', 'bots', 'botManager', 'auto-attack'];
  namespaces.forEach(function (ns) {
    assert.strictEqual(resolveStoreFileName('grimlite-parity', ns), 'aquagrim.grimlite-parity.' + ns + '.json');
    // A legacy caller passing an alias map cannot rename the file.
    assert.strictEqual(
      resolveStoreFileName('grimlite-parity', ns, { [ns]: 'renamed.json' }),
      'aquagrim.grimlite-parity.' + ns + '.json'
    );
  });
  assert.strictEqual(resolveStoreFileName('other-client', 'meta'), 'aquagrim.other-client.meta.json');
  assert.strictEqual(
    resolveStorePath('/data', 'grimlite-parity', 'options'),
    path.join('/data', 'aquagrim.grimlite-parity.options.json')
  );
});

test('namespaced store read/write/readOrCreate bind to the resolved legacy path', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'aquagrim-ns-store-'));
  try {
    const client = createClientStore({
      appDataDirectory: directory,
      clientId: 'grimlite-parity'
    });
    assert.strictEqual(
      client.resolveStorePath('options'),
      path.join(directory, 'aquagrim.grimlite-parity.options.json')
    );
    const options = client.getStore('options');
    assert.deepStrictEqual(
      options.readOrCreate(function () {
        return { version: 1, items: [] };
      }),
      { version: 1, items: [] }
    );
    assert.deepStrictEqual(options.read(), { version: 1, items: [] });
    options.write({ version: 2, items: ['daily'] });
    assert.deepStrictEqual(options.read(), { version: 2, items: ['daily'] });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.grimlite-parity.options.json')));

    // The legacy pluginId option name still maps to the same client id.
    const legacyShape = createNamespacedStore({
      appDataDirectory: directory,
      pluginId: 'grimlite-parity'
    });
    assert.strictEqual(
      legacyShape.resolveStorePath('hotkeys'),
      path.join(directory, 'aquagrim.grimlite-parity.hotkeys.json')
    );

    const other = createNamespacedStore({
      appDataDirectory: directory,
      clientId: 'other-client'
    });
    const meta = other.getStore('meta');
    meta.write({ ok: true });
    assert.ok(fs.existsSync(path.join(directory, 'aquagrim.other-client.meta.json')));
    assert.deepStrictEqual(meta.read(), { ok: true });
  } finally {
    fs.readdirSync(directory).forEach(function (name) {
      fs.unlinkSync(path.join(directory, name));
    });
    fs.rmdirSync(directory);
  }
});

test('createClientStore rejects missing appDataDirectory or clientId and empty namespaces', () => {
  assert.throws(function () {
    createClientStore({ clientId: 'x' });
  }, /appDataDirectory/);
  assert.throws(function () {
    createClientStore({ appDataDirectory: os.tmpdir() });
  }, /clientId/);
  assert.throws(function () {
    createClientStore({
      appDataDirectory: os.tmpdir(),
      clientId: 'x'
    }).getStore('');
  }, /namespace/);
});
