// Client JSON stores wrapping repositories/json-store.js.
// The AquGrim client's legacy filenames are preserved exactly: aquagrim.<clientId>.<ns>.json.
const path = require('path');
const jsonStore = require('../../repositories/json-store.js');

function resolveStoreFileName(clientId, ns) {
    return 'aquagrim.' + clientId + '.' + ns + '.json';
}

function resolveStorePath(appDataDirectory, clientId, ns) {
    return path.join(appDataDirectory, resolveStoreFileName(clientId, ns));
}

function bindStore(filePath) {
    return {
        read: function () {
            return jsonStore.read(filePath);
        },
        write: function (value) {
            return jsonStore.write(filePath, value);
        },
        readOrCreate: function (createValue) {
            return jsonStore.readOrCreate(filePath, createValue);
        }
    };
}

function createNamespacedStore(options) {
    if (!options || !options.appDataDirectory) {
        throw new Error('createClientStore requires appDataDirectory');
    }
    const clientId = options.clientId || options.pluginId;
    if (typeof clientId !== 'string' || !clientId) {
        throw new Error('createClientStore requires clientId');
    }

    const appDataDirectory = options.appDataDirectory;

    function getStore(ns) {
        if (typeof ns !== 'string' || !ns) {
            throw new Error('getStore requires a namespace string');
        }
        return bindStore(resolveStorePath(appDataDirectory, clientId, ns));
    }

    return {
        getStore: getStore,
        resolveStorePath: function (ns) {
            if (typeof ns !== 'string' || !ns) {
                throw new Error('resolveStorePath requires a namespace string');
            }
            return resolveStorePath(appDataDirectory, clientId, ns);
        }
    };
}

module.exports = {
    createNamespacedStore: createNamespacedStore,
    createClientStore: createNamespacedStore,
    resolveStoreFileName: resolveStoreFileName,
    resolveStorePath: resolveStorePath
};
