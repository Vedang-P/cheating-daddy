const { createChunkReader } = require('./pcm');
// Main-process side of a session: conversation history, macOS system audio, and the IPC handlers the window calls.
// Answers come from localai.js, which runs Whisper for speech and asks OpenCode or a local model.
const { BrowserWindow, ipcMain, systemPreferences } = require('electron');
const { spawn } = require('child_process');
const { saveDebugAudio } = require('../audioUtils');
const providerCache = require('./providerCache').createProviderCache();
const { getPreferences } = require('../storage');
const { DEFAULT_MODEL } = require('./opencode');
const claudeCode = require('./claude');
const setupCheck = require('./setup-check');
const { describeAudioFailure, screenRecordingHint, systemAudioHelperPath } = require('./system-audio');

// Lazy-loaded to avoid circular dependency (localai.js imports from assistant.js)
let _localai = null;
function getLocalAi() {
    if (!_localai) _localai = require('./localai');
    return _localai;
}

// 'opencode', 'claude', 'codex' or 'local' while a session is starting or running, otherwise null
let currentProviderMode = null;

// Conversation tracking variables
let currentSessionId = null;
let conversationHistory = [];
let screenAnalysisHistory = [];
let currentProfile = null;
let currentCustomPrompt = null;

// Audio capture variables
let systemAudioProc = null;
// Bumped by every stop, so a start that is still waiting knows it has been overtaken
let audioStartToken = 0;
const AUDIO_STARTUP_WINDOW_MS = 2000;
const AUDIO_SILENCE_WARNING_MS = 8000;

// Limits for what the window may send
const MAX_AUDIO_CHUNK_BYTES = 1024 * 1024;
const MAX_IMAGE_BASE64_LENGTH = 20 * 1024 * 1024;
const MAX_PROMPT_LENGTH = 20000;
const PROFILES = ['interview', 'sales', 'meeting', 'presentation', 'negotiation', 'exam'];

function sendToRenderer(channel, data) {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
        windows[0].webContents.send(channel, data);
    }
}

// Conversation management functions
function initializeNewSession(profile = null, customPrompt = null) {
    currentSessionId = Date.now().toString();
    conversationHistory = [];
    screenAnalysisHistory = [];
    currentProfile = profile;
    currentCustomPrompt = customPrompt;
    console.log('New conversation session started:', currentSessionId, 'profile:', profile);

    usage = [];
}
let usage = [];
function recordActivity(event, content) {
    if (!currentSessionId) return;
    const timestamp = Date.now();
    usage.push({ ...event, timestamp });
    if (content) {
        const item = { timestamp, source: event.source, model: event.model, provider: event.provider, ...content };
        if (content.ai_response) conversationHistory.push(item);
        else screenAnalysisHistory.push(item);
    }
    const saved = require('../storage').saveSession(currentSessionId, {
        profile: currentProfile,
        customPrompt: currentCustomPrompt,
        usage,
        conversationHistory,
        screenAnalysisHistory,
    });
    if (!saved) sendToRenderer('update-status', 'Could not save this answer to History.');
}

function getCurrentSessionData() {
    return {
        sessionId: currentSessionId,
        history: conversationHistory,
    };
}

function killExistingSystemAudioDump() {
    return new Promise(resolve => {
        console.log('Checking for existing SystemAudioDump processes...');

        // Kill any existing SystemAudioDump processes
        const killProc = spawn('pkill', ['-f', 'SystemAudioDump'], {
            stdio: 'ignore',
        });

        killProc.on('close', code => {
            if (code === 0) {
                console.log('Killed existing SystemAudioDump processes');
            } else {
                console.log('No existing SystemAudioDump processes found');
            }
            resolve();
        });

        killProc.on('error', err => {
            console.log('Error checking for existing processes (this is normal):', err.message);
            resolve();
        });

        // Timeout after 2 seconds
        setTimeout(() => {
            killProc.kill();
            resolve();
        }, 2000);
    });
}

