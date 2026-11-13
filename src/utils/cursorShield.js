// Keeps the real mouse cursor out of the app window (Windows), so screen sharing never shows it moving over the app.
//
// A small helper (src/native/CursorShield.cs) holds the real cursor still just outside the window when it would
// enter, and reports the mouse movement, clicks and wheel; here they become mouse events inside the window, where
// privateCursor.js draws the cursor (the window is excluded from screen capture). Dragging the top bar moves the
// window. When the drawn cursor leaves the window, the real cursor reappears at that exit point.
//
// Safe by construction: if this app stops (or stops answering for 2 s), the helper gives the cursor back; if the
// helper stops, the mouse simply works normally again.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { screen, ipcMain } = require('electron');

let win = null;
let child = null;
let wanted = true; // the setting
let clickThrough = false;
let restarts = 0;
let timer = null;
let inside = false;
let drag = null; // { sx, sy, wx, wy }: moving the window with the top bar
const held = { L: false, R: false, M: false };
let lastClick = { t: 0, x: 0, y: 0, button: '', count: 0 };
let chain = Promise.resolve(); // events are handled in order (a press may need to ask the page something first)
let lastRect = '';
let lastState = '';

function helperPath() {
    const packaged = process.resourcesPath ? path.join(process.resourcesPath, 'CursorShield.exe') : '';
    if (packaged && fs.existsSync(packaged)) return packaged;
    return path.join(__dirname, '..', 'assets', 'CursorShield.exe');
}

function active() {
    return wanted && !clickThrough && !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
}

function write(line) {
    try {
        if (child && child.stdin.writable) child.stdin.write(line + '\n');
    } catch {
        // the helper is gone; it is restarted on exit
    }
}

// the window in physical screen pixels, and whether to shield it
function sync(force = false) {
    if (!child || !win || win.isDestroyed()) return;
    const r = screen.dipToScreenRect(win, win.getBounds());
    const rect = `rect ${Math.round(r.x)} ${Math.round(r.y)} ${Math.round(r.x + r.width)} ${Math.round(r.y + r.height)}`;
    if (force || rect !== lastRect) write((lastRect = rect));
    const state = active() ? 'on' : 'off';
    if (force || state !== lastState) write((lastState = state));
}

function toPage(sx, sy) {
    const p = screen.screenToDipPoint({ x: Number(sx), y: Number(sy) });
    const content = win.getContentBounds();
    return { x: Math.round(p.x - content.x), y: Math.round(p.y - content.y), sx: p.x, sy: p.y };
}

function modifiers() {
    const list = [];
    if (held.L) list.push('leftButtonDown');
    if (held.R) list.push('rightButtonDown');
    if (held.M) list.push('middleButtonDown');
    return list;
}

const BUTTONS = { L: 'left', R: 'right', M: 'middle' };

