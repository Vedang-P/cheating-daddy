// Run with Electron after building the Mac bar. Uses a disposable window only.
const { app, BrowserWindow } = require('electron');
const assert = require('node:assert/strict');

app.whenReady()
    .then(async () => {
        const configure = require('../native/mac-bar.node');
        const win = new BrowserWindow({ frame: false, show: false, transparent: true });
        const handle = win.getNativeWindowHandle();
        const click = () => assert.fail('unexpected click');
        assert.throws(() => configure(Buffer.alloc(handle.length), 53, click), /Unknown window/);
        assert.throws(() => configure(handle, NaN, click), /Invalid bar/);
        for (const height of [50, 53, 53, 0, 50]) {
            win.setIgnoreMouseEvents(height === 53);
            configure(handle, height, click);
            win.setSize(800 + height, 500);
            await new Promise(resolve => setTimeout(resolve, 30));
        }
        win.destroy();
        assert.ok(win.isDestroyed());
        console.log('Mac title bar lifecycle passed');
        app.exit(0);
    })
    .catch(error => {
        console.error(error);
        app.exit(1);
    });
