const test = require('node:test');
const assert = require('node:assert/strict');
const { createAutoScreenshots } = require('../src/utils/autoScreenshots');

function setup(capture) {
    const timers = new Set();
    const errors = [];
    const controller = createAutoScreenshots(capture, error => errors.push(error.message), {
        setInterval(fn, delay) {
            assert.equal(delay, 5000);
            timers.add(fn);
            return fn;
        },
        clearInterval: fn => timers.delete(fn),
    });
    return { ...controller, timers, errors };
}

test('auto screenshots start off, tell the model about cadence and skip busy ticks', async () => {
    let finish;
    let count = 0;
    const auto = setup(async prompt => {
        count++;
        assert.match(prompt, /Automatic screenshot.*5 seconds/);
        await new Promise(resolve => {
            finish = resolve;
        });
    });
    assert.equal(auto.timers.size, 0);
    auto.start();
    auto.start();
    assert.equal(auto.timers.size, 1);
    const [tick] = auto.timers;
    const pending = tick();
    await tick();
    assert.equal(count, 1);
    finish();
    await pending;
    auto.stop();
    await tick();
    assert.equal(count, 1);
    assert.equal(auto.timers.size, 0);
});

test('stopping invalidates a frame even if restarted during encoding', async () => {
    let sends = 0;
    const auto = setup(async (_, active) => {
        await Promise.resolve();
        if (active()) sends++;
    });
    auto.start();
    const pending = [...auto.timers][0]();
    auto.stop();
    auto.start();
    await pending;
    assert.equal(sends, 0);
    await [...auto.timers][0]();
    assert.equal(sends, 1);
});

test('capture errors stop the timer and surface once', async () => {
    const auto = setup(async () => {
        throw new Error('No screen');
    });
    auto.start();
    await [...auto.timers][0]();
    assert.deepEqual(auto.errors, ['No screen']);
    assert.equal(auto.timers.size, 0);
});

const { sameFrame, answerKey } = require('../src/utils/autoScreenshots');

test('screen comparison ignores pixel noise, but detects local changes and resizes', () => {
    const frame = { width: 100, height: 100, data: new Uint8ClampedArray(40000) };
    const next = { ...frame, data: new Uint8ClampedArray(40000).fill(3) };
    assert.equal(sameFrame(null, frame), false);
    assert.equal(sameFrame(frame, next), true);
    next.data.fill(255, 2000, 2040);
    assert.equal(sameFrame(frame, next), false);
    assert.equal(sameFrame(frame, { ...frame, width: 50 }), false);
});

test('automatic reply keys ignore presentation differences but preserve numeric answers', () => {
    assert.equal(answerKey('<p><b>481</b></p>'), answerKey('**481**.'));
    assert.notEqual(answerKey('481'), answerKey('518'));
    assert.equal(answerKey('**NO_CHANGE**'), 'NO_CHANGE');
});

test('busy ticks do not advance the frame baseline and a new session starts clean', async () => {
    const frames = [];
    const auto = setup(async (_prompt, _active, { previous }) => {
        frames.push(previous);
        if (frames.length === 2) return undefined;
        return 'accepted';
    });
    auto.start();
    const [tick] = auto.timers;
    await tick();
    await tick();
    await tick();
    auto.stop();
    auto.start();
    await [...auto.timers][0]();
    assert.deepEqual(frames, [null, 'accepted', 'accepted', null]);
});
