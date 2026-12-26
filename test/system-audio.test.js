// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { describeAudioFailure, probeSystemAudio, screenRecordingHint } = require('../src/utils/system-audio');

// The real helper prints these on stdout before it starts recording
const HELPER_START = 'Checking permissions...\n✅ Permissions OK\n';

test('a capture that fails after its permission check is not called a permission problem', () => {
    const failed = describeAudioFailure(
        `${HELPER_START}Fatal error: The operation couldn't be completed. (com.apple.ScreenCaptureKit.SCStreamErrorDomain error -3818.)`,
        'stopped (exit code 1)',
        true
    );
    assert.match(failed, /^macOS would not start system audio capture\./);
    assert.match(failed, /Privacy & Security > Microphone/);

    const generic = describeAudioFailure(HELPER_START, 'stopped (exit code 1)', true);
    assert.equal(generic, 'System audio capture stopped (exit code 1).', 'the helper status lines are not shown as the reason');
});

test('an outright refusal points at Screen & System Audio Recording', () => {
    const denied = describeAudioFailure(
        'Checking permissions...\n❌ Screen recording permission required!\nPermission denied. Exiting.',
        'stopped (exit code 1)',
        true
    );
    assert.match(denied, /permission to record the screen and system audio/);
    assert.match(denied, /Screen & System Audio Recording, then quit and reopen the app\.$/);
});

test('the npm start note only appears when running from source', () => {
    assert.match(screenRecordingHint(false), /npm start/);
    assert.doesNotMatch(screenRecordingHint(true), /npm start/);
});

function fakeHelper(script) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-audio-helper-'));
    const file = path.join(dir, 'SystemAudioDump');
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
}

test('the test recording passes once audio arrives', {skip: process.platform === 'win32' && 'Requires POSIX shell and /dev/zero'}, async () => {
    const helperPath = fakeHelper("printf 'Checking permissions...\\n'; head -c 20000 /dev/zero; sleep 5");
    assert.deepEqual(await probeSystemAudio({ helperPath, timeoutMs: 3000, packaged: true }), { ok: true });
});

test('the test recording explains a helper that gives up', {skip: process.platform === 'win32' && 'Requires POSIX shell and /dev/zero'}, async () => {
    const helperPath = fakeHelper(
        "printf 'Checking permissions...\\n'; echo 'Fatal error: (com.apple.ScreenCaptureKit.SCStreamErrorDomain error -3818.)' >&2; exit 1"
    );
    const result = await probeSystemAudio({ helperPath, timeoutMs: 3000, packaged: true });
    assert.equal(result.ok, false);
    assert.equal(result.status, 'failed');
    assert.match(result.message, /Microphone/);
});

test('the test recording reports silence, and a missing helper', {skip: process.platform === 'win32' && 'Requires POSIX shell and /dev/zero'}, async () => {
    const silent = await probeSystemAudio({ helperPath: fakeHelper("printf 'Checking permissions...\\n'; sleep 5"), timeoutMs: 300, packaged: true });
    assert.equal(silent.status, 'silent');

    const missing = await probeSystemAudio({ helperPath: path.join(os.tmpdir(), 'no-such-helper-here'), timeoutMs: 3000, packaged: true });
    assert.equal(missing.status, 'failed');
    assert.match(missing.message, /Could not start the system audio helper/);
});
