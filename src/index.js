if (require('electron-squirrel-startup')) {
    process.exit(0);
}

const { app, BrowserWindow, shell, ipcMain, dialog } = require('electron');
const { createWindow, updateGlobalShortcuts, setupWindowIpcHandlers } = require('./utils/window');
const { setupAssistantIpcHandlers, stopMacOSAudioCapture, closeActiveSession, sendToRenderer } = require('./utils/assistant');
const { stopOpencodeServer } = require('./utils/opencode');
const storage = require('./storage');

let mainWindow = null;
let isQuitting = false;
let tray = null;
function restoreWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
}

function installWindowsTray(win) {
    const { Tray, Menu, nativeImage } = require('electron');
    const icon = nativeImage.createFromPath(require('node:path').join(__dirname, 'assets', 'logo.png'));
    if (icon.isEmpty()) throw Error('Tray icon missing');
    tray = new Tray(icon.resize({ width: 32, height: 32 }));
    tray.setToolTip('Cheating Daddy');
    tray.setContextMenu(
        Menu.buildFromTemplate([
            { label: 'Show Cheating Daddy', click: restoreWindow },
            { type: 'separator' },
            { label: 'Quit Cheating Daddy', click: () => app.quit() },
        ])
    );
    tray.on('click', restoreWindow);
    tray.on('double-click', restoreWindow);
    win.on('minimize', event => {
        if (isQuitting || !tray || tray.isDestroyed()) return;
        event.preventDefault();
        win.hide();
    });
    app.once('will-quit', () => {
        tray?.destroy();
        tray = null;
    });
}

// A second desktop launch restores the same session instead of competing for its files and shortcuts.
if (process.platform === 'win32') {
    if (!app.requestSingleInstanceLock()) process.exit(0);
    app.on('second-instance', restoreWindow);
}

function endSession() {
    closeActiveSession().catch(error => console.error('Error closing session:', error));
}

function createMainWindow() {
    mainWindow = createWindow(sendToRenderer, endSession);
    mainWindow.webContents.once('did-finish-load', () => {
        console.log('[Startup] Window loaded after', Math.round(process.uptime() * 1000), 'ms');
    });
    mainWindow.on('closed', () => {
        mainWindow = null;
        // On macOS the app keeps running without a window, so the live session must end with it
        endSession();
    });
    return mainWindow;
}

// Only web and mail links leave the app; other schemes could open local files or other programs
function isSafeExternalUrl(url) {
    try {
        return ['https:', 'http:', 'mailto:'].includes(new URL(url).protocol);
    } catch {
        return false;
    }
}

app.whenReady().then(async () => {
    // Initialize storage (checks version, resets if needed)
    storage.initializeStorage();

    createMainWindow();
    if (process.platform === 'win32') {
        try {
            installWindowsTray(mainWindow);
        } catch (error) {
            console.warn('Tray unavailable', error.message);
            mainWindow.setSkipTaskbar(false);
        }
    }
    setupWindowIpcHandlers(() => mainWindow);
    setupAssistantIpcHandlers();
    setupStorageIpcHandlers();
    setupGeneralIpcHandlers();
});

app.on('window-all-closed', () => {
    stopMacOSAudioCapture();
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

// Quitting waits a moment so the session's conversation is removed from OpenCode and its server stopped
app.on('before-quit', event => {
    stopMacOSAudioCapture();
    if (isQuitting) return;

    isQuitting = true;
    event.preventDefault();
    require('./utils/localai')
        .shutdown()
        .catch(error => console.error('Error shutting down the session:', error))
        .finally(() => {
            stopOpencodeServer();
            app.quit();
        });
});

// Dock icon clicked: recreate a closed window, or bring back a hidden or minimised one
app.on('activate', () => {
    if (!app.isReady()) return;

    if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
    } else if (mainWindow) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
    }
});

