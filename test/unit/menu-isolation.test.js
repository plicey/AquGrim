const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { bootClient } = require('../helpers/client-context.js');

test('client menu contributors are read directly from the internal runtime', async () => {
  const booted = await bootClient();
  const contributors = booted.runtime.listMenus();
  assert.ok(contributors.length >= 1);
  const items = [];
  contributors.forEach(function (contributor) {
    const part = contributor({ labels: {}, keybinds: {} });
    assert.ok(Array.isArray(part));
    items.push.apply(items, part);
  });
  const labels = items.map(function (item) {
    return item.label;
  });
  ['Bot', 'Packets', 'Options', 'Maid', 'About', 'Client'].forEach(function (label) {
    assert.ok(labels.indexOf(label) !== -1, 'missing client menu ' + label);
  });
  // No companion/Useful Pages contributor is registered.
  assert.strictEqual(labels.indexOf('Features'), -1);
  assert.strictEqual(labels.indexOf('Useful Pages'), -1);
  assert.strictEqual(labels.indexOf('Game'), -1);
});

test('menu.js renders client contributors without a registry or Useful Pages providers', () => {
  const menuSrc = fs.readFileSync(path.join(__dirname, '../../res/windows/menu.js'), 'utf8');
  assert.ok(menuSrc.indexOf('platformAquaStarMenu') !== -1);
  assert.ok(menuSrc.indexOf('clientContributorMenus') !== -1);
  assert.ok(menuSrc.indexOf('runtime.listMenus') !== -1);
  assert.strictEqual(menuSrc.indexOf('menuRegistry'), -1);
  assert.strictEqual(menuSrc.indexOf('hasAppUsefulPages'), -1);
  assert.strictEqual(menuSrc.indexOf('hasGameMenuPages'), -1);
  assert.strictEqual(menuSrc.indexOf('usefulPagesFromDescriptor'), -1);
  assert.strictEqual(menuSrc.indexOf('gamePagesFromDescriptor'), -1);
  assert.strictEqual(fs.existsSync(path.join(__dirname, '../../res/platform/menu-registry.js')), false);
});
