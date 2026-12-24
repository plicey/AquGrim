const assert = require('assert');
const fs = require('fs');
const path = require('path');
const menuRegistry = require('../../res/platform/menu-registry.js');

test('menu registry clears previous plugin pages on adopt', () => {
  menuRegistry.clear();
  menuRegistry.adoptHostState({
    menus: [],
    menuProviders: {
      appUsefulPages: function () {
        return [{ label: 'Docs', url: 'https://example.com/docs', openMode: 'in-place' }];
      }
    }
  });
  assert.strictEqual(menuRegistry.getAppUsefulPages({})[0].label, 'Docs');

  menuRegistry.adoptHostState({
    menus: [
      function () {
        return [{ label: 'Example', submenu: [] }];
      }
    ],
    menuProviders: {
      appUsefulPages: function () {
        return [{ label: 'GitHub', url: 'https://github.com/plicey/AquGrim', openMode: 'in-place' }];
      },
      gameMenuPages: function () {
        return [{ label: 'Releases', url: 'https://github.com/plicey/AquGrim/releases', openMode: 'new-window' }];
      }
    }
  });
  assert.strictEqual(menuRegistry.getAppUsefulPages({})[0].label, 'GitHub');
  assert.ok(menuRegistry.getAppUsefulPages({})[0].label !== 'Docs');
  assert.strictEqual(menuRegistry.getGameMenuPages({})[0].label, 'Releases');
  assert.strictEqual(menuRegistry.getContributors().length, 1);
  menuRegistry.clear();
});

test('menu.js builds pages from the menu registry and keeps the platform contribution', () => {
  const menuSrc = fs.readFileSync(path.join(__dirname, '../../res/windows/menu.js'), 'utf8');
  assert.ok(menuSrc.indexOf('platformAquaStarMenu') !== -1);
  assert.ok(menuSrc.indexOf('pluginContributorMenus') !== -1);
  assert.ok(menuSrc.indexOf('menuRegistry.hasAppUsefulPages') !== -1);
  assert.ok(menuSrc.indexOf('menuRegistry.hasGameMenuPages') !== -1);
});