async function handle(line) {
    if (!win || win.isDestroyed()) return;
    if (process.env.CD_SHIELD_DEBUG) console.log('[CursorShield] <', line);
    const contents = win.webContents;
    const [kind, a, b, c] = line.trim().split(' ');
    if (kind === 'ready') {
        console.log('[CursorShield] ready');
        return;
    }
    if (kind === 'error') {
        console.warn('[CursorShield]', line);
        return;
    }
    if (kind === 'enter') {
        inside = true;
        const p = toPage(a, b);
        contents.sendInputEvent({ type: 'mouseEnter', x: p.x, y: p.y });
        contents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
        return;
    }
    if (kind === 'leave') {
        const p = toPage(a, b);
        inside = false;
        drag = null;
        // a button still held when leaving is let go, so nothing stays pressed in the page
        for (const key of Object.keys(held)) {
            if (held[key]) contents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: BUTTONS[key], clickCount: 1 });
            held[key] = false;
        }
        contents.sendInputEvent({ type: 'mouseLeave', x: p.x, y: p.y });
        contents.send('private-cursor-leave');
        return;
    }
    if (kind === 'move') {
        const p = toPage(a, b);
        if (drag) {
            // the window stays on its screen: a window reaching past the screen edge could not be left on that side
            const size = win.getBounds();
            let x = Math.round(drag.wx + (p.sx - drag.sx));
            let y = Math.round(drag.wy + (p.sy - drag.sy));
            const area = screen.getDisplayNearestPoint({ x: Math.round(p.sx), y: Math.round(p.sy) }).workArea;
            x = Math.min(Math.max(x, area.x), area.x + Math.max(0, area.width - size.width));
            y = Math.min(Math.max(y, area.y), area.y + Math.max(0, area.height - size.height));
            win.setPosition(x, y);
            sync();
            return;
        }
        contents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y, modifiers: modifiers() });
        return;
    }
    if (kind === 'down' || kind === 'up') {
        const key = a;
        const button = BUTTONS[key];
        if (!button) return;
        const p = toPage(b, c);
        if (kind === 'down') {
            // pressing the top bar moves the window (it is a drag area, which only real cursors can use)
            if (key === 'L') {
                let isDrag = false;
                try {
                    const zoom = contents.getZoomFactor() || 1;
                    isDrag = await contents.executeJavaScript(
                        `!!(window.privateCursor && window.privateCursor.dragRegionAt(${p.x / zoom}, ${p.y / zoom}))`,
                        true
                    );
                } catch {}
                if (isDrag) {
                    const bounds = win.getBounds();
                    drag = { sx: p.sx, sy: p.sy, wx: bounds.x, wy: bounds.y };
                    return;
                }
            }
            const now = Date.now();
            const again =
                lastClick.button === button && now - lastClick.t < 500 && Math.abs(lastClick.x - p.x) < 5 && Math.abs(lastClick.y - p.y) < 5;
            lastClick = { t: now, x: p.x, y: p.y, button, count: again ? Math.min(3, lastClick.count + 1) : 1 };
            held[key] = true;
            // a real click would give the window keyboard focus (to type in the text box)
            if (!win.isFocused()) win.focus();
            contents.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button, clickCount: lastClick.count, modifiers: modifiers() });
        } else {
            if (key === 'L' && drag) {
                drag = null;
                return;
            }
            if (!held[key]) return;
            held[key] = false;
            contents.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button, clickCount: lastClick.count, modifiers: modifiers() });
        }
        return;
    }
    if (kind === 'wheel' || kind === 'hwheel') {
        const p = toPage(b, c);
        const delta = Number(a); // 120 per notch; positive = away from the user (up) / to the right
        contents.sendInputEvent({
            type: 'mouseWheel',
            x: p.x,
            y: p.y,
            deltaX: kind === 'hwheel' ? -delta : 0,
            deltaY: kind === 'wheel' ? delta : 0,
            wheelTicksX: kind === 'hwheel' ? -delta / 120 : 0,
            wheelTicksY: kind === 'wheel' ? delta / 120 : 0,
            canScroll: true,
            hasPreciseScrollingDeltas: false,
        });
    }
}

function startHelper() {
    if (process.platform !== 'win32' || child) return;
    const exe = helperPath();
    if (!fs.existsSync(exe)) {
        console.warn('[CursorShield] helper not found:', exe);
        return;
    }
    child = spawn(exe, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    lastRect = '';
    lastState = '';
    let buffer = '';
    child.stdout.on('data', data => {
        buffer += data.toString('ascii');
        let index;
        while ((index = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, index).trim();
            buffer = buffer.slice(index + 1);
            if (line) chain = chain.then(() => handle(line)).catch(error => console.warn('[CursorShield]', error.message));
        }
    });
    child.on('error', error => console.warn('[CursorShield] could not start:', error.message));
    child.on('exit', code => {
        child = null;
        if (inside && win && !win.isDestroyed()) win.webContents.send('private-cursor-leave');
        inside = false;
        drag = null;
        if (code !== 0) console.warn('[CursorShield] helper stopped, code', code);
        // a crash is retried a few times; the mouse works normally meanwhile
        if (restarts < 3 && win && !win.isDestroyed()) {
            restarts += 1;
            setTimeout(startHelper, 1000);
        }
    });
    // the helper makes the window the active one on a click, as a real click would
    try {
        const handle = win.getNativeWindowHandle();
        write(`hwnd ${handle.length >= 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0)}`);
    } catch {}
    sync(true);
}

function start(window) {
    if (process.platform !== 'win32') return;
    win = window;
    try {
        wanted = require('../storage').getPreferences().privateCursor !== false;
    } catch {}
    startHelper();
    // alive signal + window position (cheap; the helper gives the cursor back if these stop)
    timer = setInterval(() => {
        write('beat');
        sync();
    }, 400);
    for (const event of ['move', 'resize', 'show', 'hide', 'minimize', 'restore', 'focus', 'blur']) win.on(event, () => sync());
    win.on('closed', stop);
    ipcMain.handle('cursor-shield-enabled', (_event, value) => {
        wanted = !!value;
        sync(true);
        return wanted;
    });
}

function setClickThrough(value) {
    clickThrough = !!value;
    sync(true);
}

function stop() {
    clearInterval(timer);
    timer = null;
    restarts = 99;
    if (child) {
        write('release');
        try {
            child.stdin.end();
        } catch {}
        const dying = child;
        setTimeout(() => {
            try {
                dying.kill();
            } catch {}
        }, 500);
    }
}

module.exports = { start, stop, setClickThrough, state: () => ({ running: !!child, wanted, clickThrough, inside, active: active() }) };
