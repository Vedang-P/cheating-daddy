// Test the actual Electron renderer without capturing a desktop or contacting an answer provider.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
const sample = String.raw`For the LCM question on screen (Q42), the correct option is **A: \(X = 3\)**.

If \(X = 3\), the two-digit number \(X6\) becomes \(36\). Writing both in prime factors:

\[
36 = 2^2 \times 3^2,\qquad 54 = 2 \times 3^3
\]

So:

\[
\text{LCM}(36,54) = 2^2 \times 3^3 = 4 \times 27 = 108
\]

This matches the given LCM, so \(X = 3\).

**Spoken wording:** “If \(X\) is 3, the number is 36. The LCM of 36 and 54 is 108, so \(X\) must be 3 — option A.”`;
app.whenReady()
    .then(async () => {
        const win = new BrowserWindow({
            width: 800,
            height: 590,
            show: false,
            webPreferences: { partition: 'math-test', nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
        });
        for (const channel of [
            'storage:get-config',
            'storage:get-preferences',
            'storage:get-keybinds',
            'get-app-version',
            'storage:get-all-sessions',
        ]) {
            ipcMain.handle(channel, () => ({
                success: true,
                data: channel === 'storage:get-all-sessions' ? [] : { onboarded: true, providerMode: 'local' },
            }));
        }
        win.webContents.on('console-message', (_, level, text) => {
            if (level >= 2) console.log(text.slice(0, 250));
        });
        const run = code => win.webContents.executeJavaScript(code);
        await win.loadFile(path.join(__dirname, '../src/index.html'));
        await run(`window.root=document.querySelector('cheating-daddy-app');root.currentView='assistant';void 0`);
        await new Promise(r => setTimeout(r, 300));
        const show = async text =>
            run(`(async()=>{
 const view=root.shadowRoot.querySelector('assistant-view');
 root.updateCurrentResponse(${JSON.stringify(text)});
 await root.updateComplete;await view.updateComplete;
 const box=view.shadowRoot.querySelector('#responseContainer');
 return {inline:box.querySelectorAll('.answer-inline .katex').length,display:box.querySelectorAll('.katex-display').length,code:box.querySelector('code')?.textContent,unsafe:!!box.querySelector('script,iframe,[onclick],[href^="javascript:"]'),text:box.innerText.slice(0,95)};
 })()`);
        assert.equal((await show('6.')).text.trim(), '6.');
        assert.equal((await show('83.')).text.trim(), '83.');
        const q = await show(sample);
        console.log(q);
        await run('document.fonts.ready.then(()=>true)');
        await new Promise(r => setTimeout(r, 300));
        if (process.env.MATH_PREVIEW) require('fs').writeFileSync(process.env.MATH_PREVIEW, (await win.webContents.capturePage()).toPNG());
        assert.equal(q.inline, 7);
        assert.equal(q.display, 2);
        await run("window.oldMath=root.shadowRoot.querySelector('assistant-view').shadowRoot.querySelector('.katex');void 0");
        await show(sample + '\n\nNext line.');
        assert.ok(await run('oldMath.isConnected'));
        win.setSize(700, 480);
        await show('\\[' + 'x^2 + '.repeat(30) + 'y^2=1\\]');
        assert.ok(
            await run(
                "(()=>{const eq=root.shadowRoot.querySelector('assistant-view').shadowRoot.querySelector('.answer-display');return eq.scrollWidth<=eq.clientWidth+1;})()"
            )
        );
        const broken = sample.replaceAll('\\[', '[\\').replaceAll('\n\\]', '\\\n]');
        assert.equal((await show(broken)).display, 2);
        assert.equal((await show('Price $10 and $20.')).inline, 0);
        const code = await show('`$x^2$` and $x_1$\n\n$$\\frac{1}{2}$$');
        assert.equal(code.code, '$x^2$');
        assert.equal(code.inline, 1);
        assert.equal(code.display, 1);
        assert.equal((await show('\\(x^')).inline, 0);
        assert.equal((await show('\\(x^2\\)')).inline, 1);
        assert.equal((await show('<b onclick="bad()">hello</b> $\\href{javascript:bad}{x}$')).unsafe, false);
        const count = await run(
            `(()=>{const saved=document.createElement('saved-answer');saved.answer=${JSON.stringify(sample)};return saved.querySelectorAll('.katex').length;})()`
        );
        assert.equal(count, 9);
        console.log('PASS math, streaming, history, currency, code and safety');
        app.exit(0);
    })
    .catch(error => {
        console.error(error);
        app.exit(1);
    });
