// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { OpencodeService, describeServiceError, findServiceCli, readServiceInfo, selectServiceModels } = require('../src/utils/opencode-service');

const PASSWORD = 'test-password';

function tempDir(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeServiceFile(info) {
    const file = path.join(tempDir('cd-service-'), 'service.json');
    fs.writeFileSync(file, JSON.stringify(info));
    return file;
}

test('the service file is read only when it points at this computer', () => {
    assert.deepEqual(readServiceInfo(writeServiceFile({ url: 'http://127.0.0.1:4321', password: 'p', version: '2.6.4' })), {
        url: 'http://127.0.0.1:4321',
        password: 'p',
        version: '2.6.4',
    });
    assert.equal(readServiceInfo(writeServiceFile({ url: 'https://example.com:443', password: 'p' })), null);
    assert.equal(readServiceInfo(writeServiceFile({ url: 'http://127.0.0.1:4321' })), null, 'no password');
    assert.equal(readServiceInfo(path.join(os.tmpdir(), 'no-such-service.json')), null);
});

test("the newest copy of the OpenCode app's command is used to start its service", () => {
    const dir = tempDir('cd-cli-');
    for (const folder of ['2.5.9-arm64-aaa', '2.10.0-arm64-bbb', '2.6.4-arm64-ccc', 'notes']) {
        fs.mkdirSync(path.join(dir, folder));
        if (folder !== 'notes') fs.writeFileSync(path.join(dir, folder, 'opencode-cli'), '');
    }
    assert.equal(findServiceCli(dir), path.join(dir, '2.10.0-arm64-bbb', 'opencode-cli'));
    assert.equal(findServiceCli(path.join(dir, 'missing')), null);
});

test('the menu lists free OpenCode models and Go models that read screenshots', () => {
    const model = (providerID, id, name, extra = {}) => ({
        providerID,
        id,
        name,
        enabled: true,
        capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
        cost: [{ input: 0, output: 0 }],
        variants: [{ id: 'low' }, { id: 'high' }],
        ...extra,
    });
    const models = selectServiceModels({
        data: [
            model('opencode-go', 'glm-5.4', 'GLM-5.4', { cost: [{ input: 1.4, output: 4.4 }] }),
            model('opencode', 'deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash 1214 Free'),
            model('opencode', 'pricey', 'Paid Zen model', { cost: [{ input: 3, output: 15 }] }),
            model('opencode', 'text-only-free', 'Text only', { capabilities: { tools: true, input: ['text'], output: ['text'] } }),
            model('opencode', 'off-free', 'Disabled', { enabled: false }),
            model('huggingface', 'other', 'Other provider'),
        ],
    });
    assert.deepEqual(models, [
        { id: 'opencode/deepseek-v4.1-flash-free', name: 'DeepSeek V4.1 Flash 1214 Free', free: true, variants: ['low', 'high'] },
        { id: 'opencode-go/glm-5.4', name: 'GLM-5.4 (Go)', free: false, variants: ['low', 'high'] },
    ]);
});

test('a used-up free allowance says when OpenCode resets it', () => {
    const message = describeServiceError(
        { type: 'provider.free-limit', message: 'Free usage limit reached.', status: 429, retryAfterMs: 4115000 },
        Date.UTC(2026, 11, 19, 12, 0)
    );
    assert.match(message, /used up its free allowance/);
    assert.match(message, /resets in about 1 h 9 min \(around /);
    assert.match(message, /OpenCode Go model/);
    assert.match(describeServiceError({ type: 'provider.free-limit', message: 'x', retryAfterMs: 600000 }), /about 10 minutes/);
    assert.match(describeServiceError({ type: 'auth', message: 'bad key', status: 401 }), /signed in in the OpenCode app/);
    assert.equal(describeServiceError({ type: 'other', message: 'Model overloaded' }), 'Model overloaded');
});

// A stand-in for the OpenCode service: records requests and plays a script of events after each question
function fakeService() {
    const requests = [];
    const streams = new Set();
    const state = { script: [], instructionsStatus: 200 };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => (body += chunk));
        req.on('end', () => {
            const authorized = req.headers.authorization === 'Basic ' + Buffer.from(`opencode:${PASSWORD}`).toString('base64');
            const url = new URL(req.url, 'http://x');
            const record = { method: req.method, path: url.pathname, query: url.searchParams, body: body ? JSON.parse(body) : null };
            requests.push(record);
            if (!authorized) return res.writeHead(401).end('{"message":"Authentication required"}');
            const json = (status, data) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));

            if (req.method === 'GET' && url.pathname === '/api/model/default') return json(200, { data: {} });
            if (req.method === 'GET' && url.pathname === '/api/event') {
                res.writeHead(200, { 'Content-Type': 'text/event-stream' });
                res.flushHeaders();
                streams.add(res);
                res.on('close', () => streams.delete(res)); // the request itself 'closes' as soon as it is read
                return;
            }
            if (req.method === 'POST' && url.pathname === '/api/session') return json(200, { data: { id: 'ses_1' } });
            if (url.pathname.endsWith('/instructions/entries/cheating-daddy')) return json(state.instructionsStatus, {});
            if (req.method === 'POST' && url.pathname === '/api/session/ses_1/prompt') {
                json(200, { data: { id: 'msg_user', delivery: 'steer' } });
                setTimeout(() => {
                    for (const event of state.script) {
                        for (const stream of streams) stream.write(`data: ${JSON.stringify(event)}\n\n`);
                    }
                }, 20);
                return;
            }
            if (req.method === 'DELETE') return res.writeHead(204).end();
            return json(200, {});
        });
    });
    return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () => {
            const serviceFile = writeServiceFile({ url: `http://127.0.0.1:${server.address().port}`, password: PASSWORD });
            const service = new OpencodeService({ workspace: tempDir('cd-ws-'), serviceFile, cliDir: tempDir('cd-nocli-') });
            resolve({ service, requests, state, close: () => new Promise(done => (server.closeAllConnections(), server.close(done))) });
        })
    );
}

