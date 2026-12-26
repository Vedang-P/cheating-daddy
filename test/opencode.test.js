// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
    AGENT_NAME,
    buildPromptBody,
    buildServerConfig,
    buildServerEnv,
    createAnswerTracker,
    describeError,
    describeRetry,
    findOpencodeBinary,
    parseSseStream,
    pickVariant,
    selectImageModels,
} = require('../src/utils/opencode');

async function collect(iterable) {
    const items = [];
    for await (const item of iterable) items.push(item);
    return items;
}

async function* chunks(...parts) {
    for (const part of parts) yield part;
}

test('parseSseStream joins lines split across chunks and skips bad data', async () => {
    const events = await collect(
        parseSseStream(
            chunks(
                'data: {"type":"server.connected","properties":{}}\n\nda',
                'ta: {"type":"a","properties":{"x":1}}\r\n\r\n',
                'data: not json\n\n',
                'data: {"type":"b","properties":{}}'
            )
        )
    );
    assert.deepEqual(
        events.map(event => event.type),
        ['server.connected', 'a', 'b']
    );
    assert.equal(events[1].properties.x, 1);
});

test('parseSseStream decodes byte chunks', async () => {
    const bytes = new TextEncoder().encode('data: {"type":"c","properties":{}}\n\n');
    const events = await collect(parseSseStream(chunks(bytes.slice(0, 10), bytes.slice(10))));
    assert.equal(events[0].type, 'c');
});

function updated(info) {
    return { type: 'message.updated', properties: { info } };
}

function part(fields) {
    return { type: 'message.part.updated', properties: { part: { sessionID: 'ses_1', ...fields } } };
}

function delta(partID, text, messageID = 'msg_a') {
    return { type: 'message.part.delta', properties: { sessionID: 'ses_1', messageID, partID, field: 'text', delta: text } };
}

