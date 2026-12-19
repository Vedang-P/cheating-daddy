// The Check setup screen: what a session needs, checked in one go, with a way to fix each problem.
// Nothing leaves this Mac except one tiny test question to the selected OpenCode model: that is the only
// way to know its key and free limit still work. Claude is checked through its sign-in, not a question.
const path = require('path');
const { getConfigDir, getPreferences } = require('../storage');
const { DEFAULT_MODEL: DEFAULT_OPENCODE_MODEL, findOpencodeBinary, getOpencodeServer } = require('./opencode');
const claudeCode = require('./claude');
const { isWhisperDownloaded, normalizeWhisperModel } = require('./native-ai-runtime');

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
        return { id: 'screen', title: 'Screen recording', status: 'info', detail: 'Your system asks for it when a session starts.' };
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

function microphoneCheck(status, audioMode, platform = process.platform) {
    const title = 'Microphone';
    if (audioMode !== 'mic_only' && audioMode !== 'both') {
        return { id: 'microphone', title, status: 'info', detail: 'Not used: Settings has the audio set to Speaker Only.' };
    }
    if (platform !== 'darwin') {
        return { id: 'microphone', title, status: 'info', detail: 'Your system asks for it when a session starts.' };
    }
    if (status === 'granted') {
        return { id: 'microphone', title, status: 'ok', detail: 'Allowed.' };
    }
    if (status === 'not-determined') {
        return {
            id: 'microphone',
            title,
            status: 'warning',
            detail: "macOS hasn't asked yet. It will ask when a session starts, or you can answer now.",
            action: { type: 'ask-microphone', label: 'Ask now' },
        };
    }
    return {
        id: 'microphone',
        title,
        status: 'error',
        detail: "Not allowed, so your microphone can't be heard. Turn on Cheating Daddy in System Settings.",
        action: { type: 'open-settings', value: 'microphone', label: 'Open System Settings' },
    };
}

function whisperCheck(modelName, downloaded) {
    const label = WHISPER_LABELS[modelName] || modelName;
    if (downloaded) {
        return { id: 'whisper', title: 'Speech to text', status: 'ok', detail: `${label} is downloaded. Speech is turned into text on this Mac.` };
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
    if (!findOpencodeBinary()) {
        return {
            id: 'answers',
            title,
            status: 'error',
            detail: 'OpenCode isn\'t installed. Install it, then sign in with "opencode auth login" in Terminal.',
            action: { type: 'link', value: 'https://opencode.ai/docs/', label: 'How to install' },
        };
    }

    const server = getOpencodeServer(path.join(getConfigDir(), 'opencode'));
    server.hold();
    try {
        await server.start({ smallModel: modelId });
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
        return { id: 'answers', title, status: 'ok', detail: `${info.name} answered a test question.` };
    } catch (error) {
        return { id: 'answers', title, status: 'error', detail: error.message || String(error), action: HOME_ACTION };
    } finally {
        server.release(60000);
    }
}

function localCheck() {
    return {
        id: 'answers',
        title: 'Answers: local AI',
        status: 'info',
        detail: 'Answers come from a model on this Mac. It downloads the first time you start a session.',
    };
}

// Permissions and speech to text: quick, and nothing is sent anywhere
function checkBasics({ prefs = getPreferences(), mediaStatus = defaultMediaStatus } = {}) {
    const whisperModel = normalizeWhisperModel(prefs.whisperModel);
    return [
        screenCheck(mediaStatus('screen')),
        microphoneCheck(mediaStatus('microphone'), prefs.audioMode),
        whisperCheck(whisperModel, isWhisperDownloaded(whisperModel)),
    ];
}

// The service that answers, as chosen on Home. OpenCode gets one tiny test question.
async function checkAnswers({ prefs = getPreferences() } = {}) {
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
    whisperCheck,
};
