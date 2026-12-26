// Exercise History and Usage with temporary, synthetic sessions only.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const dir = process.env.ACTIVITY_BUILD || path.resolve(__dirname, '..');
const storage = require(path.join(dir, 'src/storage'));
const home = fs.mkdtempSync(path.join(require('os').tmpdir(), 'activity-test-'));
const original = process.env.HOME;
app.setPath('userData', home);
const pause = ms => new Promise(r => setTimeout(r, ms));
app.whenReady()
    .then(async () => {
        process.env.HOME = home;
        // On Windows os.homedir() reads the native profile path even if HOME is set.
        require('node:os').homedir = () => home;
        assert(storage.getConfigDir().startsWith(home + path.sep));
        const id = String(Date.now() - 120000);
        const now = Date.now();
        const event = {
            provider: 'Codex',
            model: 'gpt-6.1-terra',
            effort: 'medium',
            source: 'Speech',
            timestamp: now - 40000,
            status: 'answered',
            tokens: 673,
            ms: 2500,
        };
        storage.saveSession(id, {
            profile: 'Interview',
            conversationHistory: [
                { ...event, transcription: 'How do you handle a production outage?', ai_response: 'First, **stabilize** the service.' },
            ],
            screenAnalysisHistory: [{ timestamp: now - 60000, response: 'The result is $x^2$.', source: 'Screenshot', model: 'gpt-6.1-terra' }],
            usage: [
                { ...event, source: 'Screenshot', timestamp: now - 60000 },
                event,
                { ...event, source: 'Auto screenshot', timestamp: now - 2000, status: 'suppressed' },
            ],
        });
        storage.saveSession(String(now - 86400000), {
            profile: 'Meeting',
            conversationHistory: [{ transcription: 'Summarize our next steps', ai_response: 'Schedule a review.', timestamp: now - 86400000 }],
        });
        for (const ch of ['get-config', 'get-preferences', 'get-keybinds'])
            ipcMain.handle('storage:' + ch, () => ({ success: true, data: { onboarded: true, providerMode: 'local' } }));
        ipcMain.handle('get-app-version', () => require(path.join(dir, 'package.json')).version);
        ipcMain.handle('storage:get-all-sessions', async (_, q) => ({ success: true, data: await storage.getAllSessions(q) }));
        ipcMain.handle('storage:get-session', (_, key) => ({ success: true, data: storage.getSession(key) }));
        ipcMain.handle('storage:edit-session', (_, key, patch) => ({ success: storage.editSession(key, patch) }));
        ipcMain.handle('storage:delete-session', (_, key) => ({ success: storage.deleteSession(key) }));
        const w = new BrowserWindow({
            show: false,
            width: 820,
            height: 650,
            webPreferences: { partition: 'activity-test', nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
        });
        const run = code => w.webContents.executeJavaScript(code);
        const act = async code => {
            await run(code + ';void 0');
            await pause(150);
        };
        const capture = async name => {
            if (process.env.ACTIVITY_PREVIEW)
                fs.writeFileSync(path.join(process.env.ACTIVITY_PREVIEW, name + '.png'), (await w.webContents.capturePage()).toPNG());
        };
        w.webContents.on('console-message', (_, level, t) => {
            if (level > 1) console.log(t.slice(0, 130));
        });
        await w.loadFile(path.join(dir, 'src/index.html'));
        await pause(250);
        await act("window.root=document.querySelector('cheating-daddy-app').shadowRoot;root.querySelector('[title=History]').click()");
        await act(
            "window.view=()=>root.querySelector('history-view,usage-view').shadowRoot;window.button=text=>Array.from(view().querySelectorAll('button')).find(b=>b.innerText===text)"
        );
        assert.equal(await run("view().querySelectorAll('.item').length"), 2);
        await capture('history');
        await act("window.search=view().querySelector('input');search.value='stabilize';search.dispatchEvent(new Event('input'))");
        await pause(200);
        assert.equal(await run("view().querySelectorAll('.item').length"), 1);
        await act("view().querySelector('.star').click()");
        assert.equal(storage.getSession(id).pinned, true);
        await act("view().querySelector('.open').click()");
        assert(await run("!!view().querySelector('article .katex')"));
        assert(await run("view().querySelector('article').innerText.includes('Screenshot')"));
        await act("button('Rename').click()");
        await act("view().querySelector('[name=title]').value='On-call practice';button('Save').click()");
        assert.equal(storage.getSession(id).title, 'On-call practice');
        await capture('thread');
        await act("root.querySelector('[title=Usage]').click()");
        assert(await run("view().querySelector('.stats').innerText.includes('4')"));
        await act("button('Input').click()");
        await capture('usage');
        assert(await run("view().innerText?.includes('Auto screenshot')||view().textContent.includes('Auto screenshot')"));
        await act("view().querySelector('.session').click()");
        await act("button('Delete').click()");
        await act("button('Delete permanently').click()");
        assert.equal(storage.getSession(id), null);
        assert.equal((await storage.getAllSessions()).length, 1);
        console.log('PASS search, pin, timeline, math, rename, usage, drill-down and deletion');
    })
    .then(() => finish(0))
    .catch(e => {
        console.error(e);
        finish(1);
    });
function finish(code) {
    process.env.HOME = original;
    app.once('quit', () => {
        try {
            fs.rmSync(home, { recursive: true, force: true, maxRetries: 3 });
        } catch {}
    });
    app.exit(code);
}
