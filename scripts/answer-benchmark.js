// Exercise the real renderer on generated answers without starting audio or an AI session.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const assert = require('node:assert/strict');
app.whenReady()
    .then(async () => {
        const win = new BrowserWindow({
            show: false,
            webPreferences: { partition: 'answer-test', nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
        });
        for (const channel of ['storage:get-config', 'storage:get-preferences', 'storage:get-keybinds', 'get-app-version']) {
            ipcMain.handle(channel, () => ({ success: true, data: { onboarded: true, providerMode: 'local' } }));
        }
        await win.loadFile(path.join(__dirname, '../src/index.html'));
        const results = await win.webContents.executeJavaScript(`(async()=>{
        const root=document.querySelector('cheating-daddy-app');
        await root.updateComplete;
        root.currentView='assistant';
        await root.updateComplete;
        const view=root.shadowRoot.querySelector('assistant-view');
        const box=view.shadowRoot.querySelector('#responseContainer');
        const block='### Example\\n\\nSome **formatted text**, a list and a link.\\n\\n- Item A\\n- Item B\\n\\n';
        const long=block.repeat(60);
        root.addNewResponse(long);
        await root.updateComplete;await view.updateComplete;
        let calls=0;
        const render=view.renderMarkdown.bind(view);
        view.renderMarkdown=(...args)=>{calls++; return render(...args);};
        async function measure() {
            const start=performance.now();
            for(let i=1;i<=50;i++){
                root.updateCurrentResponse(long+'Token '+i);
                await root.updateComplete;await view.updateComplete;
                void box.scrollHeight;
            }
            return Math.round(performance.now()-start);
        }
        const first=box.firstElementChild;
        const live=await measure();
        const reused=box.firstElementChild===first;
        root.addNewResponse('next');
        await root.updateComplete;await view.updateComplete;
        root.shadowRoot.querySelector('.previous-answer').click();
        await root.updateComplete;await view.updateComplete;
        calls=0;
        const background=await measure();
        const hiddenCalls=calls;
        const latest=root.shadowRoot.querySelector('.jump-latest');
        if(!latest?.classList.contains('behind')||root.currentResponseIndex!==0) throw new Error('Review position changed');
        root.addNewResponse('third');
        await root.updateComplete;await view.updateComplete;
        if(root.currentResponseIndex!==0) throw new Error('New answer interrupted review');
        root.shadowRoot.querySelector('.next-answer').click();
        await root.updateComplete;await view.updateComplete;
        if(root.currentResponseIndex!==1 || !box.textContent.includes('Token 50')) throw new Error('Next answer failed');
        if(!latest) throw new Error('Missing jump to latest button');
        latest.click();
        await root.updateComplete;await view.updateComplete;
        const latestOK=root.currentResponseIndex===2 && box.textContent.includes('third') && latest.isConnected && !latest.disabled;
        root.addNewResponse('<b onclick="alert(0)">Safe</b><script>bad()<\/script><iframe></iframe>');
        await root.updateComplete;await view.updateComplete;
        return {live,background,hiddenCalls,reused,latestOK,safe:!!box.querySelector('b')&&!box.querySelector('script,iframe,[onclick]')};
    })()`);
        console.log(results);
        assert.ok(results.safe && results.latestOK && results.reused);
        assert.equal(results.hiddenCalls, 0);
        app.exit(0);
    })
    .catch(error => {
        console.error(error);
        app.exit(1);
    });