function setupStorageIpcHandlers() {
    // ============ CONFIG ============
    ipcMain.handle('storage:get-config', async () => {
        try {
            return { success: true, data: storage.getConfig() };
        } catch (error) {
            console.error('Error getting config:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-config', async (event, config) => {
        try {
            storage.setConfig(config);
            return { success: true };
        } catch (error) {
            console.error('Error setting config:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:update-config', async (event, key, value) => {
        try {
            storage.updateConfig(key, value);
            return { success: true };
        } catch (error) {
            console.error('Error updating config:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ PREFERENCES ============
    ipcMain.handle('storage:get-preferences', async () => {
        try {
            return { success: true, data: storage.getPreferences() };
        } catch (error) {
            console.error('Error getting preferences:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-preferences', async (event, preferences) => {
        try {
            if (!storage.setPreferences(preferences)) return { success: false };
            return { success: true };
        } catch (error) {
            console.error('Error setting preferences:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:update-preference', async (event, key, value) => {
        try {
            if (!storage.updatePreference(key, value)) return { success: false, error: 'Unable to save preferences.' };
            return { success: true };
        } catch (error) {
            console.error('Error updating preference:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ KEYBINDS ============
    ipcMain.handle('storage:get-keybinds', async () => {
        try {
            return { success: true, data: storage.getKeybinds() };
        } catch (error) {
            console.error('Error getting keybinds:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:set-keybinds', async (event, keybinds) => {
        try {
            if (!storage.setKeybinds(keybinds)) return { success: false };
            return { success: true };
        } catch (error) {
            console.error('Error setting keybinds:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ HISTORY ============
    ipcMain.handle('storage:get-all-sessions', async (_, query) => {
        try {
            return { success: true, data: await storage.getAllSessions(query) };
        } catch (error) {
            console.error('Error getting sessions:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:get-session', async (event, sessionId) => {
        try {
            return { success: true, data: storage.getSession(sessionId) };
        } catch (error) {
            console.error('Error getting session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:edit-session', (_, id, patch) => ({ success: storage.editSession(id, patch) }));

    ipcMain.handle('storage:delete-session', async (event, sessionId) => {
        try {
            return { success: storage.deleteSession(sessionId) };
        } catch (error) {
            console.error('Error deleting session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('storage:delete-all-sessions', async () => {
        try {
            if (!storage.deleteAllSessions()) return { success: false };
            return { success: true };
        } catch (error) {
            console.error('Error deleting all sessions:', error);
            return { success: false, error: error.message };
        }
    });

    // ============ CLEAR ALL ============
    ipcMain.handle('storage:clear-all', async () => {
        try {
            storage.clearAllData();
            return { success: true };
        } catch (error) {
            console.error('Error clearing all data:', error);
            return { success: false, error: error.message };
        }
    });
}

function setupGeneralIpcHandlers() {
    ipcMain.handle('resume:select', event => {
        if (!mainWindow || event.sender !== mainWindow.webContents) return { canceled: true };
        return require('./utils/resume').selectResume(dialog, mainWindow);
    });

    ipcMain.handle('get-app-version', async () => {
        return app.getVersion();
    });

    ipcMain.handle('quit-application', async event => {
        try {
            stopMacOSAudioCapture();
            app.quit();
            return { success: true };
        } catch (error) {
            console.error('Error quitting application:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('open-external', async (event, url) => {
        if (typeof url !== 'string' || !isSafeExternalUrl(url)) {
            return { success: false, error: 'Only web links can be opened' };
        }
        try {
            await shell.openExternal(url);
            return { success: true };
        } catch (error) {
            console.error('Error opening external URL:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.on('update-keybinds', (event, newKeybinds) => {
        if (mainWindow && newKeybinds && typeof newKeybinds === 'object') {
            // Preferences were already persisted by Settings.
            updateGlobalShortcuts(newKeybinds, mainWindow, sendToRenderer, endSession);
        }
    });

    // Debug logging from renderer
    ipcMain.on('log-message', (event, msg) => {
        console.log(msg);
    });
}
