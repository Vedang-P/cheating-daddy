// Run via Electron. Uses the real free model and a generated canvas. No desktop,
// microphone, user instructions or saved history are sent to the model.
const { app, BrowserWindow, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const storage = require('../src/storage');
const { DEFAULT_MODEL, stopOpencodeServer } = require('../src/utils/opencode');
const prefs = { providerMode: 'opencode', opencodeModel: DEFAULT_MODEL, whisperModel: storage.getPreferences().whisperModel };
storage.getPreferences = () => prefs;
let saved;
storage.saveSession = (_, data) => {
    saved = data;
    return true;
};
const assistant = require('../src/utils/assistant');
const local = require('../src/utils/localai');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-screen-check-'));
app.setPath('userData', profile);

async function check() {
    const win = new BrowserWindow({ show: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
    const run = code => win.webContents.executeJavaScript(code);
    const sends = [];
    let lastImage;
    const send = local.sendLocalImage;
    local.sendLocalImage = async (data, prompt, auto) => {
        assert.equal(auto, true);
        assert.match(prompt, /5 seconds/);
        lastImage = data;
        sends.push(Date.now());
        const result = await send(data, prompt, auto);
        console.log('Screen result', result);
        return result;
    };
    for (const name of [
        'storage:get-config',
        'storage:get-preferences',
        'storage:get-keybinds',
        'storage:save-session',
        'get-app-version',
        'storage:get-all-sessions',
    ]) {
        ipcMain.handle(name, () => ({ success: true, data: { onboarded: true, ...prefs } }));
    }
    const file = path.join(profile, 'Example resume.pdf');
    await win.loadURL('data:text/html,' + encodeURIComponent('<h1>Alex Example</h1><p>Project: Atlas</p><p>Reduced build times by 62 percent.</p>'));
    fs.writeFileSync(file, await win.webContents.printToPDF({}));
    ipcMain.handle('resume:select', () => require('../src/utils/resume').selectResume({ showOpenDialog: async () => ({ filePaths: [file] }) }, win));
    ipcMain.handle('storage:update-preference', (_, key, value) => {
        if (key === 'resumeText') prefs.resumeText = value;
        return { success: true };
    });
    assistant.setupAssistantIpcHandlers();
    await win.loadFile(path.join(__dirname, '../src/index.html'));
    await wait(300);
    await run("window.root=document.querySelector('cheating-daddy-app'); root.currentView='ai-customize'");
    await wait(200);
    await run("window.custom=root.shadowRoot.querySelector('ai-customize-view'); custom.shadowRoot.querySelector('button.primary').click()");
    for (let i = 0; i < 50 && !(await run('!!custom._draft')); i++) await wait(100);
    assert.equal(prefs.resumeText, undefined);
    assert.match(await run('custom._draft'), /Atlas/);
    await run("custom.shadowRoot.querySelector('button.primary').click()");
    await wait(250);
    assert.match(prefs.resumeText, /62 percent/);
    assert.equal(await run("ipcRenderer.invoke('initialize-opencode','interview','')"), true);
    await run(`root.currentView='assistant'; root.sessionActive=true;
        const canvas=document.createElement('canvas');canvas.width=960;canvas.height=540;
        mediaStream=canvas.captureStream(2);
        window.task='What is 37 times 13?';
        const ctx=canvas.getContext('2d');
        window.paint=setInterval(()=>{
            ctx.fillStyle='white';ctx.fillRect(0,0,960,540);
            ctx.fillStyle='black';ctx.font='bold 42px sans-serif';ctx.fillText(task,45,150);
            ctx.fillText('Reply with only the number.',45,230);
        },250);`);
    await run("root.shadowRoot.querySelector('.auto').click()");
    async function expectAnswer(index, pattern) {
        for (let i = 0; i < 90; i++) {
            await wait(500);
            const { answers, active, problems } = await run('({answers:root.responses,active:root._autoScreenshots,problems:root._captureProblems})');
            if (index < 3 && !active) throw new Error(JSON.stringify(problems));
            if (answers[index]) {
                assert.match(answers[index], pattern);
                return;
            }
        }
        throw new Error('Timed out waiting for answer ' + index);
    }
    await expectAnswer(0, /\b481\b/);
    await wait(10500);
    assert.equal(sends.length, 1, 'unchanged frames consumed quota');
    await run("task='What is 37 times 14?'");
    await expectAnswer(1, /\b518\b/);
    await run("task='By what percent did Atlas cut build times?'");
    await expectAnswer(2, /\b62\b/);
    await run("root.shadowRoot.querySelector('.auto').click();clearInterval(paint);mediaStream.getTracks().forEach(t=>t.stop())");
    await wait(5300);
    assert.equal(sends.length, 3);
    assert.equal(await run('root.responses.length'), 3);
    // Even an unchanged screenshot must never silence the next direct question.
    const repeated = await send(lastImage, require('../src/utils/autoScreenshots').AUTO_PROMPT, true);
    assert.equal(repeated.suppressed, true);
    if (process.platform === 'darwin') {
        const file = path.join(profile, 'voice.wav');
        require('node:child_process').execFileSync('/usr/bin/say', [
            '-v',
            'Samantha',
            '-r',
            '145',
            '--file-format=WAVE',
            '--data-format=LEI16@24000',
            '-o',
            file,
            'What is the capital city of France? Please give only the name of the city.',
        ]);
        const wav = fs.readFileSync(file);
        const start = wav.indexOf('data') + 8;
        assert(start > 7 && wav.length > start + 48000);
        const audio = Buffer.concat([wav.subarray(start), Buffer.alloc(96000)]);
        for (let i = 0; i + 4800 <= audio.length; i += 4800) local.processLocalAudio(audio.subarray(i, i + 4800), 'system');
        await expectAnswer(3, /Paris/i);
        console.log('PASS: synthetic speech after a repeated frame produced Paris.');
    }
    await run("ipcRenderer.invoke('send-text-message','What is 23 times 7? Answer with only the number.')");
    await expectAnswer(process.platform === 'darwin' ? 4 : 3, /\b161\b/);
    const manual = await send(lastImage, 'Answer the question visible here, even if repeated.', false);
    assert.match(manual.text, /\b62\b/);
    assert(!saved.conversationHistory.some(t => t.ai_response.includes('NO_CHANGE')));
    assert(!saved.screenAnalysisHistory.some(t => t.response.includes('NO_CHANGE')));
    console.log('PASS: repeated auto frame suppressed, then direct text and manual screenshot answered.');
    await run("root.currentView='ai-customize'");
    await wait(200);
    await run("custom=root.shadowRoot.querySelector('ai-customize-view');custom.shadowRoot.querySelector('.resume-actions button').click()");
    await wait(100);
    await run("custom.shadowRoot.querySelector('button.danger').click()");
    await wait(200);
    assert.equal(prefs.resumeText, '');
    console.log('PASS: three answers including imported resume, no repeat sends.');
}

app.whenReady().then(async () => {
    let status = 1;
    try {
        await check();
        status = 0;
    } catch (error) {
        console.error(error);
    } finally {
        await local.shutdown();
        stopOpencodeServer();
        app.exit(status);
    }
});