const ev = (type, data) => ({ id: 'evt_x', created: 0, type, data: { sessionID: 'ses_1', ...data } });

test('a question streams its answer through the service, with every tool asking first', async () => {
    const fake = await fakeService();
    try {
        fake.state.script = [
            ev('session.idle', {}), // left over from before this question
            ev('session.text.delta', { sessionID: 'ses_other', assistantMessageID: 'msg_o', ordinal: 0, delta: 'not ours' }),
            ev('session.execution.started', {}),
            ev('session.text.delta', { assistantMessageID: 'msg_a', ordinal: 0, delta: 'Hello' }),
            ev('session.text.delta', { assistantMessageID: 'msg_a', ordinal: 0, delta: ' world' }),
            ev('session.execution.succeeded', {}),
        ];
        await fake.service.start();
        const sessionId = await fake.service.createSession('Cheating Daddy');
        const seen = [];
        const result = await fake.service.prompt(
            sessionId,
            {
                text: 'What is 2+2?',
                system: 'Be brief',
                model: 'opencode/deepseek-v4.1-flash-free',
                variant: 'low',
                image: { base64: 'QUJD', mime: 'image/jpeg' },
            },
            { onText: text => seen.push(text) }
        );
        assert.equal(result.text, 'Hello world');
        assert.ok(result.inputTokens >= 1200, 'the screenshot counts toward context rotation');
        assert.deepEqual(seen, ['Hello', 'Hello world']);

        const created = fake.requests.find(r => r.method === 'POST' && r.path === '/api/session');
        // Tools stay available but must ask (OpenCode refuses free models for sessions with no tools), and are refused
        assert.deepEqual(created.body.permissions, [{ action: '*', resource: '*', effect: 'ask' }]);
        assert.equal(created.body.title, 'Cheating Daddy');
        const model = fake.requests.find(r => r.path === '/api/session/ses_1/model');
        assert.deepEqual(model.body, { model: { providerID: 'opencode', id: 'deepseek-v4.1-flash-free', variant: 'low' } });
        const instructions = fake.requests.find(r => r.path.endsWith('/instructions/entries/cheating-daddy'));
        assert.match(instructions.body.value, /^Be brief\n\nDo not use any tools/);
        const prompt = fake.requests.find(r => r.path === '/api/session/ses_1/prompt');
        assert.equal(prompt.body.text, 'What is 2+2?');
        assert.deepEqual(prompt.body.files, [{ uri: 'data:image/jpeg;base64,QUJD', name: 'screenshot.jpg', source: { type: 'inline' } }]);
        const events = fake.requests.find(r => r.path === '/api/event');
        assert.ok(events.query.getAll('types').includes('session.text.delta'));
        const next = await fake.service.prompt(sessionId, { text: 'More' });
        assert.ok(next.inputTokens > result.inputTokens, 'successive turns accumulate');
    } finally {
        await fake.close();
    }
});

test('a used-up free allowance fails at once, and the question is interrupted', async () => {
    const fake = await fakeService();
    try {
        fake.state.script = [
            ev('session.execution.started', {}),
            ev('session.step.failed', {
                assistantMessageID: 'msg_a',
                error: { type: 'provider.free-limit', message: 'Free usage limit reached.', status: 429, retryAfterMs: 600000 },
            }),
        ];
        await fake.service.start();
        const sessionId = await fake.service.createSession();
        await assert.rejects(
            fake.service.prompt(sessionId, { text: 'Hi', model: 'opencode/deepseek-v4.1-flash-free' }),
            error => error.code === 'free_limit' && /resets in about 10 minutes/.test(error.message)
        );
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.ok(fake.requests.some(r => r.path === '/api/session/ses_1/interrupt'));
    } finally {
        await fake.close();
    }
});

test('a tool permission request is refused, and old services get the instructions inline', async () => {
    const fake = await fakeService();
    try {
        fake.state.instructionsStatus = 404;
        fake.state.script = [
            ev('session.execution.started', {}),
            ev('permission.asked', { id: 'per_1', action: 'bash', resources: ['ls'] }),
            ev('session.text.delta', { assistantMessageID: 'msg_a', ordinal: 0, delta: 'Done' }),
            ev('session.execution.succeeded', {}),
        ];
        await fake.service.start();
        const sessionId = await fake.service.createSession();
        const result = await fake.service.prompt(sessionId, { text: 'Question', system: 'Rules' });
        assert.equal(result.text, 'Done');
        await new Promise(resolve => setTimeout(resolve, 50));
        const reply = fake.requests.find(r => r.path === '/api/session/ses_1/permission/per_1/reply');
        assert.equal(reply.body.decision, 'reject');
        assert.match(reply.body.message, /Answer directly/, 'the model is told to carry on without tools');
        const prompt = fake.requests.find(r => r.path === '/api/session/ses_1/prompt');
        assert.match(prompt.body.text, /^Rules\n\nDo not use any tools[^\n]*\n\n---\n\nQuestion$/);
    } finally {
        await fake.close();
    }
});

test("without the service or the OpenCode app's command, starting explains what to do", async () => {
    const service = new OpencodeService({
        workspace: tempDir('cd-ws-'),
        serviceFile: writeServiceFile({ url: 'http://127.0.0.1:9', password: 'p' }),
        cliDir: tempDir('cd-nocli-'),
    });
    await assert.rejects(service.start(), /Open the OpenCode app/);
});
