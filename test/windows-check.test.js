const test = require('node:test'),
    assert = require('node:assert/strict');
const { checkWindowsCapture } = require('../src/utils/windows-check');
function stream(audio = true) {
    const track = () => ({
        readyState: 'live',
        stop() {
            this.readyState = 'ended';
        },
    });
    const v = track(),
        a = track();
    return { getAudioTracks: () => (audio ? [a] : []), getVideoTracks: () => [v], getTracks: () => (audio ? [a, v] : [v]) };
}
test('Speaker Only gets a frame and loopback, checks the input list without opening a mic', async () => {
    const display = stream();
    let opened = false;
    const result = await checkWindowsCapture({
        audioMode: 'speaker_only',
        devices: {
            getDisplayMedia: async () => display,
            getUserMedia: async () => {
                opened = true;
            },
            enumerateDevices: async () => [{ kind: 'audioinput' }],
        },
        frame: async () => true,
    });
    assert.deepEqual(
        Object.values(result).map(r => r.status),
        ['ok', 'ok', 'ok']
    );
    assert.equal(opened, false);
    assert(display.getTracks().every(t => t.readyState === 'ended'));
});
test('missing loopback and denied input fail independently of the picture', async () => {
    const display = stream(false);
    const result = await checkWindowsCapture({
        audioMode: 'both',
        devices: {
            getDisplayMedia: async () => display,
            getUserMedia: async () => {
                throw Error('denied');
            },
        },
        frame: async () => true,
    });
    assert.deepEqual(
        Object.values(result).map(r => r.status),
        ['ok', 'error', 'error']
    );
});
test('timed-out capture closes late streams too', async () => {
    let resolve;
    const late = new Promise(r => (resolve = r)),
        display = stream(),
        mic = stream();
    const result = await checkWindowsCapture({
        audioMode: 'mic_only',
        devices: { getDisplayMedia: () => late, getUserMedia: async () => mic },
        timeoutMs: 10,
    });
    assert.equal(result.screen.status, 'error');
    assert.equal(result.microphone.status, 'ok');
    resolve(display);
    await new Promise(r => setImmediate(r));
    assert([...display.getTracks(), ...mic.getTracks()].every(t => t.readyState === 'ended'));
});
