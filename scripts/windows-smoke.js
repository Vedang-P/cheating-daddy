// Exercise the real UI with synthetic data. No capture, account access or writes to the user's profile.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path'),
    fs = require('node:fs'),
    os = require('node:os'),
    assert = require('node:assert/strict');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'window-test-'));
app.setPath('userData', temp);
const prefs = { providerMode: 'codex', fontSize: 'medium', backgroundTransparency: 0.8 };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const responses = {
    'storage:get-preferences': () => ({ success: true, data: prefs }),
    'storage:get-config': () => ({ success: true, data: { onboarded: true } }),
    'storage:get-keybinds': () => ({ success: true, data: null }),
    'storage:get-all-sessions': () => ({ success: true, data: [] }),
    'storage:update-preference': (_, k, v) => {
        prefs[k] = v;
        return { success: true };
    },
    'get-app-version': () => require('../package.json').version,
    'codex:inspect': () => ({
        email: 'example@example.org',
        workspace: 'Test workspace',
        models: [{ value: 'gpt-6.1-terra', label: 'Terra', efforts: ['low', 'medium', 'high'] }],
    }),
    'setup:check': () => [],
    'opencode:list-models': () => ({
        success: true,
        models: [{ id: 'opencode/deepseek-v4.1-flash-free', name: 'Example', free: true, variants: [] }],
    }),
    'claude:status': () => ({ available: true, loggedIn: false }),
    'close-session': () => ({ success: true }),
    'send-text-message': () => ({ success: false, error: 'Synthetic failure' }),
    'limits:read': () => ({ windows: [], models: [] }),
};
for (const [name, fn] of Object.entries(responses)) ipcMain.handle(name, fn);
app.whenReady()
    .then(async () => {
        const w = new BrowserWindow({
            show: false,
            frame: false,
            transparent: true,
            webPreferences: { offscreen: true, nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
        });
        const wc = w.webContents,
            run = code => wc.executeJavaScript(code);
        const errors = [];
        wc.on('console-message', event => {
            if (event.level === 'error') errors.push(event.message.slice(0, 180));
        });
        await w.loadFile(path.join(process.env.ACTIVITY_BUILD || path.resolve(__dirname, '..'), 'src/index.html'));
        await pause(250);
        await run(
            "window.ui=document.querySelector('cheating-daddy-app');window.root=ui.shadowRoot;window.page=()=>root.querySelector('.content-inner > *')?.shadowRoot;void 0"
        );
        for (const width of [700, 820, 1100]) {
            w.setSize(width, width === 700 ? 320 : width === 820 ? 600 : 800);
            for (const view of ['main', 'customize', 'ai-customize', 'limits', 'history', 'usage', 'feedback', 'help', 'setup', 'assistant']) {
                await run("ui.navigate('" + view + "');void 0");
                if (view === 'assistant')
                    await run(
                        "ui.statusText='Listening for audio';ui.addNewResponse({text:'**Example** text with math $x^2$.' ,question:'A sample question'});void 0"
                    );
                await pause(175);
                await run('new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
                const overflow = await run(
                    `[...root.querySelectorAll('.content,.live-bar,.live-bar-right,.content-inner'),...page().querySelectorAll('.unified-page, .form-group, .surface, .input-bar, .main-container')].filter(x=>x.clientWidth && x.scrollWidth>x.clientWidth+2).map(x=>[x.className,x.scrollWidth-x.clientWidth])`
                );
                assert.deepEqual(overflow, [], JSON.stringify({ width, view, overflow }));
                if (view === 'customize') {
                    assert.equal(await run("page().querySelectorAll('.slider-value')[1].textContent.trim()"), '20px');
                    assert.equal(await run("getComputedStyle(page().querySelector('select')).colorScheme"), 'dark');
                }
                if (view === 'main')
                    assert.ok(
                        await run(
                            "page().querySelector('.page-title').getBoundingClientRect().top>=root.querySelector('.top-drag-bar').getBoundingClientRect().bottom"
                        )
                    );
                if (view === 'assistant') {
                    assert.equal(await run("!!page().querySelector('.katex')"), true);
                    assert.equal(await run("!!root.querySelector('.sidebar')"), false);
                    assert.equal(await run("getComputedStyle(page().querySelector('#responseContainer')).fontSize"), '20px');
                    await run("ui.addNewResponse('another');void 0");
                    await run("root.querySelector('.previous-answer').click()");
                    assert.equal(await run('ui.currentResponseIndex'), await run('ui.responses.length-2'));
                    await run("root.querySelector('.jump-latest').click()");
                    assert.equal(await run('ui.currentResponseIndex'), await run('ui.responses.length-1'));
                }
                if (view === 'ai-customize') {
                    const bad = await run(`cheatingDaddy.theme.getAll().filter(t=>{
         cheatingDaddy.theme.apply(t.value,0.8);
         return Array.from(page().querySelectorAll('[aria-pressed=true],button.primary')).some(b=>{
           const style=getComputedStyle(b);
           return style.color===style.backgroundColor;
         });
      }).map(t=>t.value)`);
                    assert.deepEqual(bad, []);
                    await run("cheatingDaddy.theme.apply('dark',0.8)");
                }
                if (process.env.UI_PREVIEW)
                    fs.writeFileSync(path.join(process.env.UI_PREVIEW, view + width + '.png'), (await wc.capturePage()).toPNG());
            }
        }
        await run("ui.navigate('main');void 0");
        await pause(100);
        for (const mode of ['local', 'claude', 'opencode', 'codex']) {
            await run("page().host._saveMode('" + mode + "')");
            await pause(100);
            assert.ok(await run("!!page().querySelector('.start-button')"));
        }
        await run("ui.navigate('ai-customize');void 0");
        await pause(80);
        await run("page().host._saveContext('one');page().host._saveContext('latest');ui.navigate('main');void 0");
        await pause(100);
        assert.equal(prefs.customPrompt, 'latest');
        const starts = await run(`(async()=>{
    let starts=0;
    cheatingDaddy.initializeCodex = async ()=>{starts++;return true};
    cheatingDaddy.startCapture=()=>{};
    await Promise.all([ui.handleStart(),ui.handleStart()]);
    await ui.updateComplete;
    return starts;
 })()`);
        assert.equal(starts, 1);
        assert.equal(
            await run(
                `(async()=>{const input=page().querySelector('#textInput');input.value='Draft';await page().host.handleSendText();return input.value})()`
            ),
            'Draft'
        );
        await run('Promise.all([ui.handleClose(),ui.handleClose()])');
        assert.equal(await run('ui.currentView'), 'main');
        assert.equal(await run('Object.keys(ui._captureProblems).length'), 0);
        await run("ui.navigate('onboarding');void 0");
        await pause(100);
        await run("root.querySelector('onboarding-view').shadowRoot.querySelector('.btn-primary').click()");
        await pause(100);
        assert.ok(await run("!!root.querySelector('onboarding-view').shadowRoot.querySelector('textarea')"));
        assert.deepEqual(
            errors.filter(e => e !== 'Failed to send text message: Synthetic failure'),
            []
        );
        console.log('PASS Windows views');
        app.exit(0);
    })
    .catch(e => {
        console.error(e);
        app.exit(1);
    });
app.on('quit', () => {
    try {
        fs.rmSync(temp, { force: true, recursive: true, maxRetries: 3 });
    } catch (e) {
        if (!['EPERM', 'EBUSY'].includes(e.code)) throw e;
    }
});