// Resolves with { success, error }. Failures after the startup window are sent to the renderer as 'capture-problem'.
async function startMacOSAudioCapture() {
    if (process.platform !== 'darwin') return { success: false, error: 'macOS audio capture only available on macOS' };

    stopMacOSAudioCapture();
    const startToken = ++audioStartToken;

    // Kill any existing SystemAudioDump processes first
    await killExistingSystemAudioDump();
    if (startToken !== audioStartToken) return { success: false, error: 'Audio capture was cancelled' };

    console.log('Starting macOS audio capture with SystemAudioDump...');

    // macOS checks the app's Microphone permission when the helper records system audio. Asking here, as the
    // app, shows macOS's usual prompt; the helper itself cannot. The answer is not enforced: the helper reports
    // a refusal itself, and describeAudioFailure explains it.
    if (systemPreferences.getMediaAccessStatus('microphone') === 'not-determined') {
        await systemPreferences.askForMediaAccess('microphone');
        if (startToken !== audioStartToken) return { success: false, error: 'Audio capture was cancelled' };
    }

    const systemAudioPath = systemAudioHelperPath();
    console.log('SystemAudioDump path:', systemAudioPath);

    const spawnOptions = {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
        },
    };

    const proc = spawn(systemAudioPath, [], spawnOptions);
    systemAudioProc = proc;

    console.log('SystemAudioDump started with PID:', proc.pid);

    const CHUNK_DURATION = 0.1;
    const SAMPLE_RATE = 24000;
    const BYTES_PER_SAMPLE = 2;
    const CHANNELS = 2;
    const CHUNK_SIZE = SAMPLE_RATE * BYTES_PER_SAMPLE * CHANNELS * CHUNK_DURATION;

    const processBytes = createChunkReader(CHUNK_SIZE, chunk => {
        const monoChunk = CHANNELS === 2 ? convertStereoToMono(chunk) : chunk;

        if (currentProviderMode) {
            getLocalAi().processLocalAudio(monoChunk, 'system');
        }

        if (process.env.DEBUG_AUDIO) {
            console.log(`Processed audio chunk: ${chunk.length} bytes`);
            saveDebugAudio(monoChunk, 'system_audio');
        }
    });
    let diagnostics = ''; // tail of what the helper printed
    let stdoutHead = ''; // the helper prints its permission error to stdout, not stderr, and exits before any audio
    let totalBytes = 0;
    let silenceWarningShown = false;
    let silenceTimer = null;
    let startupTimer = null;
    let finishStartup = null;

    const started = new Promise(resolve => {
        finishStartup = result => {
            if (!finishStartup) return false;
            finishStartup = null;
            clearTimeout(startupTimer);
            resolve(result);
            return true;
        };
    });
    startupTimer = setTimeout(() => finishStartup?.({ success: true }), AUDIO_STARTUP_WINDOW_MS);

    // Report a failure either as the result of this call or, once it has returned, to the renderer
    const reportFailure = message => {
        console.error(message);
        if (!finishStartup?.({ success: false, error: message })) {
            sendToRenderer('capture-problem', { source: 'audio', message });
        }
    };

    silenceTimer = setTimeout(() => {
        if (systemAudioProc !== proc || totalBytes >= CHUNK_SIZE) return;
        silenceWarningShown = true;
        sendToRenderer('capture-problem', {
            source: 'audio',
            message: `No system audio has arrived yet. If sound is playing, check that this app may record it. ${screenRecordingHint()}`,
        });
    }, AUDIO_SILENCE_WARNING_MS);

    proc.stdout.on('data', data => {
        if (totalBytes < CHUNK_SIZE) {
            stdoutHead = (stdoutHead + data.toString()).slice(0, 2000);
        }
        totalBytes += data.length;
        if (totalBytes >= CHUNK_SIZE) {
            finishStartup?.({ success: true });
            clearTimeout(silenceTimer);
            if (silenceWarningShown) {
                silenceWarningShown = false;
                sendToRenderer('capture-problem-cleared', { source: 'audio' });
            }
        }

        processBytes(data);
    });

    proc.stderr.on('data', data => {
        const text = data.toString();
        console.error('SystemAudioDump stderr:', text);
        diagnostics = (diagnostics + text).slice(-2000);

        // The helper can stay alive after macOS stops its capture stream
        if (systemAudioProc === proc && /stream stopped/i.test(text)) {
            reportFailure(describeAudioFailure(diagnostics, 'was stopped by macOS'));
        }
    });

    proc.on('close', (code, signal) => {
        console.log('SystemAudioDump process closed with code:', code, signal || '');
        clearTimeout(silenceTimer);

        // stopMacOSAudioCapture clears the reference first, so this is a stop we asked for
        if (systemAudioProc !== proc) {
            finishStartup?.({ success: false, error: 'Audio capture was cancelled' });
            return;
        }
        systemAudioProc = null;

        const output = totalBytes < CHUNK_SIZE ? `${stdoutHead}\n${diagnostics}` : diagnostics;
        reportFailure(describeAudioFailure(output, signal ? `was killed (${signal})` : `stopped (exit code ${code})`));
    });

    proc.on('error', err => {
        clearTimeout(silenceTimer);
        if (systemAudioProc !== proc) return;
        systemAudioProc = null;
        reportFailure(`Could not start the system audio helper: ${err.message}`);
    });

    return started;
}

