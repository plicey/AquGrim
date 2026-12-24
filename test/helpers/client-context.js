// Test harness for the internal composition root + app context + runtime.
const path = require('path');
const app = require('../../src/app');
const platform = require('../../res/platform');

const repoRoot = path.join(__dirname, '../..');

function options(input) {
  input = input || {};
  const appData = input.appDataDirectory || path.join(__dirname, '../tmp-plugin-data');
  const tap = platform.createPacketTap();
  return {
    appVersion: input.appVersion || '2.0.0',
    appRootPath: input.appRootPath || repoRoot,
    appDataDirectory: appData,
    persistentAppDataDirectory: input.persistentAppDataDirectory || appData,
    platformSettings: input.platformSettings,
    log: input.log || function () {},
    deps: Object.assign(
      {
        startGameOrigin: function () {
          return Promise.resolve('http://127.0.0.1:41234');
        },
        openFeatureWindow: function () {
          return {};
        },
        getGameWindow: function () {
          return null;
        },
        executeJavaScript: function () {
          return Promise.resolve(null);
        },
        getPacketTap: function () {
          return tap;
        }
      },
      input.deps || {}
    )
  };
}

async function bootClient(input) {
  return app.boot(options(input));
}

async function createClientContext(input, configure) {
  const context = app.createContext(options(input));
  if (typeof configure === 'function') configure(context);
  return app.register(context);
}

module.exports = {
  app: app,
  repoRoot: repoRoot,
  options: options,
  bootClient: bootClient,
  createClientContext: createClientContext
};
