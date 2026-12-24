// One authoritative inventory of the plugin machinery removed in ticket #95, shared by the
// isolation, settings-UI and companion-removal tests.
const path = require('path');

const repoRoot = path.join(__dirname, '../..');

const REMOVED_FILES = [
  'res/platform/plugin-loader.js',
  'res/platform/plugin-host.js',
  'res/platform/plugin-runtime.js',
  'res/platform/manifest-schema.js',
  'res/platform/settings-flags.js',
  'res/platform/settings-resolve.js',
  'res/platform/menu-registry.js',
  'res/platform/preload-bridge.js',
  'res/platform/preload-sandbox-template.js',
  'res/platform/settings-registry.js',
  'res/platform/helper-process.js',
  'res/platform/legacy-channels.js'
];

const REMOVED_PLATFORM_EXPORTS = [
  'pluginRuntime',
  'manifestSchema',
  'discoverPlugins',
  'activatePlugin',
  'activateSelected',
  'selectPlugin',
  'pickBundledDefault',
  'createPluginHost',
  'readSettingsObject',
  'resolveOption',
  'menuRegistry',
  'settingsRegistry',
  'legacyChannels',
  'isLocalTrusted',
  'resolvePluginFlags',
  'readPluginFlagsFromDisk'
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const REMOVED_BASENAMES = Array.from(
  new Set(
    REMOVED_FILES.map(function (file) {
      return file.split('/').pop().replace(/\.js$/, '');
    })
  )
);
const REMOVED_MODULE_SOURCE = REMOVED_BASENAMES.map(escapeRegExp).join('|');
const REMOVED_MODULE_RE = new RegExp(REMOVED_MODULE_SOURCE);
const REMOVED_REQUIRE_RE = new RegExp('require\\(\\s*[\'"][^\'"]*(?:' + REMOVED_MODULE_SOURCE + ')[^\'"]*[\'"]\\s*\\)');

module.exports = {
  repoRoot,
  REMOVED_FILES,
  REMOVED_PLATFORM_EXPORTS,
  REMOVED_MODULE_RE,
  REMOVED_REQUIRE_RE
};