function convertStereoToMono(stereoBuffer) {
    const samples = stereoBuffer.length / 4;
    const monoBuffer = Buffer.alloc(samples * 2);

    for (let i = 0; i < samples; i++) {
        const leftSample = stereoBuffer.readInt16LE(i * 4);
        monoBuffer.writeInt16LE(leftSample, i * 2);
    }

    return monoBuffer;
}

function stopMacOSAudioCapture() {
    audioStartToken++;
    if (systemAudioProc) {
        console.log('Stopping SystemAudioDump...');
        const proc = systemAudioProc;
        systemAudioProc = null;
        proc.kill('SIGTERM');
    }
}

// Ends whatever session is running or starting, in either mode
async function closeActiveSession() {
    providerCache.clear();
    stopMacOSAudioCapture();
    currentProviderMode = null;
    getLocalAi().closeLocalSession();
}

// Audio arrives from the window as raw 16-bit PCM bytes (older code sent base64 text)
function toAudioBuffer(data) {
    if (typeof data === 'string') return Buffer.from(data, 'base64');
    if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (data instanceof ArrayBuffer) return Buffer.from(data);
    return null;
}

function handleWindowAudio(data, source) {
    if (!currentProviderMode) return;
    const buffer = toAudioBuffer(data);
    if (!buffer || buffer.length === 0 || buffer.length > MAX_AUDIO_CHUNK_BYTES || buffer.length % 2 !== 0) return;
    getLocalAi().processLocalAudio(buffer, source);
}

function cleanProfile(profile) {
    return PROFILES.includes(profile) ? profile : 'interview';
}

function cleanText(value, maxLength = MAX_PROMPT_LENGTH) {
    return typeof value === 'string' ? value.slice(0, maxLength) : '';
}

