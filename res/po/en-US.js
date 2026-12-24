function expand (keyb) {if(Array.isArray(keyb)) return keyb.join(', '); else return keyb;};

exports.dialogMessages = {
    helpTitle   :"Help:",
    helpMessage :"AquGrim shortcuts and features.",
    helpDetail(k) {return 'AquGrim (app)\n' +
        expand(k.help) + ' - Show this help.\n' +
        expand(k.settings)  + ' - Opens Settings (General / Keybinds).\n' +
        expand(k.about)     + ' - About AquGrim.\n' +
        expand(k.fullscreen)+ ' - Toggles fullscreen.\n' +
        expand(k.reload)    + ' - Reloads the current page.\n' +
        expand(k.reloadCache)+' - Clears cache/data for the page, then reloads.\n' +
        expand(k.forward)   + ' / ' + expand(k.backward) + ' - Navigate history in browser windows.\n\n' +
        'Game shortcuts (if any) are listed below.';
    },
    helpAppDataPath     : "AppData folder for aquastar.json and optional local SWF override (can change if the user moves the app): ",
    helpCustomKeyPath  : "",

    aboutTitle     : "About AquGrim Version: ",
    aboutMessage   : "AquGrim is a Flash game client.",
    aboutDetail    :
        "Thanks to everyone who made this possible:\naquaspy\nElectron\nAdobe Flash Player\nand you for supporting the project.\n\nProject / releases: ",
    aboutDebug     : "Debug Info",

    aboutGithubPrompt : "AquGrim Releases page",
    aboutClosePrompt  : "Close this Popup"
}

exports.menuMessages = {
    menuBackward: "Backward",
    menuFoward: "Foward",
    menuCopyURL: "Copy this page's URL",
    menuReloadPage: "Reload this page",
    menuSettings: "Settings",
    menuHelp: "Help",
    menuAbout: "About AquGrim"
}

