// Check that a staged app folder (what the release workflow hands to electron-builder, or
// what ends up in resources/app) can actually start: everything main.js reads at runtime is
// there, the relocated client entry and bridge asset exist, and the bootstrap plugin manifest
// can still be discovered.
//
// Usage: node scripts/verify-staging.js [stagedDir]      (defaults to the repository root)
//
// A release once shipped without plugins/ because the staging list in build-arch.sh is kept
// by hand: the app started, found no plugin and exited. build-arch.sh now runs this check, and
// so does the test suite, so a missing piece fails the build instead of reaching users.

const fs = require('fs');
const path = require('path');

// What the app reads at runtime, relative to its root.
const RUNTIME_ENTRIES = ['main.js', 'package.json', 'res', 'src', 'Icon', 'FlashPlayer', 'plugins', 'node_modules'];
// Files the app needs in a staged/packed tree; shared by staging checks, pack tests and CI.
const REQUIRED_FILES = [
  'plugins/grimlite-parity/plugin.json',
  'plugins/grimlite-parity/main.js',
  'src/client/main.js',
  'src/client/assets/aqua-bridge.swf',
  'src/client/features/bot-manager/bot-manager.html'
];

/** @returns {string[]} problems; empty means the folder can start */
function verifyStaging(root) {
  const problems = [];
  RUNTIME_ENTRIES.forEach(function (entry) {
    if (!fs.existsSync(path.join(root, entry))) problems.push("missing '" + entry + "'");
  });
  if (problems.length) return problems;
  REQUIRED_FILES.forEach(function (file) {
    if (!fs.existsSync(path.join(root, file))) problems.push("missing '" + file + "'");
  });

  // Discover plugins with the staged copy of the platform, exactly as main.js will.
  let platform;
  let appVersion;
  try {
    platform = require(path.join(root, 'res', 'platform'));
    appVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  } catch (e) {
    return ["could not load the staged platform: " + e.message];
  }
  const discovered = platform.discoverPlugins({
    bundledDir: path.join(root, 'plugins'),
    appVersion: appVersion
  });
  discovered.errors.forEach(function (err) { problems.push('plugin discovery: ' + err); });

  if (!discovered.plugins.length) problems.push('no bundled plugin can be discovered (the app would open nothing)');
  const chosen = platform.pickBundledDefault(discovered.plugins);
  if (!chosen) {
    problems.push('no bundled default plugin (a plugin.json with "bundledDefault": true)');
  } else if (!fs.existsSync(path.join(chosen.root, chosen.manifest.main))) {
    problems.push('default plugin main is missing: ' + chosen.manifest.main);
  }
  return problems;
}

if (require.main === module) {
  const root = path.resolve(process.argv[2] || path.join(__dirname, '..'));
  const problems = verifyStaging(root);
  if (problems.length) {
    console.error('Staging check failed for ' + root + ':\n  - ' + problems.join('\n  - '));
    process.exit(1);
  }
  console.log('Staging check passed for ' + root);
}

module.exports = {
  verifyStaging: verifyStaging,
  RUNTIME_ENTRIES: RUNTIME_ENTRIES,
  REQUIRED_FILES: REQUIRED_FILES
};
