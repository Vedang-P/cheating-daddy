const test = require('node:test');
const assert = require('node:assert/strict');
const { indexSession, aggregate, breakdown, timeline } = require('../src/utils/activity');
const { createProviderCache } = require('../src/utils/providerCache');
const { accountAction } = require('../src/utils/codex');
const data = {
    profile: 'Interview',
    conversationHistory: [{ transcription: 'Where is the moon?', ai_response: 'In orbit.', timestamp: 25 }],
    screenAnalysisHistory: [{ response: 'Compare the tides', timestamp: 12, model: 'old-model' }],
};
test('legacy answers remain searchable and are ordered chronologically', () => {
    const { summary, search } = indexSession(data, '123');
    assert.deepEqual(
        timeline(data).map(i => i.timestamp),
        [12, 25]
    );
    assert.equal(summary.preview, 'Where is the moon?');
    for (const word of ['orbit', 'moon', 'tides', 'interview', 'old-model']) assert(search.includes(word));
    assert.equal(aggregate([summary]).legacy, 2);
    assert.equal(aggregate([summary]).tokenCount, 0);
    assert.equal(aggregate([summary]).average, null);
});
test('Usage distinguishes suppressed requests from displayed replies and excludes unknown token counts', () => {
    const entry = { timestamp: 123, provider: 'Codex', source: 'Speech', status: 'answered', ms: 700, tokens: 98 };
    const sessions = [
        indexSession(
            {
                ...data,
                usage: [
                    entry,
                    { ...entry, source: 'Auto screenshot', status: 'suppressed', ms: 100, tokens: null },
                    { ...entry, provider: 'Claude', status: 'failed' },
                    { ...entry, timestamp: 22 },
                ],
            },
            '123'
        ).summary,
    ];
    const stats = aggregate(sessions, 100, 'Codex');
    assert.equal(stats.rows.length, 2);
    assert.equal(stats.sessions, 1);
    assert.equal(stats.tokenCount, 1);
    assert.equal(stats.tokens, 98);
    assert.equal(stats.average, 700);
    assert.equal(breakdown(stats.rows, 'status').length, 2);
    assert.equal(breakdown(stats.rows, 'provider')[0].count, 2);
});
test('cache coalesces concurrent checks and clears on account change, refresh, expiry or failure', async t => {
    let now = 0;
    t.mock.method(Date, 'now', () => now);
    const cache = createProviderCache(100);
    let calls = 0;
    const read = () => ++calls;
    assert.deepEqual(await Promise.all([cache.get('a', read), cache.get('a', read)]), [1, 1]);
    assert.equal(await cache.get('a', read), 1);
    assert.equal(await cache.get('a', read, true), 2);
    now = 200;
    assert.equal(await cache.get('a', read), 3);
    cache.clear();
    assert.equal(await cache.get('a', read), 4);
    await cache.get('b', () => ({ error: 'no' }));
    assert.equal(await cache.get('b', read), 5);
});
test('account change uses the Codex browser flow, ignores unrelated completions and closes the client', async () => {
    const calls = [];
    const client = {
        initialize: async () => {},
        request: async (method, p) => {
            calls.push(method);
            if (method === 'account/login/start') {
                assert.deepEqual(p, { type: 'chatgpt' });
                return { authUrl: 'https://auth.openai.com/authorize', loginId: 'abc' };
            }
        },
        close() {
            calls.push('close');
        },
    };
    const signIn = await accountAction(
        'login',
        url => {
            assert.equal(new URL(url).hostname, 'auth.openai.com');
            client.loginComplete({ loginId: 'wrong', success: false });
            client.loginComplete({ loginId: 'abc', success: true });
        },
        () => client
    );
    assert(signIn.success);
    assert((await accountAction('logout', null, () => client)).success);
    assert.deepEqual(calls, ['account/login/start', 'close', 'account/logout', 'close']);
});
test('account change rejects untrusted login domains', async () => {
    const result = await accountAction(
        'login',
        () => assert.fail(),
        () => ({ initialize: async () => {}, request: async () => ({ authUrl: 'https://example.org', loginId: 'abc' }), close() {} })
    );
    assert(!result.success);
});
test('history paths cannot escape their directory', () => {
    const s = require('../src/storage');
    for (const id of ['../preferences', '1.json', '', 123, null]) assert.throws(() => s.getSession(id), /Invalid session/);
});

test('past skipped answers preserve the question without presenting a control message', () => {
    const old = { conversationHistory: [{ transcription: 'A question', ai_response: 'NO_CHANGE', timestamp: 1 }], screenAnalysisHistory: [] };
    const [item] = timeline(old);
    assert.equal(item.unanswered, true);
    assert.equal(item.question, 'A question');
    assert(!item.answer.includes('NO_CHANGE'));
    const row = indexSession(old, '1');
    assert.equal(row.summary.messageCount, 0);
    assert.equal(row.summary.usage[0].status, 'suppressed');
    assert.equal(old.conversationHistory[0].ai_response, 'NO_CHANGE');
});