function setupAssistantIpcHandlers() {
    // Answers through OpenCode; speech goes through the same Whisper pipeline as local mode
    ipcMain.handle('initialize-opencode', async (event, profile, customPrompt) => {
        const prefs = getPreferences();
        currentProviderMode = 'opencode';
        const success = await getLocalAi().initializeLocalSession(
            typeof prefs.opencodeModel === 'string' && prefs.opencodeModel.includes('/') ? prefs.opencodeModel : DEFAULT_MODEL,
            prefs.whisperModel,
            cleanProfile(profile),
            cleanText(customPrompt),
            {
                backend: 'opencode',
                variant: typeof prefs.opencodeVariant === 'string' ? prefs.opencodeVariant : '',
                audioMode: prefs.audioMode,
            }
        );
        if (!success) {
            currentProviderMode = null;
        }
        return success;
    });

    let accountBusy = false;
    async function accountChange(event, provider, action, run) {
        if (currentProviderMode || accountBusy) return { success: false, error: 'Finish the current session or account change first.' };
        accountBusy = true;
        try {
            if (action === 'logout') {
                const { dialog } = require('electron');
                const result = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
                    type: 'question',
                    message: 'Sign out of ' + provider + '?',
                    detail:
                        'This also signs out the shared ' +
                        provider +
                        ' command-line login on this computer. You can then sign in with another account. Saved sessions stay on this computer.',
                    buttons: ['Cancel', 'Sign out'],
                    defaultId: 0,
                    cancelId: 0,
                });
                if (result.response !== 1) return { cancelled: true };
            }
            return await run();
        } finally {
            accountBusy = false;
            providerCache.clear();
            require('./limits').clearSamples();
        }
    }
    ipcMain.handle('codex:login', event =>
        accountChange(event, 'Codex', 'login', () => require('./codex').accountAction('login', url => require('electron').shell.openExternal(url)))
    );
    ipcMain.handle('codex:logout', event => accountChange(event, 'Codex', 'logout', () => require('./codex').accountAction('logout')));
    ipcMain.handle('limits:read', async (_, provider, force) => {
        if (!['codex', 'claude'].includes(provider)) return { error: 'Unknown provider' };
        const prefs = getPreferences();
        const info = await providerCache.get(
            provider + '-limits',
            async () => {
                const result = provider === 'codex' ? await require('./codex').inspect(true) : await claudeCode.inspectLimits();
                return { ...result, checkedAt: Date.now() };
            },
            force === true
        );
        if (info.error) return { error: info.error };
        const effort = prefs[provider + 'Effort'];
        return {
            checkedAt: info.checkedAt,
            ...require('./limits').report(provider, info.models, effort, info.windows || []),
            effort,
            selected: prefs[provider + 'Model'],
        };
    });
    ipcMain.handle('codex:inspect', (_, force) =>
        providerCache.get(
            'codex',
            () => require('./codex').inspect(false, load => providerCache.get('codex-limits', load, force === true)),
            force === true
        )
    );
    ipcMain.handle('initialize-codex', async (event, profile, customPrompt) => {
        const prefs = getPreferences();
        if (accountBusy) return false;
        currentProviderMode = 'codex';
        const success = await getLocalAi().initializeLocalSession(
            prefs.codexModel,
            prefs.whisperModel,
            cleanProfile(profile),
            cleanText(customPrompt),
            { backend: 'codex', effort: prefs.codexEffort, audioMode: prefs.audioMode }
        );
        if (!success) currentProviderMode = null;
        return success;
    });

    // Answers from Claude through Claude Code and the user's subscription; speech goes through the same Whisper pipeline
    ipcMain.handle('initialize-claude', async (event, profile, customPrompt) => {
        const prefs = getPreferences();
        if (accountBusy) return false;
        currentProviderMode = 'claude';
        const success = await getLocalAi().initializeLocalSession(
            claudeCode.cleanModel(prefs.claudeModel),
            prefs.whisperModel,
            cleanProfile(profile),
            cleanText(customPrompt),
            { backend: 'claude', effort: claudeCode.cleanEffort(prefs.claudeEffort), audioMode: prefs.audioMode }
        );
        if (!success) {
            currentProviderMode = null;
        }
        return success;
    });

    // Sign-in goes through Anthropic's own page, opened by Claude Code; the app only learns whether it worked
    ipcMain.handle('claude:status', (_, force) => providerCache.get('claude', () => claudeCode.getAuthStatus(), force === true));
    ipcMain.handle('claude:login', event =>
        accountChange(event, 'Claude Code', 'login', () => claudeCode.login(url => sendToRenderer('claude-login-url', url)))
    );
    ipcMain.handle('claude:logout', event => accountChange(event, 'Claude Code', 'logout', () => claudeCode.logout()));
    ipcMain.handle('claude:models', () => claudeCode.listModels());

    // The Check setup screen: permissions and speech first, then the service that answers
    ipcMain.handle('setup:check', (event, part) => (part === 'answers' ? setupCheck.checkAnswers() : setupCheck.checkBasics()));
    ipcMain.handle('setup:ask-microphone', () => setupCheck.askMicrophone());
    ipcMain.handle('setup:open-settings', (event, pane) => setupCheck.openPrivacySettings(pane));

    ipcMain.handle('initialize-local', async (event, localLlmModel, whisperModel, profile, customPrompt) => {
        if (typeof localLlmModel !== 'string' || !localLlmModel.trim() || typeof whisperModel !== 'string') {
            return false;
        }
        currentProviderMode = 'local';
        const success = await getLocalAi().initializeLocalSession(
            localLlmModel.trim(),
            whisperModel,
            cleanProfile(profile),
            cleanText(customPrompt),
            {
                audioMode: getPreferences().audioMode,
            }
        );
        if (!success) {
            currentProviderMode = null;
        }
        return success;
    });

    ipcMain.handle('cancel-local-initialization', async () => {
        const cancelled = await getLocalAi().cancelLocalInitialization();
        if (cancelled) {
            currentProviderMode = null;
        }
        return cancelled;
    });

    // The models offered in the OpenCode menu: OpenCode's free models and Go models that accept screenshots
    ipcMain.handle('opencode:list-models', async () => {
        try {
            return { success: true, models: await getLocalAi().listOpencodeModels() };
        } catch (error) {
            console.error('Error listing OpenCode models:', error);
            return { success: false, error: error.message };
        }
    });

    // Audio is sent many times a second, so it does not wait for a reply
    ipcMain.on('send-audio-content', (event, payload) => handleWindowAudio(payload?.data, 'system'));
    ipcMain.on('send-mic-audio-content', (event, payload) => handleWindowAudio(payload?.data, 'mic'));

    ipcMain.handle('send-image-content', async (event, payload) => {
        try {
            const data = payload?.data;
            if (!data || typeof data !== 'string' || data.length > MAX_IMAGE_BASE64_LENGTH) {
                console.error('Invalid image data received');
                return { success: false, error: 'Invalid image data' };
            }

            const buffer = Buffer.from(data, 'base64');
            if (buffer.length < 1000) {
                console.error(`Image buffer too small: ${buffer.length} bytes`);
                return { success: false, error: 'Image buffer too small' };
            }

            if (!currentProviderMode) {
                return { success: false, error: 'No active session' };
            }

            const prompt = cleanText(payload?.prompt) || 'Help me with what is on this screen.';
            return await getLocalAi().sendLocalImage(data, prompt, payload.automatic === true);
        } catch (error) {
            console.error('Error sending image:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('send-text-message', async (event, text) => {
        if (!text || typeof text !== 'string' || text.trim().length === 0) {
            return { success: false, error: 'Invalid text message' };
        }
        if (!currentProviderMode) {
            return { success: false, error: 'No active session' };
        }

        try {
            return await getLocalAi().sendLocalText(cleanText(text).trim());
        } catch (error) {
            console.error('Error sending text:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-macos-audio', async () => {
        if (process.platform !== 'darwin') {
            return {
                success: false,
                error: 'macOS audio capture only available on macOS',
            };
        }

        try {
            return await startMacOSAudioCapture();
        } catch (error) {
            console.error('Error starting macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('stop-macos-audio', async () => {
        try {
            stopMacOSAudioCapture();
            return { success: true };
        } catch (error) {
            console.error('Error stopping macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('close-session', async () => {
        try {
            await closeActiveSession();
            return { success: true };
        } catch (error) {
            console.error('Error closing session:', error);
            return { success: false, error: error.message };
        }
    });

    // Conversation history IPC handlers
    ipcMain.handle('get-current-session', async () => {
        try {
            return { success: true, data: getCurrentSessionData() };
        } catch (error) {
            console.error('Error getting current session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-new-session', async () => {
        try {
            initializeNewSession();
            return { success: true, sessionId: currentSessionId };
        } catch (error) {
            console.error('Error starting new session:', error);
            return { success: false, error: error.message };
        }
    });
}

module.exports = {
    sendToRenderer,
    initializeNewSession,
    recordActivity,
    getCurrentSessionData,
    killExistingSystemAudioDump,
    startMacOSAudioCapture,
    convertStereoToMono,
    stopMacOSAudioCapture,
    closeActiveSession,
    setupAssistantIpcHandlers,
};
