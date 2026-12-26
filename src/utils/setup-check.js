// The Check setup screen: what a session needs, checked in one go, with a way to fix each problem.
// System audio is tested by recording it for a moment (the audio is thrown away), because macOS can
// refuse it even when the permission switches look right. Nothing leaves this computer except one tiny test
// question to the selected OpenCode model: the only way to know its key and free limit still work.
// Claude is checked through its sign-in, not a question.
const path = require('path');
const { getConfigDir, getPreferences } = require('../storage');
const { DEFAULT_MODEL: DEFAULT_OPENCODE_MODEL, findOpencodeBinary } = require('./opencode');
const { connectOpencode, hasOpencodeApp } = require('./opencode-service');
const claudeCode = require('./claude');
const { isWhisperDownloaded, normalizeWhisperModel } = require('./native-ai-runtime');
const { probeSystemAudio } = require('./system-audio');

// The only System Settings pages this screen can open
const PRIVACY_PANES = {
    screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
    microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
};

const WHISPER_LABELS = {
    'tiny.en': 'Tiny English (75 MB)',
    'base.en': 'Base English (142 MB)',
    'small.en': 'Small English (466 MB)',
};

const HOME_ACTION = { type: 'home', label: 'Go to Home' };

// Each check: { id, title, status: 'ok' | 'warning' | 'error' | 'info', detail, action? }

function screenCheck(status, platform = process.platform) {
    const title = 'Screen & System Audio Recording';
    if (platform !== 'darwin') {
        return {
            id: 'screen',
            title: 'Screen recording',
            status: 'info',
            detail:
                platform === 'win32' ? 'Windows starts screen capture when you start a session.' : 'Your system asks for it when a session starts.',
        };
    }
    if (status === 'granted') {
        return { id: 'screen', title, status: 'ok', detail: "Allowed, so screenshots and the other side's audio work." };
    }
    return {
        id: 'screen',
        title,
        status: 'error',
        detail: "Not allowed yet, so screenshots and the other side's audio won't work. Turn on Cheating Daddy in System Settings, then quit and reopen the app.",
        action: { type: 'open-settings', value: 'screen', label: 'Open System Settings' },
    };
}

// On macOS the system audio helper needs Microphone permission too, so it matters in every audio mode
function microphoneCheck(status, audioMode, platform = process.platform) {
    const title = 'Microphone';
    const usesMic = audioMode === 'mic_only' || audioMode === 'both';
    if (platform !== 'darwin') {
        const detail = usesMic
            ? platform === 'win32'
                ? 'Allow desktop apps to use the microphone in Windows privacy settings.'
                : 'Your system asks for it when a session starts.'
            : 'Not used: Settings has the audio set to Speaker Only.';
        return { id: 'microphone', title, status: 'info', detail };
    }
    const needs = usesMic ? "your microphone and the other side's audio" : "the other side's audio (macOS checks Microphone for it)";
    if (status === 'granted') {
        return { id: 'microphone', title, status: 'ok', detail: 'Allowed.' };
    }
    if (status === 'not-determined') {
        return {
            id: 'microphone',
            title,
            status: 'warning',
            detail: `macOS hasn't asked yet. It's needed to record ${needs}.`,
            action: { type: 'ask-microphone', label: 'Ask now' },
        };
    }
    return {
        id: 'microphone',
        title,
        status: 'error',
        detail: `Not allowed, so the app can't record ${needs}. Turn on Cheating Daddy in System Settings.`,
        action: { type: 'open-settings', value: 'microphone', label: 'Open System Settings' },
    };
}

// result: from probeSystemAudio, or null when it was not run
function systemAudioCheck(result, audioMode, platform = process.platform) {
    const title = 'System audio';
    if (audioMode === 'mic_only') {
        return { id: 'system-audio', title, status: 'info', detail: 'Not used: Settings has the audio set to Microphone Only.' };
    }
    if (platform !== 'darwin' || !result) {
        return { id: 'system-audio', title, status: 'info', detail: 'Your system captures it when a session starts.' };
    }
    if (result.ok) {
        return { id: 'system-audio', title, status: 'ok', detail: "A test recording worked, so the other side's audio will come through." };
    }
    const fix = /Microphone/.test(result.message)
        ? { type: 'open-settings', value: 'microphone', label: 'Open System Settings' }
        : /Screen & System Audio Recording/.test(result.message)
          ? { type: 'open-settings', value: 'screen', label: 'Open System Settings' }
          : undefined;
    return { id: 'system-audio', title, status: result.status === 'silent' ? 'warning' : 'error', detail: result.message, action: fix };
}

function whisperCheck(modelName, downloaded) {
    const label = WHISPER_LABELS[modelName] || modelName;
    if (downloaded) {
        return {
            id: 'whisper',
            title: 'Speech to text',
            status: 'ok',
            detail: `${label} is downloaded. Speech is turned into text on this computer.`,
        };
    }
    return { id: 'whisper', title: 'Speech to text', status: 'info', detail: `${label} downloads the first time you start a session.` };
}

function planName(subscriptionType) {
    return typeof subscriptionType === 'string' && subscriptionType
        ? `Claude ${subscriptionType.charAt(0).toUpperCase()}${subscriptionType.slice(1)}`
        : '';
}

