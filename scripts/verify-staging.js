// Check that a staged app folder (what the release workflow hands to electron-builder, or
// what ends up in resources/app) can actually start: everything main.js reads at runtime is
// there, and the internal composition root and client entry/assets are present.
//
// Usage: node scripts/verify-staging.js [stagedDir]      (defaults to the repository root)
//
// A release once shipped without the staged runtime files because the staging list in
// build-arch.sh is kept by hand. build-arch.sh now runs this check, and so does the test suite,
// so a missing piece fails the build instead of reaching users.

const fs = require('fs');
const path = require('path');

// What the app reads at runtime, relative to its root.
const RUNTIME_ENTRIES = ['main.js', 'package.json', 'res', 'src', 'Icon', 'FlashPlayer', 'node_modules'];
// Files the app needs in a staged/packed tree; shared by staging checks, pack tests and CI.
const REQUIRED_FILES = [
  'src/app/index.js',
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
