// The macOS system audio helper (SystemAudioDump, a prebuilt ScreenCaptureKit recorder): where it lives, what
// its failures mean, and a short test recording for the Check setup screen. macOS attributes the helper to
// Cheating Daddy and checks two of the app's permissions for it: Screen & System Audio Recording, and on
// current macOS also Microphone (without it ScreenCaptureKit fails with -3818, "failed to start audio capture").
const path = require('path');
const { spawn } = require('child_process');

const HELPER_NAME = 'SystemAudioDump';
const PROBE_TIMEOUT_MS = 4000;
const PROBE_BYTES = 24000 * 2 * 2 * 0.1; // a tenth of a second of 24 kHz 16-bit stereo

const MICROPHONE_HINT =
    'macOS also needs Microphone permission for Cheating Daddy to record system audio. Allow it in System Settings > Privacy & Security > Microphone, then start again.';

// What the helper prints when macOS refuses screen recording outright
const DENIED_PATTERN = /screen recording permission required|permission denied/i;
// ScreenCaptureKit could not start audio: seen when Microphone permission is missing
const AUDIO_START_PATTERN = /-3818|failed to start audio/i;
// The helper's own progress lines, which say nothing about a failure
const NOISE_LINE = /^(checking permissions|.?\s*permissions ok)/i;

function isPackagedApp() {
    try {
        return require('electron').app.isPackaged;
    } catch {
        return true; // outside Electron (tests)
    }
}

function systemAudioHelperPath(packaged = isPackagedApp()) {
    return packaged ? path.join(process.resourcesPath, HELPER_NAME) : path.join(__dirname, '../assets', HELPER_NAME);
}

function screenRecordingHint(packaged = isPackagedApp()) {
    const devNote = packaged ? '' : ' (with npm start it may be listed as your terminal app)';
    return `Allow it in System Settings > Privacy & Security > Screen & System Audio Recording${devNote}, then quit and reopen the app.`;
}

// output: what the helper printed; reason: how it ended ("stopped (exit code 1)")
function describeAudioFailure(output, reason, packaged = isPackagedApp()) {
    const text = String(output || '');
    if (DENIED_PATTERN.test(text)) {
        return `macOS has not given this app permission to record the screen and system audio. ${screenRecordingHint(packaged)}`;
    }
    if (AUDIO_START_PATTERN.test(text)) {
        return `macOS would not start system audio capture. ${MICROPHONE_HINT}`;
    }
    const lastLines = text
        .split('\n')
        .map(line => line.trim())
        .filter(line => line && !NOISE_LINE.test(line))
        .slice(-2)
        .join(' ');
    return `System audio capture ${reason}.${lastLines ? ` ${lastLines}` : ''}`;
}

// Records system audio for a moment and throws it away, to see whether capture starts.
// Resolves with { ok: true }, or { ok: false, status: 'failed' | 'silent', message }.
function probeSystemAudio({ helperPath = systemAudioHelperPath(), timeoutMs = PROBE_TIMEOUT_MS, packaged = isPackagedApp() } = {}) {
    return new Promise(resolve => {
        let output = '';
        let bytes = 0;
        let done = false;
        let proc;

        const finish = result => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            proc?.kill('SIGTERM');
            resolve(result);
        };
        const timer = setTimeout(
            () =>
                finish({
                    ok: false,
                    status: 'silent',
                    message: `System audio capture started, but no audio arrived within ${timeoutMs / 1000} seconds. Try a session; if the other side can't be heard, check Screen & System Audio Recording.`,
                }),
            timeoutMs
        );

        try {
            proc = spawn(helperPath, [], { stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (error) {
            finish({ ok: false, status: 'failed', message: `Could not start the system audio helper: ${error.message}` });
            return;
        }

        proc.stdout.on('data', data => {
            // The helper prints its status lines on stdout before any audio
            if (bytes < PROBE_BYTES) output = (output + data.toString()).slice(0, 2000);
            bytes += data.length;
            if (bytes >= PROBE_BYTES) finish({ ok: true });
        });
        proc.stderr.on('data', data => {
            output = (output + data.toString()).slice(-2000);
        });
        proc.on('close', (code, signal) => {
            finish({
                ok: false,
                status: 'failed',
                message: describeAudioFailure(output, signal ? `was killed (${signal})` : `stopped (exit code ${code})`, packaged),
            });
        });
        proc.on('error', error => {
            finish({ ok: false, status: 'failed', message: `Could not start the system audio helper: ${error.message}` });
        });
    });
}

module.exports = { MICROPHONE_HINT, PROBE_BYTES, describeAudioFailure, probeSystemAudio, screenRecordingHint, systemAudioHelperPath };
