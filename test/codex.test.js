const test = require('node:test');
const assert = require('node:assert/strict');
const { choices, validate, CodexChat, DEFAULT_MODEL, DEFAULT_EFFORT, inputParts } = require('../src/utils/codex');

const terra = {
    model: 'gpt-6.1-terra',
    displayName: 'GPT-6.1 Terra',
    inputModalities: ['text', 'image'],
    supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'ultra' }],
};
test('Codex defaults use Terra medium and show only available image models', () => {
    const list = choices([terra, { ...terra, hidden: true }, { ...terra, inputModalities: ['text'] }]);
    assert.deepEqual(list, [{ value: 'gpt-6.1-terra', label: 'GPT-6.1 Terra', efforts: ['medium', 'ultra'] }]);
    assert.equal(validate(list, DEFAULT_MODEL, DEFAULT_EFFORT), list[0]);
    assert.throws(() => validate(list, 'other', 'medium'));
    assert.throws(() => validate(list, DEFAULT_MODEL, 'max'));
});
test('Codex rejects API key or missing login before listing models', async () => {
    for (const account of [null, { type: 'apiKey' }]) {
        const chat = Object.create(CodexChat.prototype);
        chat.send = () => {};
        chat.request = async method => {
            assert.notEqual(method, 'model/list');
            return { account };
        };
        await assert.rejects(chat.load(), /codex login/);
    }
});
test('Codex passes screenshot bytes inline', () => {
    assert.deepEqual(
        inputParts([
            { type: 'image', source: { data: 'abc' } },
            { type: 'text', text: 'question' },
        ]),
        [
            { type: 'image', url: 'data:image/jpeg;base64,abc' },
            { type: 'text', text: 'question', text_elements: [] },
        ]
    );
});
test('Codex streams cumulative text only for the active turn and passes the selected effort', async () => {
    const chat = Object.assign(Object.create(CodexChat.prototype), { threadId: 'a', model: 'other', effort: 'ultra' });
    let sent;
    chat.request = async (method, params) => {
        sent = params;
        return { turn: { id: 't' } };
    };
    const updates = [];
    const result = chat.ask([{ type: 'text', text: 'hi' }], 'hi', { onText: t => updates.push(t) });
    await Promise.resolve();
    for (const [turnId, delta] of [
        ['t', 'one'],
        ['old', 'stale'],
        ['t', ' two'],
    ])
        chat.receive({ method: 'item/agentMessage/delta', params: { threadId: 'a', turnId, delta, itemId: 'i' } });
    chat.receive({ method: 'turn/completed', params: { threadId: 'a', turn: { id: 't', status: 'completed' } } });
    assert.equal(await result, 'one two');
    assert.deepEqual(updates, ['one', 'one two']);
    assert.equal(sent.effort, 'ultra');
    assert.equal(sent.model, 'other');
});
test('Codex starts an isolated ephemeral thread with no tools', async () => {
    const chat = Object.create(CodexChat.prototype);
    chat.load = async () => ({ models: choices([terra]) });
    chat.request = async (method, p) => {
        assert.equal(method, 'thread/start');
        assert.equal(p.ephemeral, true);
        assert.equal(p.isolatedDynamicTools, true);
        assert.deepEqual(p.dynamicTools, []);
        assert.deepEqual(p.environments, []);
        assert.equal(p.developerInstructions, 'test context');
        assert.ok(p.baseInstructions);
        return { thread: { id: 'thread' }, model: p.model, modelProvider: p.modelProvider };
    };
    await chat.start({ systemPrompt: 'test context' });
    assert.equal(chat.threadId, 'thread');
});
