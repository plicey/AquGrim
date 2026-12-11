// The game-page Auto Attack agent end to end in a real Electron renderer, with a fake movie:
// the bridge channel injects the page side and the plugin's bundle, the preload carries the
// message channel, and the agent's local loop calls UseSkill on the fake game. No Ruffle, no
// login. Run it with a display (or xvfb):
//
//   env -u ELECTRON_RUN_AS_NODE xvfb-run -a node_modules/electron/dist/electron \
//     plugins/grimlite-parity/scripts/smoke-page-agent.cjs --no-sandbox
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const root = path.join(__dirname, '../../..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'aqugrim-page-agent-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('no-sandbox');
const errors = [];
const deadline = setTimeout(function () {
    console.error('SMOKE timeout', errors);
    app.exit(1);
}, 30000);

const page = `<!doctype html><style>html,body{height:100%;margin:0}</style><body>
<ruffle-player id="game"></ruffle-player>
<script>
  window.__smoke = { calls: [], batches: 0, hello: false };
  var el = document.getElementById('game');
  var values = {
    'sfc.isConnected': true,
    'world.myAvatar.target.dataLeaf.intHP': 100,
    'world.myAvatar.objData.strClassName': 'MASTER RANGER',
    'world.myAvatar.dataLeaf.intHP': 100,
    'world.myAvatar.dataLeaf.intHPMax': 100,
    'world.myAvatar.dataLeaf.intMP': 100,
    'world.myAvatar.dataLeaf.intMPMax': 100,
    'world.myAvatar.uid': 42,
    'world.actions.active.1.cd': 0,
    'world.actions.active.1.ts': Date.now(),
    'world.actions.active.2.cd': 0,
    'world.actions.active.2.ts': Date.now(),
    'world.actions.active.4.cd': 0,
    'world.actions.active.4.ts': Date.now(),
    'world.GCD': 0,
    'world.GCDTS': 0,
    'world.myAvatar.dataLeaf.sta.$tha': 0
  };
  el.getGameObject = function (p) {
    window.__smoke.calls.push({ name: 'getGameObject', path: p });
    if (!(p in values)) return JSON.stringify(null);
    return JSON.stringify(values[p]);
  };
  el.UseSkill = function (index) {
    window.__smoke.calls.push({ name: 'UseSkill', index: String(index) });
    return 'ok';
  };
  el.getBridgeFps = function () { return '24'; };
</script></body>`;

ipcMain.on('gamePageMessage', function (event, message) {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return;
    if (message && message.type === 'hello') {
        event.sender.executeJavaScript('window.__smoke.hello = true; true;');
    }
    if (message && message.type === 'started') {
        // Tell the page it started; the platform's chrome does this by updating the strip.
        event.sender.executeJavaScript('window.__smoke.started = true; true;');
    }
    if (message && message.type === 'status' && message.reason) {
        event.sender.executeJavaScript('window.__smoke.reason = ' + JSON.stringify(message.reason) + '; true;');
    }
});

app.whenReady().then(async function () {
    const html = path.join(profile, 'smoke.html');
    fs.writeFileSync(html, page);
    const win = new BrowserWindow({
        show: false,
        width: 960,
        height: 550,
        webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            preload: path.join(root, 'res/features/capture/preload_capture.js')
        }
    });
    win.webContents.on('console-message', function (event) {
        const text = event.message || '';
        if (/error|panic/i.test(text)) errors.push(text.slice(0, 500));
    });
    await win.loadFile(html);

    const channel = require(root + '/res/platform/bridge-channel.js').createBridgeChannel({
        getGameWindow: function () { return win; },
        executeJavaScript: function (webContents, source) {
            return webContents.executeJavaScript(source);
        },
        probeNames: ['getGameObject', 'UseSkill', 'getBridgeFps'],
        getAgentSource: function () {
            return require(root + '/plugins/grimlite-parity/features/auto-attack/page-bundle.js').source();
        },
        log: function (line) { console.log('channel: ' + line); }
    });
    const attached = await channel.attach();
    if (!attached.ok) throw new Error('attach: ' + attached.error);
    win.webContents.send('gamePageMessage', {
        type: 'start',
        rotation: [
            { index: '1', safe: false, wait: false },
            { index: '2', safe: false, wait: false },
            { index: '4', safe: false, wait: false }
        ],
        customRotation: true,
        automaticBasicAttack: true
    });
    await new Promise(function (resolve) { setTimeout(resolve, 800); });
    const state = await win.webContents.executeJavaScript(`(()=>{
      const agent = window.__aquaAutoAttackAgent;
      return {
        smoke: window.__smoke,
        agent: agent ? agent.state() : null,
        hasPageApi: !!(window.aquastarGamePage && window.aquastarGamePage.post)
      };
    })()`);
    console.log('SMOKE ' + JSON.stringify({ attached: attached.ok, state: state, errors: errors }));
    clearTimeout(deadline);
    const casts = state.smoke.calls.filter(function (one) { return one.name === 'UseSkill'; });
    const ok = state.hasPageApi && state.smoke.hello && state.smoke.started && state.agent &&
        state.agent.running && casts.length > 0;
    app.exit(ok ? 0 : 1);
}).catch(function (error) {
    console.error(error && error.stack || error);
    app.exit(1);
});