function claudeCheck(status, chosenModel, models = []) {
    const title = 'Answers: Claude';
    if (!status.available) {
        return { id: 'answers', title, status: 'error', detail: `Claude Code can't run: ${status.error || 'no reason given'}.` };
    }
    if (!status.loggedIn) {
        return {
            id: 'answers',
            title,
            status: 'error',
            detail: "Not signed in, so Claude can't answer. You sign in on Anthropic's own page.",
            action: { type: 'claude-login', label: 'Sign in with Claude' },
        };
    }
    const plan = planName(status.subscriptionType);
    const signedIn = `Signed in${plan ? ` with ${plan}` : ''}`;
    const model = models.find(entry => entry.value === chosenModel || (entry.aliases || []).includes(chosenModel));
    if (!model) {
        return {
            id: 'answers',
            title,
            status: 'warning',
            detail: `${signedIn}, but Claude Code doesn't list ${chosenModel}. Pick another model on Home.`,
            action: HOME_ACTION,
        };
    }
    return { id: 'answers', title, status: 'ok', detail: `${signedIn}. ${model.label} is ready.` };
}

async function opencodeCheck(prefs) {
    const title = 'Answers: OpenCode';
    const modelId = typeof prefs.opencodeModel === 'string' && prefs.opencodeModel.includes('/') ? prefs.opencodeModel : DEFAULT_OPENCODE_MODEL;
    if (!findOpencodeBinary() && !hasOpencodeApp()) {
        return {
            id: 'answers',
            title,
            status: 'error',
            detail: "OpenCode isn't installed. Install the OpenCode app (or the opencode command) and sign in.",
            action: { type: 'link', value: 'https://opencode.ai/docs/', label: 'How to install' },
        };
    }

    let server = null;
    try {
        server = await connectOpencode({ dataDir: path.join(getConfigDir(), 'opencode'), smallModel: modelId });
        const models = await server.listModels();
        const info = models.find(entry => entry.id === modelId);
        if (!info) {
            return {
                id: 'answers',
                title,
                status: 'error',
                detail: `Your OpenCode doesn't offer ${modelId}. Pick another model on Home, or sign in with "opencode auth login" if it needs OpenCode Go.`,
                action: HOME_ACTION,
            };
        }
        await server.checkModel(info);
        const via = server.kind === 'service' ? ' through the OpenCode app, on your OpenCode account' : '';
        return { id: 'answers', title, status: 'ok', detail: `${info.name} answered a test question${via}.` };
    } catch (error) {
        return { id: 'answers', title, status: 'error', detail: error.message || String(error), action: HOME_ACTION };
    } finally {
        server?.release(60000);
    }
}

function localCheck() {
    return {
        id: 'answers',
        title: 'Answers: local AI',
        status: 'info',
        detail: 'Answers come from a model on this computer. It downloads the first time you start a session.',
    };
}

// Permissions, a moment of test recording, and speech to text; nothing is sent anywhere
async function checkBasics({
    prefs = getPreferences(),
    mediaStatus = defaultMediaStatus,
    probeAudio = probeSystemAudio,
    platform = process.platform,
} = {}) {
    const whisperModel = normalizeWhisperModel(prefs.whisperModel);
    const audio = platform === 'darwin' && prefs.audioMode !== 'mic_only' ? await probeAudio() : null;
    return [
        screenCheck(mediaStatus('screen'), platform),
        microphoneCheck(mediaStatus('microphone'), prefs.audioMode, platform),
        systemAudioCheck(audio, prefs.audioMode, platform),
        whisperCheck(whisperModel, isWhisperDownloaded(whisperModel)),
    ];
}

// The service that answers, as chosen on Home. OpenCode gets one tiny test question.
async function checkAnswers({ prefs = getPreferences() } = {}) {
    if (prefs.providerMode === 'codex') {
        const codex = require('./codex');
        const result = await codex.inspect();
        const base = { id: 'answers', title: 'Answers: Codex' };
        try {
            if (result.error) throw Error(result.error);
            const model = codex.validate(result.models, prefs.codexModel, prefs.codexEffort);
            return [{ ...base, status: 'ok', detail: result.workspace + ' · ' + model.label + ' · ' + prefs.codexEffort }];
        } catch (e) {
            return [{ ...base, status: 'error', detail: e.message, action: HOME_ACTION }];
        }
    }
    if (prefs.providerMode === 'claude') {
        const status = await claudeCode.getAuthStatus();
        const models = status.loggedIn ? await claudeCode.listModels() : [];
        return [claudeCheck(status, claudeCode.cleanModel(prefs.claudeModel), models)];
    }
    if (prefs.providerMode === 'local') return [localCheck()];
    return [await opencodeCheck(prefs)];
}

function defaultMediaStatus(kind) {
    if (process.platform !== 'darwin') return 'granted';
    const { systemPreferences } = require('electron');
    return systemPreferences.getMediaAccessStatus(kind);
}

async function askMicrophone() {
    if (process.platform !== 'darwin') return true;
    const { systemPreferences } = require('electron');
    return systemPreferences.askForMediaAccess('microphone');
}

async function openPrivacySettings(pane, open = url => require('electron').shell.openExternal(url)) {
    const url = Object.prototype.hasOwnProperty.call(PRIVACY_PANES, pane) ? PRIVACY_PANES[pane] : null;
    if (!url) return { success: false, error: 'Unknown settings page' };
    await open(url);
    return { success: true };
}

module.exports = {
    PRIVACY_PANES,
    askMicrophone,
    checkAnswers,
    checkBasics,
    claudeCheck,
    microphoneCheck,
    openPrivacySettings,
    screenCheck,
    systemAudioCheck,
    whisperCheck,
};
