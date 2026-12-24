function appendPerformanceSwitches(app) {
    // Prevent Chromium from throttling the renderer when the window loses focus.
    // Critical for games: alt-tabbing or opening another window must not drop FPS.
    app.commandLine.appendSwitch('disable-renderer-backgrounding');
    app.commandLine.appendSwitch('disable-background-timer-throttling');
    // Covered windows have a separate rendering throttle from timers/process priority.
    app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

    // GPU / rendering optimizations
    app.commandLine.appendSwitch('ignore-gpu-blocklist');
    app.commandLine.appendSwitch('enable-gpu-rasterization');
    app.commandLine.appendSwitch('enable-zero-copy');
    // Prefer a discrete GPU on hybrid-graphics systems; no effect on single-GPU machines.
    app.commandLine.appendSwitch('force_high_performance_gpu');

    // Reduce background Chromium overhead
    app.commandLine.appendSwitch('disable-component-update');
    app.commandLine.appendSwitch('disable-default-apps');
    app.commandLine.appendSwitch('disable-hang-monitor');
    app.commandLine.appendSwitch('disable-prompt-on-repost');
    app.commandLine.appendSwitch('disable-sync');
    app.commandLine.appendSwitch('no-first-run');
    app.commandLine.appendSwitch('safebrowsing-disable-auto-update');

    // RAM: disable Chrome extensions, print preview, back-forward cache, prerender
    app.commandLine.appendSwitch('disable-extensions');
    app.commandLine.appendSwitch('disable-component-extensions-with-background-pages');
    app.commandLine.appendSwitch('disable-print-preview');


    // CPU: disable accessibility tree and crash reporter
    app.commandLine.appendSwitch('disable-renderer-accessibility');
    app.commandLine.appendSwitch('disable-breakpad');

    // Linux-specific shared-memory fix
    if (process.platform === 'linux') {
        app.commandLine.appendSwitch('disable-dev-shm-usage');
    }
}

let activeTrustManager = null;

/**
 * Replace the Flash trust list (used after plugin activate with trustFlashUrls).
 * @param {string[]} urls
 */
function refreshTrust(urls) {
    if (!activeTrustManager) {
        console.log('[AquGrim] Flash trust refresh skipped — trust manager not initialized');
        return;
    }
    activeTrustManager.empty();
    const list = Array.isArray(urls) ? urls : [];
    const seen = {};
    list.forEach(function (url) {
        if (!url || seen[url]) return;
        seen[url] = true;
        try {
            activeTrustManager.add(url);
        } catch (e) {
            console.log('[AquGrim] Flash trust add failed for ' + url + ': ' + e.message);
        }
    });
}

/** @internal tests */
function _setTrustManagerForTests(manager) {
    activeTrustManager = manager;
}

exports.appendPerformanceSwitches = appendPerformanceSwitches;
exports.refreshTrust = refreshTrust;
exports._setTrustManagerForTests = _setTrustManagerForTests;
