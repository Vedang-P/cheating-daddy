const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createChunkReader, resample24kTo16k, detectSpeech } = require('../src/utils/pcm');

test('system audio handles partial, aligned and multiple frames in one write', () => {
    const frames = [];
    const read = createChunkReader(8, frame => frames.push(Buffer.from(frame)));
    const bytes = Buffer.from(Array.from({ length: 64 }, (_, i) => i));
    for (const [a, b] of [
        [0, 1],
        [1, 3],
        [3, 23],
        [23, 24],
        [24, 48],
        [48, 64],
    ])
        read(bytes.subarray(a, b));
    assert.equal(frames.length, 8);
    assert.deepEqual(Buffer.concat(frames), bytes);
});

test('resampling preserves linear interpolation across arbitrary chunk boundaries', () => {
    const bytes = Buffer.alloc(4800);
    for (let i = 0; i < 2400; i++) bytes.writeInt16LE(((i * 99) % 65536) - 32768, i * 2);
    const state = { resampleRemainder: Buffer.alloc(0) };
    const parts = [];
    for (let i = 0; i < bytes.length; i += 101) parts.push(resample24kTo16k(state, bytes.subarray(i, i + 101)));
    const output = Buffer.concat(parts);
    assert.equal(output.length, 3200);
    assert.equal(state.resampleRemainder.length, 0);
    for (let i = 0; i < 1600; i++) {
        const position = i * 1.5;
        assert.equal(
            output.readInt16LE(2 * i),
            Math.round((bytes.readInt16LE(2 * Math.floor(position)) + bytes.readInt16LE(2 * Math.ceil(position))) / 2)
        );
    }
});

test('speech keeps the first frame, rejects a single noise spike and tolerates a short pause', () => {
    const state = { isSpeaking: false };
    const quiet = Buffer.alloc(3200);
    const first = Buffer.alloc(3200, 1);
    const second = Buffer.alloc(3200, 2);
    detectSpeech(state, second, true);
    detectSpeech(state, quiet, false);
    detectSpeech(state, first, true);
    assert.equal(state.isSpeaking, false);
    detectSpeech(state, second, true);
    assert.deepEqual(state.speechBuffers, [first, second]);
    for (let i = 0; i < 9; i++) assert.equal(detectSpeech(state, quiet, false), undefined);
    detectSpeech(state, first, true);
    for (let i = 0; i < 9; i++) assert.equal(detectSpeech(state, quiet, false), undefined);
    assert.equal(detectSpeech(state, quiet, false), 'end');
    assert.equal(state.speechBytes, 21 * 3200);
});
