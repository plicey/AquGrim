const assert = require('assert');
const fs = require('fs');
const path = require('path');

test('game menu is optional by default and keeps platform AquaStar chrome', () => {
  const constants = fs.readFileSync(path.join(__dirname, '../../res/const.js'), 'utf8');
  const menu = fs.readFileSync(path.join(__dirname, '../../res/windows/menu.js'), 'utf8');
  const settings = fs.readFileSync(path.join(__dirname, '../../res/features/settings/settings.html'), 'utf8');

  assert.ok(constants.indexOf('showGameMenu:      true') !== -1);
  assert.ok(settings.indexOf("showGameMenu:      'boolean'") !== -1);
  assert.ok(menu.indexOf('exports.getGameMenu') !== -1);
  assert.ok(menu.indexOf('platformAquaStarMenu') !== -1);
  assert.ok(menu.indexOf('platformToolsMenu') === -1);
  assert.ok(menu.indexOf('pluginContributorMenus') !== -1);
});

test('originalKeybinds are platform-only; client ids live on the client plugin', () => {
  const constants = fs.readFileSync(path.join(__dirname, '../../res/const.js'), 'utf8');
  const platformBlock = constants.slice(
    constants.indexOf('const originalKeybinds'),
    constants.indexOf('exports.originalKeybinds')
  );
  assert.ok(platformBlock.indexOf('settings:') !== -1);
  assert.ok(platformBlock.indexOf('grimliteMaidUnfollow:') === -1);
  const src = fs.readFileSync(path.join(__dirname, '../../plugins/grimlite-parity/keybinds.js'), 'utf8');
  assert.ok(src.indexOf("grimliteMaidUnfollow: 'Alt+Shift+U'") !== -1);
});
