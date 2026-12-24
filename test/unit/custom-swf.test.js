const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createCustomSwf } = require('../../res/customSwf.js');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aquagrim-custom-swf-'));
  const appDataDirectory = path.join(root, 'data');
  const appCurrentDirectory = path.join(root, 'portable');
  fs.mkdirSync(appDataDirectory);
  fs.mkdirSync(appCurrentDirectory);
  const toFileUrl = (file) => 'file://' + file.replace(/\\/g, '/');
  return {
    root,
    appDataDirectory,
    appCurrentDirectory,
    toFileUrl,
    swf: createCustomSwf({ appDataDirectory, appCurrentDirectory, toFileUrl })
  };
}

test('the legacy aqlite_old.swf override works with no manifest alias', () => {
  const ctx = setup();
  try {
    const legacy = path.join(ctx.appDataDirectory, 'aqlite_old.swf');
    fs.writeFileSync(legacy, 'legacy swf');
    assert.strictEqual(ctx.swf.activePath(), legacy);
    assert.strictEqual(ctx.swf.url(), ctx.toFileUrl(legacy));
    assert.ok(ctx.swf.names().indexOf('aqlite_old.swf') !== -1);
  } finally {
    fs.rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('aqlite_old.swf is accepted beside the app and is removed with the other override names', () => {
  const ctx = setup();
  try {
    const legacy = path.join(ctx.appCurrentDirectory, 'aqlite_old.swf');
    fs.writeFileSync(legacy, 'legacy swf');
    assert.strictEqual(ctx.swf.activePath(), legacy);
    ctx.swf.removeAll();
    assert.strictEqual(fs.existsSync(legacy), false);
  } finally {
    fs.rmSync(ctx.root, { recursive: true, force: true });
  }
});

test('custom-game.swf wins over the legacy alias and manifest aliases are additive', () => {
  const ctx = setup();
  try {
    const legacy = path.join(ctx.appDataDirectory, 'aqlite_old.swf');
    const managed = path.join(ctx.appDataDirectory, 'custom-game.swf');
    const extra = path.join(ctx.appDataDirectory, 'older-name.swf');
    fs.writeFileSync(legacy, 'legacy');
    fs.writeFileSync(managed, 'managed');
    assert.strictEqual(ctx.swf.activePath(), managed);

    ctx.swf.setAliases(['older-name.swf']);
    assert.ok(ctx.swf.names().indexOf('aqlite_old.swf') !== -1, 'legacy alias stays accepted');
    assert.ok(ctx.swf.names().indexOf('older-name.swf') !== -1, 'declared alias is added');

    fs.unlinkSync(managed);
    assert.strictEqual(ctx.swf.activePath(), legacy, 'legacy alias is searched before additional aliases');
    fs.unlinkSync(legacy);
    fs.writeFileSync(extra, 'extra');
    assert.strictEqual(ctx.swf.activePath(), extra);

    ctx.swf.setAliases(undefined);
    assert.strictEqual(ctx.swf.activePath(), null);
    assert.ok(ctx.swf.names().indexOf('aqlite_old.swf') !== -1, 'clearing aliases never disables the legacy name');
  } finally {
    fs.rmSync(ctx.root, { recursive: true, force: true });
  }
});
