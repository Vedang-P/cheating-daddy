// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    PRIVACY_PANES,
    checkBasics,
    claudeCheck,
    microphoneCheck,
    openPrivacySettings,
    screenCheck,
    whisperCheck,
} = require('../src/utils/setup-check');

test('screen recording: allowed is fine, anything else offers System Settings', () => {
    assert.equal(screenCheck('granted', 'darwin').status, 'ok');
    for (const status of ['denied', 'not-determined', 'restricted', 'unknown']) {
        const row = screenCheck(status, 'darwin');
        assert.equal(row.status, 'error', status);
        assert.deepEqual(row.action, { type: 'open-settings', value: 'screen', label: 'Open System Settings' });
        assert.match(row.detail, /quit and reopen/);
    }
    assert.equal(screenCheck('denied', 'win32').status, 'info');
});

test('microphone: only checked when the audio setting uses it', () => {
    assert.equal(microphoneCheck('denied', 'speaker_only', 'darwin').status, 'info');
    assert.equal(microphoneCheck('granted', 'both', 'darwin').status, 'ok');
    const unasked = microphoneCheck('not-determined', 'mic_only', 'darwin');
    assert.equal(unasked.status, 'warning');
    assert.equal(unasked.action.type, 'ask-microphone');
    const denied = microphoneCheck('denied', 'both', 'darwin');
    assert.equal(denied.status, 'error');
    assert.deepEqual(denied.action, { type: 'open-settings', value: 'microphone', label: 'Open System Settings' });
});

test('speech to text: a missing model is information, not an error', () => {
    assert.equal(whisperCheck('tiny.en', true).status, 'ok');
    const missing = whisperCheck('base.en', false);
    assert.equal(missing.status, 'info');
    assert.match(missing.detail, /Base English \(142 MB\) downloads the first time/);
});

test('Claude: sign-in and the chosen model', () => {
    const models = [
        { value: 'claude-opus-5-5', aliases: ['opus', 'default'], label: 'Claude Opus 5.5' },
        { value: 'claude-sonnet-5-5', aliases: ['sonnet'], label: 'Claude Sonnet 5.5' },
    ];
    assert.equal(claudeCheck({ available: false, error: 'Claude Code is missing' }, 'claude-sonnet-5-5').status, 'error');

    const signedOut = claudeCheck({ available: true, loggedIn: false }, 'claude-sonnet-5-5');
    assert.equal(signedOut.status, 'error');
    assert.equal(signedOut.action.type, 'claude-login');

    const ready = claudeCheck({ available: true, loggedIn: true, subscriptionType: 'max' }, 'sonnet', models);
    assert.equal(ready.status, 'ok');
    assert.equal(ready.detail, 'Signed in with Claude Max. Claude Sonnet 5.5 is ready.');

    const missing = claudeCheck({ available: true, loggedIn: true }, 'claude-fable-5-2', models);
    assert.equal(missing.status, 'warning');
    assert.equal(missing.action.type, 'home');
});

test('only the two privacy pages can be opened from the screen', async () => {
    const opened = [];
    const open = async url => opened.push(url);
    assert.deepEqual(await openPrivacySettings('screen', open), { success: true });
    assert.deepEqual(await openPrivacySettings('microphone', open), { success: true });
    assert.deepEqual(opened, [PRIVACY_PANES.screen, PRIVACY_PANES.microphone]);

    for (const pane of ['x-apple.systempreferences:com.apple.preference.security', 'https://example.com', '__proto__', 'toString', undefined]) {
        assert.equal((await openPrivacySettings(pane, open)).success, false, String(pane));
    }
    assert.equal(opened.length, 2);
});

test('the quick checks cover permissions and speech to text', () => {
    const rows = checkBasics({ prefs: { audioMode: 'both', whisperModel: 'tiny.en' }, mediaStatus: () => 'granted' });
    assert.deepEqual(
        rows.map(row => row.id),
        ['screen', 'microphone', 'whisper']
    );
    for (const row of rows) {
        assert.ok(['ok', 'warning', 'error', 'info'].includes(row.status), row.id);
        assert.equal(typeof row.detail, 'string');
    }
});
