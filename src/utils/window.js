const { BrowserWindow, globalShortcut, ipcMain, screen } = require('electron');
const path = require('node:path');
const storage = require('../storage');

let clickThroughEnabled = false;
// Click-through lets clicks pass through the window to the app behind it. It is only for the live view over a
// call: its shortcut (Cmd+M, which is also macOS's Minimize) is registered only during a session, and a session
// always ends with click-through off. Before, Cmd+M toggled it anywhere, so Home could quietly stop taking clicks:
// menus still highlighted, but their dropdowns never opened.
let liveMode = false;
const clickThrough = { keybind: null, handler: null, registered: false };

// macOS uses a permanently interactive child panel while the body passes clicks
// through. Keep the cursor fallback for other platforms and unbuilt dev copies.
let configureMacBar;
if (process.platform === 'darwin') {
    try {
        configureMacBar = require('../../native/mac-bar.node');
    } catch (error) {
        console.warn('Mac grab bar unavailable, using cursor hit testing:', error.message);
    }
}
let pointerTimer;
let liveKeys = [];
function syncLiveKeys() {
    for (const entry of liveKeys) {
        if (!entry.key || entry.registered === liveMode) continue;
        try {
            if (liveMode) entry.registered = globalShortcut.register(entry.key, entry.callback);
            else {
                globalShortcut.unregister(entry.key);
                entry.registered = false;
            }
        } catch (error) {
            console.warn('Shortcut unavailable', entry.key, error.message);
        }
    }
}
function toggleVisibility(win) {
    if (win.isMinimized?.()) {
        win.restore();
        win.show();
    } else if (win.isVisible()) win.hide();
    else win.showInactive();
}

function setClickThrough(mainWindow, enabled, hasBar = true) {
    clearInterval(pointerTimer);
    clickThroughEnabled = enabled;
    if (configureMacBar && mainWindow.getNativeWindowHandle) {
        const zoom = mainWindow.webContents.getZoomFactor();
        // The bar includes the 3px shell inset. Keep the body click-through even during a drag.
        mainWindow.setIgnoreMouseEvents(enabled);
        configureMacBar(mainWindow.getNativeWindowHandle(), hasBar ? Math.round((liveMode ? 53 : 50) * zoom) : 0, (x, y) => {
            if (!mainWindow.isDestroyed()) {
                mainWindow.webContents.send('window-bar-click', x / zoom, y / zoom);
            }
        });
        mainWindow.webContents.send('click-through-toggled', enabled);
        return;
    }
    let ignored;
    const refresh = () => {
        if (mainWindow.isDestroyed() || mainWindow.isVisible?.() === false || mainWindow.isMinimized?.()) return;
        const { x, y } = screen.getCursorScreenPoint();
        const bounds = mainWindow.getContentBounds();
        // 50px live bar plus the single pixel frame.
        const overBar =
            x >= bounds.x &&
            x < bounds.x + bounds.width &&
            y >= bounds.y &&
            y < bounds.y + Math.round(51 * (mainWindow.webContents.getZoomFactor?.() || 1));
        if (ignored === !overBar) return;
        ignored = !overBar;
        mainWindow.setIgnoreMouseEvents(ignored);
    };
    if (enabled) {
        refresh();
        pointerTimer = setInterval(refresh, 32);
    } else {
        mainWindow.setIgnoreMouseEvents(false);
    }
    mainWindow.webContents.send('click-through-toggled', enabled);
}

function registerClickThroughShortcut() {
    if (!liveMode || clickThrough.registered || !clickThrough.keybind) return;
    try {
        clickThrough.registered = globalShortcut.register(clickThrough.keybind, clickThrough.handler);
    } catch (error) {
        console.error(`Failed to register toggleClickThrough (${clickThrough.keybind}):`, error);
    }
}

function unregisterClickThroughShortcut() {
    if (clickThrough.registered && clickThrough.keybind) globalShortcut.unregister(clickThrough.keybind);
    clickThrough.registered = false;
}

const DEFAULT_MAIN_WINDOW_SIZE = { width: 1100, height: 800 };
const MIN_WINDOW_SIZE = { width: 700, height: 320 };

