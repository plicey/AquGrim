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

test('custom-game.swf wins over the legacy alias and removeAll removes both names', () => {
  const ctx = setup();
  try {
    const legacy = path.join(ctx.appDataDirectory, 'aqlite_old.swf');
    const managed = path.join(ctx.appDataDirectory, 'custom-game.swf');
    fs.writeFileSync(legacy, 'legacy');
    fs.writeFileSync(managed, 'managed');
    assert.strictEqual(ctx.swf.activePath(), managed);
    assert.ok(ctx.swf.names().indexOf('aqlite_old.swf') !== -1, 'legacy alias stays accepted');
    assert.strictEqual(typeof ctx.swf.setAliases, 'undefined', 'manifest aliases are gone');

    fs.unlinkSync(managed);
    assert.strictEqual(ctx.swf.activePath(), legacy, 'legacy alias is searched after the managed name');

    fs.writeFileSync(managed, 'managed');
    ctx.swf.removeAll();
    assert.strictEqual(fs.existsSync(managed), false);
    assert.strictEqual(fs.existsSync(legacy), false);
    assert.strictEqual(ctx.swf.activePath(), null);
  } finally {
    fs.rmSync(ctx.root, { recursive: true, force: true });
  }
});
