const test = require('node:test');
const assert = require('node:assert/strict');
const { codexWindows, claudeWindows, estimate, tracker, report, minutes } = require('../src/utils/limits');
const end = Date.now() + 3600000;
const rows = (used, scope = '') => [{ used, end, label: '5 hour', scope }];
test('Codex reads only reported percentages and converts reset seconds', () => {
    const data = {
        rateLimits: {
            primary: { usedPercent: 0, windowDurationMins: 300, resetsAt: end / 1000 },
            secondary: { usedPercent: null, windowDurationMins: 10080 },
        },
        accountId: 'private',
    };
    assert.deepEqual(codexWindows(data), rows(0));
    assert.deepEqual(codexWindows({}), []);
});
test('Claude keeps precise usage and honors a blocked model and missing quota', () => {
    const windows = claudeWindows({
        rate_limits: {
            five_hour: { utilization: 4, utilization_precise: 4.3 },
            seven_day_opus: { utilization: 100, utilization_precise: 99.9 },
            seven_day: { utilization: null },
        },
    });
    assert.equal(windows.length, 2);
    assert.equal(windows[0].used, 4.3);
    assert.equal(estimate(windows, { model: 'claude-opus', count: 0 }), 0);
    assert.equal(estimate(windows, { model: 'claude-sonnet', count: 0 }), null);
});
test('ETA requires comparable windows and a measurable change', () => {
    const sample = { before: rows(10), after: rows(14), model: 'a', count: 4 };
    assert.equal(estimate(rows(20), sample), 80);
    assert.equal(estimate(rows(20), { ...sample, count: 2 }), null);
    assert.equal(estimate(rows(20), { ...sample, after: rows(11) }), null);
    assert.equal(estimate(rows(20), sample, end), null);
    assert.equal(estimate(rows(8), sample), null);
    assert.equal(estimate([{ ...rows(20)[0], end: end + 1000 }], sample), null);
    assert.equal(estimate(rows(20, 'other'), sample), null);
});
test('shorter remaining quota wins across shared limits', () => {
    const pair = (a, b) => [...rows(a), { ...rows(b)[0], label: '7 day' }];
    assert.equal(estimate(pair(25, 98), { model: 'x', count: 6, before: pair(12, 90), after: pair(18, 92) }), 6);
});
test('usage samples are isolated by model and effort, and failed reads are harmless', async t => {
    t.mock.method(Date, 'now', () => end - 3600000);
    let used = 10;
    const observe = tracker('codex', 'model', 'medium', async () => rows(used));
    await observe();
    Date.now.mock.mockImplementation(() => end - 3500000);
    used = 16;
    for (let i = 0; i < 3; i++) await observe(true);
    const models = [{ value: 'model' }, { value: 'other' }];
    assert.deepEqual(
        report('codex', models, 'medium', rows(20)).models.map(m => m.budget),
        [40, null]
    );
    assert.equal(report('codex', models, 'high', rows(20)).models[0].budget, null);
    await tracker('codex', 'other', 'high', async () => {
        throw Error('offline');
    })();
});
test('Go estimates use published counts, with no fictitious free quota', () => {
    const go = require('../src/utils/go-estimates.json');
    assert.equal(go.length, 32);
    assert.deepEqual(go.find(r => r[0] === 'DeepSeek V4.1 Flash 1214').slice(1), [43300, 86700]);
    assert.equal(minutes(426, 5), 35);
    assert.equal(minutes(426, 30), 213);
    assert.equal(minutes(null, 5), null);
});