// endSession stops whatever session is running; the emergency erase shortcut calls it
function createWindow(sendToRenderer, endSession) {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    const windowWidth = Math.min(DEFAULT_MAIN_WINDOW_SIZE.width, width);
    const windowHeight = Math.min(DEFAULT_MAIN_WINDOW_SIZE.height, height);

    // A new window always starts on Home, with mouse events enabled
    clickThroughEnabled = false;
    liveMode = false;

    const mainWindow = new BrowserWindow({
        width: windowWidth,
        height: windowHeight,
        minWidth: MIN_WINDOW_SIZE.width,
        minHeight: MIN_WINDOW_SIZE.height,
        resizable: true,
        frame: false,
        acceptFirstMouse: true,
        transparent: true,
        hasShadow: false,
        alwaysOnTop: process.platform === 'win32',
        webPreferences: {
            // The Mac UI loads local files. Login belongs to the provider CLIs and History lives in storage.js.
            // A non-persistent partition avoids opening the default encrypted browser cookie database.
            ...(process.platform === 'darwin' ? { partition: 'local-ui' } : {}),
            nodeIntegration: true,
            contextIsolation: false, // TODO: change to true
            backgroundThrottling: false,
            enableBlinkFeatures: 'GetDisplayMedia',
            webSecurity: true,
            allowRunningInsecureContent: false,
        },
        backgroundColor: '#00000000',
    });

    const { desktopCapturer } = require('electron');
    mainWindow.webContents.session.setDisplayMediaRequestHandler(
        (request, callback) => {
            // The callback must run even when capture is refused, otherwise getDisplayMedia never settles.
            // Passing null rejects the request.
            desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).then(
                sources => callback(sources.length ? { video: sources[0], ...(request.audioRequested ? { audio: 'loopback' } : {}) } : null),
                error => {
                    console.error('Could not list screens for capture:', error);
                    callback(null);
                }
            );
        },
        { useSystemPicker: true }
    );

    mainWindow.setContentProtection(true);
    // Always on top of other apps, on every desktop Space and over full-screen apps, on Home as well as in a
    // session. macOS only lets a window float over other apps' full-screen Spaces when its app has no Dock icon,
    // so Electron hides the icon while the app runs. The window stays in this mode instead of switching at the
    // start and end of each session: switching back left the window off the user's Space or unable to open
    // dropdown menus. The 'floating' level keeps dropdown menus (a higher level) above the window.
    if (process.platform === 'darwin') {
        mainWindow.setAlwaysOnTop(true, 'floating');
        mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    }
    if (process.platform === 'win32') {
        mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
        mainWindow.setAlwaysOnTop(true, 'screen-saver', 1);
    }

    // Hide from Windows taskbar
    if (process.platform === 'win32') {
        try {
            mainWindow.setSkipTaskbar(true);
        } catch (error) {
            console.warn('Could not hide from taskbar:', error.message);
        }
    }

    // Hide from Mission Control on macOS
    if (process.platform === 'darwin') {
        try {
            mainWindow.setHiddenInMissionControl(true);
        } catch (error) {
            console.warn('Could not hide from Mission Control:', error.message);
        }
    }

    // The window only ever shows the app: links never load inside it, and it opens no other windows
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', event => event.preventDefault());

    for (const event of ['maximize', 'unmaximize']) {
        mainWindow.on(event, () => mainWindow.webContents.send('window-maximized', mainWindow.isMaximized()));
    }
    mainWindow.loadFile(path.join(__dirname, '../index.html'));

    // After window is created, initialize keybinds
    mainWindow.webContents.once('dom-ready', () => {
        setTimeout(() => {
            if (mainWindow.isDestroyed()) return;

            const defaultKeybinds = getDefaultKeybinds();
            let keybinds = defaultKeybinds;

            // Load keybinds from storage
            const savedKeybinds = storage.getKeybinds();
            if (savedKeybinds) {
                keybinds = { ...defaultKeybinds, ...savedKeybinds };
            }

            updateGlobalShortcuts(keybinds, mainWindow, sendToRenderer, endSession);
        }, 150);
    });

    // The shortcuts act on this window. On macOS the app outlives it, so release them with it;
    // the next window registers them again.
    mainWindow.on('closed', () => {
        clearInterval(pointerTimer);
        globalShortcut.unregisterAll();
    });

    return mainWindow;
}

function getDefaultKeybinds() {
    const isMac = process.platform === 'darwin';
    return {
        moveUp: isMac ? 'Alt+Up' : 'Ctrl+Up',
        moveDown: isMac ? 'Alt+Down' : 'Ctrl+Down',
        moveLeft: isMac ? 'Alt+Left' : 'Ctrl+Left',
        moveRight: isMac ? 'Alt+Right' : 'Ctrl+Right',
        toggleVisibility: isMac ? 'Cmd+\\' : 'Ctrl+\\',
        toggleClickThrough: isMac ? 'Cmd+M' : 'Ctrl+M',
        nextStep: isMac ? 'Cmd+Enter' : 'Ctrl+Enter',
        previousResponse: isMac ? 'Cmd+[' : 'Ctrl+[',
        nextResponse: isMac ? 'Cmd+]' : 'Ctrl+]',
        scrollUp: isMac ? 'Cmd+Shift+Up' : 'Ctrl+Shift+Up',
        scrollDown: isMac ? 'Cmd+Shift+Down' : 'Ctrl+Shift+Down',
        emergencyErase: isMac ? 'Cmd+Shift+E' : '',
    };
}