exports.settingsMessages = {
    title: "AquGrim - Settings",
    heading: "Settings",
    description: "Configure AquGrim. Changes are saved to the file shown below; some options need a restart to take effect.",
    descriptionGeneral: "Primary game override and runtime options.",
    descriptionKeybinds: "Click \"Record\" and press a new key combination to change a shortcut. Restart AquGrim to apply keybind changes.",
    saveLocationLabel: "Saving to: ",
    saveButton: "Save Changes",
    resetAllButton: "Reset All to Default",
    restartButton: "Restart AquGrim Now",
    closeButton: "Close",
    recordButton: "Record",
    recordingLabel: "Press keys... (Esc to cancel)",
    resetButton: "Reset",
    savedMessage: "Saved! Restart AquGrim if a change requires it.",
    macOnlyLabel: " (macOS only)",
    labels: {
        about: "About AquGrim",
        fullscreen: "Toggle Fullscreen",
        reload: "Reload Page",
        reloadCache: "Reload and Clear Cache",
        forward: "Go Forward",
        backward: "Go Backward",
        help: "Show Help",
        settings: "Open Settings (this screen)"
    },
    tabGeneral: "General",
    tabKeybinds: "Keybinds",
    keybindsAppHeading: "App",
    keybindsGameHeading: "Game",
    optionsHeading: "General options",
    optionLabels: {
        appLanguage: "Language",
        customUrl: "Custom game URL",
        renderMode: "Flash Renderer",
        gameQuality: "Game quality",
        adaptiveResolution: "Lower resolution when slow",
        ruffleUpdateChannel: "Ruffle Update Channel",
        ruffleAutoUpdate: "Automatically download updates",
        showGameMenu: "Show menu above game windows",
        enableDevTools: "Enable DevTools"
    },
    optionHints: {
        appLanguage: "UI language for AquGrim. Restart required after changing.",
        customUrl: "Loads a different SWF URL instead of the game's primary URL. Leave empty for the default. Ignored if a local SWF file (below) is active.",
        renderMode: "Which Flash runtime loads game windows. Takes effect after restart when switching to Ruffle.",
        gameQuality: "Flash render quality. High keeps smoothing with less work than Best; Low is fastest and roughest. Reload the game window to apply.",
        adaptiveResolution: "Temporarily lowers render resolution when the game runs slowly, then restores it when performance recovers.",
        ruffleUpdateChannel: "Latest uses Ruffle's most recent stable release. Nightly includes newer experimental changes. To apply a channel change, fully close AquGrim and open it again; do not use only the Restart button.",
        ruffleAutoUpdate: "Checks the selected channel in the background every time AquGrim opens. A download is applied after restart.",
        showGameMenu: "Shows a menu bar above game windows with the app and game menus. Turn it off for keyboard-only controls.",
        enableDevTools: "Opens the DevTools console automatically on startup."
    },
    languageChoiceLabels: {
        system: "System default",
        "en-US": "English",
        "pt-BR": "Português (Brasil)"
    },
    customSwfHeading: "Primary game override",
    customSwfLabel: "Local SWF file",
    customSwfHint: "Overrides the game's primary URL with a local .swf file — takes priority over the Custom game URL above. Takes effect after restarting AquGrim.",
    customSwfActiveLabel: "Active: ",
    customSwfInactiveLabel: "Not set — using the game's primary URL.",
    customSwfChooseButton: "Choose File...",
    customSwfRemoveButton: "Remove",
    customSwfRemoveConfirm: "Remove the custom SWF file? AquGrim will go back to the game's primary URL after a restart.",
    customSwfChosenMessage: "Custom SWF file set. Restart AquGrim to use it.",
    customSwfRemovedMessage: "Custom SWF file removed. Restart AquGrim to apply.",
    ruffleHeading: "Ruffle Updates",
    ruffleStatusLabel: "Ruffle selected at startup",
    ruffleLoadedLabel: "Selected at startup: ",
    ruffleConfiguredChannelLabel: "Configured update channel: ",
    ruffleLatestLabel: "Latest (Stable)",
    ruffleNightlyLabel: "Nightly (Experimental)",
    ruffleFallbackLabel: "Bundled fallback: ",
    ruffleInactiveLabel: "Ruffle is not active; Flash Player is selected.\n",
    ruffleDownloadedLabel: "Downloaded version",
    ruffleBundledLabel: "Bundled fallback",
    ruffleUpdateLabel: "Update Ruffle",
    ruffleUpdateHint: "Downloads the self-hosted web build for the selected channel from Ruffle's official GitHub release. Stable is recommended; Nightly is experimental. Restart to apply it.",
    ruffleUpdateButton: "Download Update",
    ruffleDownloadingMessage: "Downloading Ruffle update...",
    ruffleUpdatedMessage: "Ruffle update downloaded. Restart AquGrim to apply it.",
    ruffleAlreadyCurrentMessage: "Ruffle is already up to date.",
    ruffleBundledAlreadyCurrentMessage: "The bundled Ruffle is already the latest stable version.",
    ruffleUpdateFailedMessage: "Could not update Ruffle: ",
    ruffleRestoreLabel: "Restore bundled Ruffle",
    ruffleRestoreHint: "Removes downloaded Ruffle files at the next restart and uses the version packaged with AquGrim.",
    ruffleRestoreButton: "Restore Bundled Version",
    ruffleRestoreConfirm: "Restore the Ruffle version packaged with AquGrim? Downloaded Ruffle files will be removed after restart.",
    ruffleRestoreMessage: "Bundled Ruffle will be restored when AquGrim restarts.",
    optionWarnings: {
        renderMode: "Ruffle is an experimental, open-source Flash emulator. It may be slower, less stable, or behave differently than the real Flash Player, especially in crowded rooms. Switch anyway?",
        enableDevTools: "This option is for developers. Normal players usually don't need it. Enable anyway?"
    }
}