test('answer tracker keeps only the assistant text of its own session', () => {
    const tracker = createAnswerTracker('ses_1');
    assert.equal(tracker.handle(updated({ id: 'msg_u', sessionID: 'ses_1', role: 'user' })), null);
    assert.equal(tracker.handle(part({ id: 'p_u', messageID: 'msg_u', type: 'text', text: 'What is 17 x 23?' })), null);
    assert.equal(tracker.handle(updated({ id: 'msg_a', sessionID: 'ses_1', role: 'assistant' })), null);

    assert.deepEqual(tracker.handle(part({ id: 'p_r', messageID: 'msg_a', type: 'reasoning', text: '' })), { type: 'thinking' });
    assert.equal(tracker.handle(delta('p_r', 'multiplying...')), null, 'thinking is reported once');

    assert.deepEqual(tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text', text: '' })), { type: 'text' });
    tracker.handle(delta('p_t', '17 x 23 '));
    tracker.handle(delta('p_t', '= 391'));
    assert.equal(tracker.answer(), '17 x 23 = 391');

    // Another session's events never leak in
    assert.equal(tracker.handle({ ...delta('p_t', ' (other)'), properties: { ...delta('p_t', ' (other)').properties, sessionID: 'ses_2' } }), null);
    assert.equal(tracker.answer(), '17 x 23 = 391');

    assert.deepEqual(tracker.handle({ type: 'session.idle', properties: { sessionID: 'ses_1' } }), { type: 'idle' });
    assert.equal(tracker.done, true);
});

test('answer tracker treats the final snapshot as the text and never shrinks it', () => {
    const tracker = createAnswerTracker('ses_1');
    tracker.handle(updated({ id: 'msg_a', sessionID: 'ses_1', role: 'assistant' }));
    tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text', text: '' }));
    tracker.handle(delta('p_t', 'Hello wor'));
    tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text', text: 'Hel' }));
    assert.equal(tracker.answer(), 'Hello wor', 'a stale shorter snapshot is ignored');
    tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text', text: 'Hello world' }));
    assert.equal(tracker.answer(), 'Hello world');
});

test('answer tracker keeps text that arrives before its part is announced', () => {
    const tracker = createAnswerTracker('ses_1');
    tracker.handle(updated({ id: 'msg_a', sessionID: 'ses_1', role: 'assistant' }));
    assert.equal(tracker.handle(delta('p_t', 'early ')), null);
    tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text' }));
    assert.equal(tracker.answer(), 'early ');
});

test('answer tracker reports text once it learns the message is the assistant reply', () => {
    const tracker = createAnswerTracker('ses_1');
    assert.equal(tracker.handle(part({ id: 'p_t', messageID: 'msg_a', type: 'text', text: 'Answer' })), null);
    assert.deepEqual(tracker.handle(updated({ id: 'msg_a', sessionID: 'ses_1', role: 'assistant' })), { type: 'text' });
    assert.equal(tracker.answer(), 'Answer');
});

test('answer tracker reports retries, model errors and input tokens', () => {
    const tracker = createAnswerTracker('ses_1');
    const retry = tracker.handle({
        type: 'session.status',
        properties: {
            sessionID: 'ses_1',
            status: {
                type: 'retry',
                attempt: 1,
                message: 'Free usage exceeded, subscribe to Go',
                action: { reason: 'free_tier_limit', title: 'Free limit reached' },
            },
        },
    });
    assert.equal(retry.type, 'retry');
    assert.equal(retry.reason, 'free_tier_limit');
    assert.match(describeRetry(retry), /used up its free allowance/);
    assert.match(describeRetry(retry), /OpenCode Go model/);
    assert.doesNotMatch(describeRetry(retry), /again later/, 'waiting does not help');

    const failed = tracker.handle(
        updated({
            id: 'msg_a',
            sessionID: 'ses_1',
            role: 'assistant',
            tokens: { input: 1200, cache: { read: 300 } },
            error: { name: 'APIError', data: { message: 'This API key has expired.', statusCode: 401 } },
        })
    );
    assert.equal(failed.type, 'error');
    assert.match(failed.message, /This API key has expired/);
    assert.equal(tracker.inputTokens, 1500);
});

test('answer tracker ignores an aborted message', () => {
    const tracker = createAnswerTracker('ses_1');
    assert.equal(
        tracker.handle(updated({ id: 'msg_a', sessionID: 'ses_1', role: 'assistant', error: { name: 'MessageAbortedError', data: {} } })),
        null
    );
    assert.equal(tracker.handle({ type: 'session.error', properties: { sessionID: 'ses_1', error: { name: 'MessageAbortedError' } } }), null);
});

test('describeError explains common failures', () => {
    assert.match(describeError({ name: 'MessageOutputLengthError', data: {} }), /output limit/);
    assert.match(describeError({ name: 'ProviderAuthError', data: { providerID: 'opencode', message: 'bad' } }), /could not sign in to opencode/);
    assert.match(describeError({ name: 'UnknownError', data: { message: 'boom' } }), /boom/);
    assert.match(describeError(null), /without details/);
});

const providers = {
    providers: [
        {
            id: 'opencode',
            models: {
                'deepseek-v4.1-flash-free': {
                    id: 'deepseek-v4.1-flash-free',
                    name: 'DeepSeek V4.1 Flash 1214 Free',
                    capabilities: { input: { image: true } },
                    cost: { input: 0, output: 0 },
                    variants: { low: {}, high: {}, max: {} },
                },
                'big-pickle': { id: 'big-pickle', name: 'Big Pickle', capabilities: { input: { image: false } }, cost: { input: 0, output: 0 } },
                'claude-opus-4-8': {
                    id: 'claude-opus-4-8',
                    name: 'Claude Opus 4.8',
                    capabilities: { input: { image: true } },
                    cost: { input: 5, output: 25 },
                },
                'old-free': {
                    id: 'old-free',
                    name: 'Old Free',
                    capabilities: { input: { image: true } },
                    cost: { input: 0, output: 0 },
                    status: 'deprecated',
                },
            },
        },
        {
            id: 'opencode-go',
            models: {
                'muse-ember-1.1': {
                    id: 'muse-ember-1.1',
                    name: 'Muse Ember 1.1',
                    capabilities: { input: { image: true } },
                    cost: { input: 0.07, output: 0.35 },
                },
            },
        },
        { id: 'huggingface', models: { x: { id: 'x', name: 'X', capabilities: { input: { image: true } }, cost: { input: 0, output: 0 } } } },
    ],
};

test('selectImageModels offers free and Go models that read images, free first', () => {
    const models = selectImageModels(providers);
    assert.deepEqual(
        models.map(model => model.id),
        ['opencode/deepseek-v4.1-flash-free', 'opencode-go/muse-ember-1.1']
    );
    assert.equal(models[0].free, true);
    assert.deepEqual(models[0].variants, ['low', 'high', 'max']);
    assert.equal(models[1].name, 'Muse Ember 1.1 (Go)');
});

test('pickVariant prefers the saved choice, then the fastest level', () => {
    assert.equal(pickVariant(['low', 'high', 'max'], 'max'), 'max');
    assert.equal(pickVariant(['low', 'high', 'max'], 'bogus'), 'low');
    assert.equal(pickVariant(['minimal', 'low', 'xhigh']), 'low');
    assert.equal(pickVariant(['none', 'high']), 'none');
    assert.equal(pickVariant(['high', 'max']), undefined);
    assert.equal(pickVariant(), undefined);
});

test('buildPromptBody sends text, an optional screenshot, and no tools', () => {
    const body = buildPromptBody({
        text: 'Answer this',
        image: { base64: 'QUJD', mime: 'image/jpeg' },
        system: 'Be brief',
        model: 'opencode-go/muse-ember-1.1',
        variant: 'low',
    });
    assert.equal(body.agent, AGENT_NAME);
    assert.deepEqual(body.model, { providerID: 'opencode-go', modelID: 'muse-ember-1.1' });
    assert.deepEqual(body.tools, { '*': false });
    assert.equal(body.system, 'Be brief');
    assert.equal(body.variant, 'low');
    assert.equal(body.parts[1].type, 'file');
    assert.equal(body.parts[1].url, 'data:image/jpeg;base64,QUJD');
    assert.throws(() => buildPromptBody({ text: 'x', model: 'no-provider' }), /not an OpenCode model ID/);
});

test('the server config switches every tool off and denies every permission', () => {
    const config = buildServerConfig('opencode/deepseek-v4.1-flash-free');
    assert.deepEqual(config.tools, { '*': false });
    assert.deepEqual(config.agent[AGENT_NAME].tools, { '*': false });
    for (const permission of [config.permission, config.agent[AGENT_NAME].permission]) {
        for (const name of ['read', 'edit', 'bash', 'webfetch', 'external_directory']) {
            assert.equal(permission[name], 'deny', name);
        }
    }
    assert.equal(config.share, 'disabled');
    assert.equal(config.autoupdate, false);
    assert.equal(config.small_model, 'opencode/deepseek-v4.1-flash-free');
});

test('the server environment isolates OpenCode from the user config', () => {
    const env = buildServerEnv(
        { PATH: '/usr/bin:/bin', OPENCODE_CONFIG: '/x.json', OPENCODE_CONFIG_CONTENT: '{}', HOME: '/Users/me' },
        '/data/config',
        'secret'
    );
    assert.equal(env.XDG_CONFIG_HOME, '/data/config');
    assert.equal(env.OPENCODE_SERVER_PASSWORD, 'secret');
    assert.equal(env.OPENCODE_CONFIG, undefined);
    assert.equal(env.OPENCODE_CONFIG_CONTENT, undefined);
    assert.ok(env.PATH.split(path.delimiter).includes('/opt/homebrew/bin'));
    assert.equal(env.HOME, '/Users/me');
});

test('findOpencodeBinary looks past a minimal PATH', () => {
    const found = findOpencodeBinary({
        env: { PATH: '/usr/bin:/bin' },
        home: '/Users/me',
        platform: 'darwin',
        isExecutable: candidate => candidate === '/opt/homebrew/bin/opencode',
    });
    assert.equal(found, '/opt/homebrew/bin/opencode');
    assert.equal(findOpencodeBinary({ env: { PATH: '' }, home: '/Users/me', platform: 'darwin', isExecutable: () => false }), null);
    assert.equal(
        findOpencodeBinary({
            env: { OPENCODE_BIN: '/custom/opencode', PATH: '' },
            home: '/h',
            platform: 'darwin',
            isExecutable: c => c === '/custom/opencode',
        }),
        '/custom/opencode'
    );
});

test('Windows locates the native OpenCode CLI under npm', () => {
    const file = 'C:/tools/node_modules/@opencode/cli/node_modules/@opencode/cli-windows-x64/bin/opencode.exe'.replaceAll('/', String.fromCharCode(92));
    assert.equal(findOpencodeBinary({platform:'win32',home:'C:/user',env:{PATH:'C:/tools'},isExecutable:f=>f===file}),file);
});
