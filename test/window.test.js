// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

// A stand-in for Electron, so window.js can run here: it records shortcuts, IPC handlers and window calls
let cursor = { x: 200, y: 300 };
const shortcuts = new Map();
const ipcHandlers = new Map();
const fakeElectron = {
    BrowserWindow: class {
        constructor(options) {
            this.options = options;
            this.webContents = {
                session: {
                    setDisplayMediaRequestHandler: handler => {
                        this.handleCapture = handler;
                    },
                },
                setWindowOpenHandler() {},
                on() {},
                once() {},
            };
        }
        setContentProtection() {}
        setAlwaysOnTop() {}
        setVisibleOnAllWorkspaces() {}
        setHiddenInMissionControl() {}
        setSkipTaskbar() {}
        on() {}
        loadFile() {}
    },
    desktopCapturer: { getSources: async () => [{ id: 'test-display' }] },
    globalShortcut: {
        register: (accelerator, handler) => (shortcuts.set(accelerator, handler), true),
        unregister: accelerator => shortcuts.delete(accelerator),
        unregisterAll: () => shortcuts.clear(),
        isRegistered: accelerator => shortcuts.has(accelerator),
    },
    ipcMain: { on: (channel, handler) => ipcHandlers.set(channel, handler), handle: (channel, handler) => ipcHandlers.set(channel, handler) },
    screen: { getCursorScreenPoint: () => cursor, getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }) },
};
const windowModule = path.join(__dirname, '../src/utils/window.js');
const electronPath = require.resolve('electron', { paths: [path.dirname(windowModule)] });
require.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: fakeElectron };
const { getDefaultKeybinds, setupWindowIpcHandlers, updateGlobalShortcuts } = require(windowModule);

test('click-through only works during a session, and Home always takes clicks again', async t => {
    const calls = [];
    const window = {
        getContentBounds: () => ({ x: 100, y: 100, width: 700 }),
        isDestroyed: () => false,
        setIgnoreMouseEvents: (...args) => calls.push(['ignoreMouse', ...args]),
        setAlwaysOnTop: () => {},
        setVisibleOnAllWorkspaces: () => {},
        webContents: { send: (channel, value) => calls.push([channel, value]) },
    };
    const keybinds = getDefaultKeybinds();
    const toggle = keybinds.toggleClickThrough;

    updateGlobalShortcuts(
        keybinds,
        window,
        () => {},
        () => {}
    );
    setupWindowIpcHandlers(() => window);
    const viewChanged = view => ipcHandlers.get('view-changed')({}, view);

    assert.equal(shortcuts.has(toggle), false, `${toggle} is left to the system on Home`);
    assert.equal(shortcuts.has(keybinds.previousResponse), false);
    assert.equal(shortcuts.has(keybinds.moveLeft), false);
    assert.ok(shortcuts.has(keybinds.nextStep), 'other shortcuts stay registered');

    viewChanged('assistant');
    assert.equal(shortcuts.has(toggle), true, 'registered when a session goes live');
    assert.equal(shortcuts.has(keybinds.previousResponse), true);
    assert.equal(shortcuts.has(keybinds.moveLeft), true);
    const handler = shortcuts.get(toggle);
    t.after(() => viewChanged('main'));
    assert.deepEqual(calls.slice(-2), [
        ['ignoreMouse', true],
        ['click-through-toggled', true],
    ]);

    cursor = { x: 200, y: 125 };
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.deepEqual(calls.at(-1), ['ignoreMouse', false], 'the bar stays draggable');
    cursor.y = 300;
    await new Promise(resolve => setTimeout(resolve, 70));
    assert.deepEqual(calls.at(-1), ['ignoreMouse', true]);
    handler();
    assert.deepEqual(calls.at(-1), ['click-through-toggled', false]);
    ipcHandlers.get('toggle-click-through')({ sender: window.webContents });
    assert.deepEqual(calls.at(-1), ['click-through-toggled', true]);
    viewChanged('main');
    assert.equal(shortcuts.has(toggle), false, 'released when the session ends');
    assert.deepEqual(calls.slice(-2), [
        ['ignoreMouse', false],
        ['click-through-toggled', false],
    ]);

    const before = calls.length;
    handler(); // a stale press after the session must do nothing
    assert.equal(calls.length, before);

    // Shortcuts set up again mid-session (new keybinds) keep click-through available
    viewChanged('assistant');
    updateGlobalShortcuts(
        keybinds,
        window,
        () => {},
        () => {}
    );
    assert.equal(shortcuts.has(toggle), true);
    viewChanged('main');
});

test('Mac windows use a memory-only partition and display capture uses the window session', async () => {
    const win = require(windowModule).createWindow();
    const partition = win.options.webPreferences.partition;
    if (process.platform === 'darwin') {
        assert.ok(partition && !partition.startsWith('persist:'));
    } else assert.equal(partition, undefined);
    const capture = await new Promise(resolve => win.handleCapture({ audioRequested: true }, resolve));
    assert.equal(capture.video.id, 'test-display');
    assert.equal(capture.audio, 'loopback');
    const silent = await new Promise(resolve => win.handleCapture({ audioRequested: false }, resolve));
    assert.equal(silent.audio, undefined);
});

test('Windows maximize, restore and visibility act on the active window', async () => {
    let maximized = false,
        minimized = true;
    const win = {
        webContents: {},
        isDestroyed: () => false,
        isMaximized: () => maximized,
        maximize: () => (maximized = true),
        unmaximize: () => (maximized = false),
        isMinimized: () => minimized,
        restore: () => (minimized = false),
        show() {},
    };
    setupWindowIpcHandlers(() => win);
    const toggle = ipcHandlers.get('window-toggle-maximize');
    toggle({ sender: {} });
    assert.equal(maximized, false);
    toggle({ sender: win.webContents });
    assert.equal(maximized, true);
    toggle({ sender: win.webContents });
    assert.equal(maximized, false);
    await ipcHandlers.get('toggle-window-visibility')({});
    assert.equal(minimized, false);
    if (process.platform === 'win32') assert.equal(getDefaultKeybinds().emergencyErase, '');
});
