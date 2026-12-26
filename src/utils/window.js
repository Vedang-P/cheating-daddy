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
        const { x, y } = screen.getCursorScreenPoint();
        const bounds = mainWindow.getContentBounds();
        // 50px live bar plus the app shell's 1px margin and 2px border.
        const overBar = x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + Math.round(53 * (mainWindow.webContents.getZoomFactor?.() || 1));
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
    let windowWidth = DEFAULT_MAIN_WINDOW_SIZE.width;
    let windowHeight = DEFAULT_MAIN_WINDOW_SIZE.height;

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
            desktopCapturer.getSources({ types: ['screen'] }).then(
                sources => callback(sources.length ? { video: sources[0], ...(request.audioRequested ? {audio: 'loopback'} : {}) } : null),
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
        emergencyErase: isMac ? 'Cmd+Shift+E' : 'Ctrl+Shift+E',
    };
}

function updateGlobalShortcuts(keybinds, mainWindow, sendToRenderer, endSession) {
    console.log('Updating global shortcuts with:', keybinds);

    // Unregister all existing shortcuts
    globalShortcut.unregisterAll();

    const primaryDisplay = screen.getPrimaryDisplay();
    const { width, height } = primaryDisplay.workAreaSize;
    const moveIncrement = Math.floor(Math.min(width, height) * 0.1);

    const movementActions = {
        moveUp: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX, currentY - moveIncrement);
        },
        moveDown: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX, currentY + moveIncrement);
        },
        moveLeft: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX - moveIncrement, currentY);
        },
        moveRight: () => {
            if (!mainWindow.isVisible()) return;
            const [currentX, currentY] = mainWindow.getPosition();
            mainWindow.setPosition(currentX + moveIncrement, currentY);
        },
    };

    Object.keys(movementActions).forEach(action => {
        const keybind = keybinds[action];
        if (keybind) {
            try {
                globalShortcut.register(keybind, movementActions[action]);
                console.log(`Registered ${action}: ${keybind}`);
            } catch (error) {
                console.error(`Failed to register ${action} (${keybind}):`, error);
            }
        }
    });

    // Register toggle visibility shortcut
    if (keybinds.toggleVisibility) {
        try {
            globalShortcut.register(keybinds.toggleVisibility, () => {
                if (mainWindow.isVisible()) {
                    mainWindow.hide();
                } else {
                    mainWindow.showInactive();
                }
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
            globalShortcut.register(keybinds.nextStep, async () => {
                console.log('Next step shortcut triggered');
                try {
                    // Determine the shortcut key format
                    const isMac = process.platform === 'darwin';
                    const shortcutKey = isMac ? 'cmd+enter' : 'ctrl+enter';

                    // Use the new handleShortcut function
                    mainWindow.webContents.executeJavaScript(`
                        cheatingDaddy.handleShortcut('${shortcutKey}');
                    `);
                } catch (error) {
                    console.error('Error handling next step shortcut:', error);
                }
            });
            console.log(`Registered nextStep: ${keybinds.nextStep}`);
        } catch (error) {
            console.error(`Failed to register nextStep (${keybinds.nextStep}):`, error);
        }
    }

    // Register previous response shortcut
    if (keybinds.previousResponse) {
        try {
            globalShortcut.register(keybinds.previousResponse, () => {
                console.log('Previous response shortcut triggered');
                sendToRenderer('navigate-previous-response');
            });
            console.log(`Registered previousResponse: ${keybinds.previousResponse}`);
        } catch (error) {
            console.error(`Failed to register previousResponse (${keybinds.previousResponse}):`, error);
        }
    }

    // Register next response shortcut
    if (keybinds.nextResponse) {
        try {
            globalShortcut.register(keybinds.nextResponse, () => {
                console.log('Next response shortcut triggered');
                sendToRenderer('navigate-next-response');
            });
            console.log(`Registered nextResponse: ${keybinds.nextResponse}`);
        } catch (error) {
            console.error(`Failed to register nextResponse (${keybinds.nextResponse}):`, error);
        }
    }

    // Register scroll up shortcut
    if (keybinds.scrollUp) {
        try {
            globalShortcut.register(keybinds.scrollUp, () => {
                console.log('Scroll up shortcut triggered');
                sendToRenderer('scroll-response-up');
            });
            console.log(`Registered scrollUp: ${keybinds.scrollUp}`);
        } catch (error) {
            console.error(`Failed to register scrollUp (${keybinds.scrollUp}):`, error);
        }
    }

    // Register scroll down shortcut
    if (keybinds.scrollDown) {
        try {
            globalShortcut.register(keybinds.scrollDown, () => {
                console.log('Scroll down shortcut triggered');
                sendToRenderer('scroll-response-down');
            });
            console.log(`Registered scrollDown: ${keybinds.scrollDown}`);
        } catch (error) {
            console.error(`Failed to register scrollDown (${keybinds.scrollDown}):`, error);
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

            if (mainWindow.isVisible()) {
                mainWindow.hide();
            } else {
                mainWindow.showInactive();
            }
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