function updateGlobalShortcuts(keybinds, mainWindow, sendToRenderer, endSession) {
    console.log('Updating global shortcuts with:', keybinds);

    // Unregister all existing shortcuts
    globalShortcut.unregisterAll();

    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    const moveIncrement = Math.floor(Math.min(width, height) * 0.1);

    const move = (dx, dy) => {
        if (!mainWindow.isVisible() || mainWindow.isMinimized()) return;
        const bounds = mainWindow.getBounds();
        const x = bounds.x + dx * moveIncrement,
            y = bounds.y + dy * moveIncrement;
        const area = screen.getDisplayNearestPoint({ x: x + Math.floor(bounds.width / 2), y: y + 18 }).workArea;
        mainWindow.setPosition(
            Math.min(area.x + area.width - 120, Math.max(area.x + 120 - bounds.width, x)),
            Math.max(area.y, Math.min(area.y + area.height - 42, y))
        );
    };
    const actions = {
        moveUp: () => move(0, -1),
        moveDown: () => move(0, 1),
        moveLeft: () => move(-1, 0),
        moveRight: () => move(1, 0),
        previousResponse: () => sendToRenderer('navigate-previous-response'),
        nextResponse: () => sendToRenderer('navigate-next-response'),
        scrollUp: () => sendToRenderer('scroll-response-up'),
        scrollDown: () => sendToRenderer('scroll-response-down'),
    };
    liveKeys = Object.entries(actions).map(([name, callback]) => ({ key: keybinds[name], callback, registered: false }));
    syncLiveKeys();

    // Register toggle visibility shortcut
    if (keybinds.toggleVisibility) {
        try {
            globalShortcut.register(keybinds.toggleVisibility, () => {
                toggleVisibility(mainWindow);
            });
            console.log(`Registered toggleVisibility: ${keybinds.toggleVisibility}`);
        } catch (error) {
            console.error(`Failed to register toggleVisibility (${keybinds.toggleVisibility}):`, error);
        }
    }

    // The click-through shortcut is registered only while a session is live (see registerClickThroughShortcut)
    clickThrough.keybind = keybinds.toggleClickThrough || null;
    clickThrough.handler = () => {
        if (liveMode) setClickThrough(mainWindow, !clickThroughEnabled);
    };
    clickThrough.registered = false; // unregisterAll above removed it
    registerClickThroughShortcut();

    // Register next step shortcut (either starts session or takes screenshot based on view)
    if (keybinds.nextStep) {
        try {
            globalShortcut.register(keybinds.nextStep, () => {
                if (!mainWindow.isDestroyed()) mainWindow.webContents.send('next-step');
            });
            console.log(`Registered nextStep: ${keybinds.nextStep}`);
        } catch (error) {
            console.error(`Failed to register nextStep (${keybinds.nextStep}):`, error);
        }
    }

    // Register emergency erase shortcut
    if (keybinds.emergencyErase) {
        try {
            globalShortcut.register(keybinds.emergencyErase, () => {
                console.log('Emergency Erase triggered!');
                if (mainWindow && !mainWindow.isDestroyed()) {
                    mainWindow.hide();
                    endSession?.();
                    sendToRenderer('clear-sensitive-data');

                    setTimeout(() => {
                        const { app } = require('electron');
                        app.quit();
                    }, 300);
                }
            });
            console.log(`Registered emergencyErase: ${keybinds.emergencyErase}`);
        } catch (error) {
            console.error(`Failed to register emergencyErase (${keybinds.emergencyErase}):`, error);
        }
    }
}

// Registered once per app run. ipcMain.handle throws on a second registration, and the window
// can be recreated, so the handlers look the current window up each time.
function setupWindowIpcHandlers(getWindow) {
    ipcMain.on('view-changed', (event, view) => {
        const mainWindow = getWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
            const isLiveMode = view === 'assistant';
            const entering = isLiveMode && !liveMode;
            liveMode = isLiveMode;
            syncLiveKeys();

            // The window stays on top everywhere in every view (see createWindow); only click-through follows the view
            if (isLiveMode) {
                registerClickThroughShortcut();
                if (entering) setClickThrough(mainWindow, true);
            } else {
                // Home always takes clicks, and Cmd+M goes back to macOS (Minimize)
                unregisterClickThroughShortcut();
                setClickThrough(mainWindow, false, view !== 'onboarding');
            }
        }
    });

    ipcMain.on('toggle-click-through', event => {
        const win = getWindow();
        if (liveMode && win && !win.isDestroyed() && event.sender === win.webContents) clickThrough.handler?.();
    });

    ipcMain.handle('window-toggle-maximize', event => {
        const win = getWindow();
        if (!win || win.isDestroyed() || event.sender !== win.webContents) return;
        if (win.isMaximized()) win.unmaximize();
        else win.maximize();
    });

    ipcMain.handle('window-minimize', () => {
        const mainWindow = getWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.minimize();
        }
    });

    ipcMain.handle('toggle-window-visibility', async event => {
        try {
            const mainWindow = getWindow();
            if (!mainWindow || mainWindow.isDestroyed()) {
                return { success: false, error: 'Window has been destroyed' };
            }

            toggleVisibility(mainWindow);
            return { success: true };
        } catch (error) {
            console.error('Error toggling window visibility:', error);
            return { success: false, error: error.message };
        }
    });
}

module.exports = {
    createWindow,
    getDefaultKeybinds,
    updateGlobalShortcuts,
    setupWindowIpcHandlers,
};
