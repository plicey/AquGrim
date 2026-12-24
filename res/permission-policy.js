// Electron approves renderer permission requests when no handler is installed, so deny them
// unless a verified feature adds an explicit grant.
function createPermissionRequestHandler() {
    return function (_webContents, _permission, callback) {
        callback(false);
    };
}

module.exports = {
    createPermissionRequestHandler: createPermissionRequestHandler
};
