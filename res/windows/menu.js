// App / game / context menus. Platform chrome is minimal; the client registers its own menu
// contributors through the internal context and the runtime holds them.
const { BrowserWindow } = require('electron');
const constant     = require('../const.js');
const windowConfig = require('./config.js');
const locale       = require('../locale.js');
const runtime      = require('../platform').runtime;

function runAction(action, focusedWin) {
    require('../keybindings.js').runGameMenuAction(action, focusedWin);
}

/**
 * electron-localshortcut already owns accelerators. If Menu also registers them
 * (or ignores registerAccelerator:false on some platforms), Alt+N fires twice —
 * once from the menu and once from localshortcut — especially on browser windows.
 */
function sanitizeMenuAccelerators(items) {
    if (!Array.isArray(items)) return items;
    items.forEach(function (item) {
        if (!item || typeof item !== 'object') return;
        if (item.accelerator) item.registerAccelerator = false;
        if (Array.isArray(item.submenu)) sanitizeMenuAccelerators(item.submenu);
    });
    return items;
}

function command(label, action, accelerator) {
    return {
        label: label,
        accelerator: accelerator,
        registerAccelerator: false,
        click(_item, focusedWin) {
            runAction(action, focusedWin);
        }
    };
}

function clientContributorMenus(keybinds) {
    const menuMessages = (locale.strings && locale.strings.menuMessages) || {};
    const items = [];
    runtime.listMenus().forEach(function (contributor) {
        if (typeof contributor !== 'function') return;
        const part = contributor({
            labels: menuMessages,
            keybinds: keybinds,
            actions: {},
            openLink: function (url, mode, focusedWin) {
                if (mode === 'in-place' && focusedWin && focusedWin.webContents) {
                    focusedWin.webContents.loadURL(url);
                    return;
                }
                require('../instances.js').newBrowserWindow(url);
            }
        });
        if (Array.isArray(part)) {
            for (let i = 0; i < part.length; i++) items.push(part[i]);
        }
    });
    return items;
}

function platformAquaStarMenu(menuMessages, keybinds) {
    async function openAnotherInstance() {
        const electron = require('electron');
        const instanceSession = require('../instance-session.js');
        try {
            const game = BrowserWindow.getAllWindows().find(function (win) {
                return /\/ruffle[-_]wrapper\.html(?:\?|$)/.test(win.webContents.getURL());
            });
            const storageEntries = game ? await game.webContents.executeJavaScript(
                'Object.keys(localStorage).map(key => [key, localStorage.getItem(key)])'
            ) : null;
            if (game) {
                game.webContents.session.flushStorageData();
                await game.webContents.session.cookies.flushStore();
            }
            instanceSession.launch({
                storageEntries: storageEntries,
                appImage: process.env.APPIMAGE,
                appPath: electron.app.getAppPath(),
                argv: process.argv,
                defaultApp: process.defaultApp,
                execPath: process.execPath,
                onError: function (error) {
                    electron.dialog.showErrorBox('Open another instance', error.message);
                }
            });
        } catch (error) {
            electron.dialog.showErrorBox('Open another instance', error.message);
        }
    }
    return {
        label: constant.appDisplayName || 'AquGrim',
        submenu: [
            command(menuMessages.menuSettings || 'Settings', 'settings', keybinds.settings),
            { label: menuMessages.menuNewInstance || 'Open Another Instance', click: openAnotherInstance },
            { type: 'separator' },
            command(menuMessages.menuHelp || 'Help', 'help', keybinds.help),
            command(menuMessages.menuAbout || 'About', 'about', keybinds.about)
        ]
    };
}

exports.getMenu = (keybinds, isContext) => {
    if (isContext == false && process.platform == 'darwin') return null;

    const menuMessages = locale.strings.menuMessages || {};
    const template = [];

    if (isContext) {
        template.push(
            {
                label: menuMessages.menuCopyURL || 'Copy URL',
                click(menuItem, focusedWin) {
                    require('electron').clipboard.writeText(
                        focusedWin.webContents.getURL(), 'clipboard');
                }
            },
            {
                label: menuMessages.menuReloadPage || 'Reload',
                click(menuItem, focusedWin) { focusedWin.reload(); }
            },
            { type: 'separator' }
        );
    }

    template.push(
        {
            label: '<<< ' + (menuMessages.menuBackward || 'Back'),
            accelerator: keybinds.backward,
            click(menuItem, focusedWin) {
                var br = focusedWin.webContents;
                if (br.canGoBack()) br.goBack();
            }
        },
        {
            label: '>>> ' + (menuMessages.menuFoward || 'Forward'),
            accelerator: keybinds.forward,
            click(menuItem, focusedWin) {
                var br = focusedWin.webContents;
                if (br.canGoForward()) br.goForward();
            }
        }
    );

    // Top-level client menus (Bot, Packets, Options, Maid, About, Client, ...).
    clientContributorMenus(keybinds).forEach(function (item) {
        template.push(item);
    });

    template.push(platformAquaStarMenu(menuMessages, keybinds));

    return sanitizeMenuAccelerators(template);
};

exports.getGameMenu = (keybinds) => {
    const menuMessages = locale.strings.menuMessages || {};
    const template = [
        platformAquaStarMenu(menuMessages, keybinds)
    ];

    clientContributorMenus(keybinds).forEach(function (item) {
        template.push(item);
    });

    return sanitizeMenuAccelerators(template);
};

function showHelpMessage(win){
    const dialogMessages = locale.strings.dialogMessages;
    const dialog_options = {
        buttons: ['Ok'],
        title:   dialogMessages.helpTitle,
        message: dialogMessages.helpMessage,
        detail:  dialogMessages.helpDetail
    };
    require('electron').dialog.showMessageBox(win,dialog_options);
}
function showAboutMessage(win) {
    const dialogMessages = locale.strings.dialogMessages;
    const dialog_options = {
        buttons: [dialogMessages.aboutGithubPrompt, dialogMessages.aboutClosePrompt],
        title:   dialogMessages.aboutTitle + constant.appVersion,
        message: dialogMessages.aboutMessage,
        detail:  dialogMessages.aboutDetail +
        constant.githubPage +'\n\n\n' +
        dialogMessages.aboutDebug + ":\n" +
        "OS   - " + process.platform + "\n" +
        "ARCH - " + process.arch     + "\n"
    };

    require('electron').dialog.showMessageBox(win, dialog_options, (response) => {
        if (response != 0) return;
        const newWin = new BrowserWindow(windowConfig.winConfig);
        newWin.setMenuBarVisibility(true);
        newWin.loadURL(constant.githubPage);
    });
}

exports.showHelpMessage = showHelpMessage;
exports.showAboutMessage = showAboutMessage;
