const { answerKey } = require('./autoScreenshots');
const fs = require('fs');
const path = require('path');
const { getSystemPrompt } = require('./prompts');
const { sendToRenderer, initializeNewSession, saveConversationTurn, saveScreenAnalysis } = require('./assistant');
const { pickVariant } = require('./opencode');
const { connectOpencode } = require('./opencode-service');
const claudeCode = require('./claude');
const { SPEAKER_NOTE, TurnAssembler, speakerSetup } = require('./turns');
const { withResume } = require('./resume');
const { getConfigDir, getPreferences } = require('../storage');
const {
    ensureNativeBinary,
    ensureLlamaModel,
    ensureWhisperModel,
    getAvailablePort,
    getModelsDirectory,
    startNativeServer,
    stopNativeServer,
    waitForServer,
} = require('./native-ai-runtime');

let llamaProcess = null;
let llamaBaseUrl = null;
let llamaModel = null;
let whisperProcess = null;
let whisperBaseUrl = null;
let localConversationHistory = [];
let currentSystemPrompt = null;
let isLocalActive = false;
// 'llama' answers with a model on this computer, 'opencode' through OpenCode, 'claude' through Claude Code
// with the user's Claude subscription. Whisper transcribes speech on this computer for all three.
let llmBackend = 'llama';
let opencode = null; // { server, model, variant, sessionId, inputTokens }
let claude = null; // a ClaudeChat from claude.js; Claude Code keeps the conversation
let answerAbort = null; // cancels answers in progress when the session ends
let answerQueue = Promise.resolve();
let answerTracker = { inFlight: 0 }; // answers queued or streaming in this session
let turns = null; // TurnAssembler: joins this session's speech into questions
let sessionGeneration = 0; // speech still being transcribed when a session ends must not reach the next one
let initializationController = null;
let llamaCacheSnapshot = new Set();
let pendingCleanup = Promise.resolve(); // deletions of finished OpenCode conversations

// Streamed answers reach the window at most this often; every update re-renders the whole answer
const RESPONSE_UPDATE_INTERVAL_MS = 60;
// Longer stretches of speech are transcribed in pieces, so a long question is ready soon after it ends
const MAX_SPEECH_SECONDS = 25;
const MAX_SPEECH_BYTES = 16000 * 2 * MAX_SPEECH_SECONDS;
// Shorter sounds (half a second at 16 kHz) are clicks and coughs, not speech
const MIN_SPEECH_BYTES = 16000;
// Past this much context, the next question starts a fresh OpenCode conversation so answers stay fast
const MAX_OPENCODE_CONTEXT_TOKENS = 64000;
const OPENCODE_CHECK_TIMEOUT_MS = 45000;

const VAD_MODES = {
    NORMAL: { energyThreshold: 0.01, speechFramesRequired: 3, silenceFramesRequired: 30 },
    LOW_BITRATE: { energyThreshold: 0.008, speechFramesRequired: 4, silenceFramesRequired: 35 },
    AGGRESSIVE: { energyThreshold: 0.015, speechFramesRequired: 2, silenceFramesRequired: 20 },
    VERY_AGGRESSIVE: { energyThreshold: 0.02, speechFramesRequired: 2, silenceFramesRequired: 15 },
};

let vadConfig = VAD_MODES.VERY_AGGRESSIVE;

// System audio and the microphone are separate streams. Each keeps its own resampler and speech
// detector, so speech from one is never spliced into speech from the other.
const audioSources = new Map();

function getAudioSource(name) {
    let state = audioSources.get(name);
    if (!state) {
        state = {
            name,
            resampleRemainder: Buffer.alloc(0),
            isSpeaking: false,
            speechBuffers: [],
            speechBytes: 0,
            silenceFrameCount: 0,
            speechFrameCount: 0,
            transcriptions: Promise.resolve(), // this source's speech, transcribed one piece at a time
            pendingTranscriptions: 0,
        };
        audioSources.set(name, state);
    }
    return state;
}

function resample24kTo16k(state, inputBuffer) {
    const combined = Buffer.concat([state.resampleRemainder, inputBuffer]);
    const inputSamples = Math.floor(combined.length / 2);
    const outputSamples = Math.floor((inputSamples * 2) / 3);
    const outputBuffer = Buffer.alloc(outputSamples * 2);

    for (let i = 0; i < outputSamples; i++) {
        const sourcePosition = (i * 3) / 2;
        const sourceIndex = Math.floor(sourcePosition);
        const fraction = sourcePosition - sourceIndex;
        const firstSample = combined.readInt16LE(sourceIndex * 2);
        const secondSample = sourceIndex + 1 < inputSamples ? combined.readInt16LE((sourceIndex + 1) * 2) : firstSample;
        const interpolated = Math.round(firstSample + fraction * (secondSample - firstSample));
        outputBuffer.writeInt16LE(Math.max(-32768, Math.min(32767, interpolated)), i * 2);
    }

    const consumedInputSamples = Math.ceil((outputSamples * 3) / 2);
    const remainderStart = consumedInputSamples * 2;
    state.resampleRemainder = remainderStart < combined.length ? combined.slice(remainderStart) : Buffer.alloc(0);

    return outputBuffer;
}

function calculateRms(pcm16Buffer) {
    const samples = pcm16Buffer.length / 2;
    if (samples === 0) return 0;

    let sumSquares = 0;
    for (let i = 0; i < samples; i++) {
        const sample = pcm16Buffer.readInt16LE(i * 2) / 32768;
        sumSquares += sample * sample;
    }

    return Math.sqrt(sumSquares / samples);
}

// Hands the speech collected so far to Whisper. With keepListening the speaker is still talking:
// collection carries on without waiting for speech to start again.
function finishSpeech(state, keepListening = false) {
    const audioData = Buffer.concat(state.speechBuffers);
    state.speechBuffers = [];
    state.speechBytes = 0;
    state.isSpeaking = keepListening;
    if (!keepListening) {
        state.silenceFrameCount = 0;
        state.speechFrameCount = 0;
    }
    console.log(`[LocalAI] Speech ${keepListening ? 'piece' : 'ended'} (${state.name}), ${audioData.length} bytes`);

    if (audioData.length < MIN_SPEECH_BYTES) {
        console.log('[LocalAI] Audio too short, skipping');
        if (answerTracker.inFlight === 0) sendToRenderer('update-status', 'Listening...');
        turns?.schedule(0);
        return;
    }

    sendToRenderer('update-status', 'Transcribing...');
    state.pendingTranscriptions += 1;
    const generation = sessionGeneration;
    // One speaker's pieces are transcribed one after another, so the words of a question stay in order
    state.transcriptions = state.transcriptions.then(() => transcribeSpeech(state, audioData, generation));
}

function processVad(state, pcm16kBuffer) {
    const rms = calculateRms(pcm16kBuffer);
    const isVoice = rms > vadConfig.energyThreshold;

    if (isVoice) {
        state.speechFrameCount += 1;
        state.silenceFrameCount = 0;

        if (!state.isSpeaking && state.speechFrameCount >= vadConfig.speechFramesRequired) {
            state.isSpeaking = true;
            state.speechBuffers = [];
            state.speechBytes = 0;
            console.log(`[LocalAI] Speech started (${state.name}, RMS ${rms.toFixed(4)})`);
            sendToRenderer('update-status', 'Listening... (speech detected)');
        }
    } else {
        state.silenceFrameCount += 1;
        state.speechFrameCount = 0;

        if (state.isSpeaking && state.silenceFrameCount >= vadConfig.silenceFramesRequired) {
            finishSpeech(state);
            return;
        }
    }

    if (state.isSpeaking) {
        state.speechBuffers.push(Buffer.from(pcm16kBuffer));
        state.speechBytes += pcm16kBuffer.length;
        if (state.speechBytes >= MAX_SPEECH_BYTES) {
            finishSpeech(state, true);
        }
    }
}

function createWavBuffer(pcm16Buffer) {
    const header = Buffer.alloc(44);
    const byteRate = 16000 * 2;

    header.write('RIFF', 0);
    header.writeUInt32LE(36 + pcm16Buffer.length, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(16000, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(pcm16Buffer.length, 40);

    return Buffer.concat([header, pcm16Buffer]);
}

async function transcribeAudio(pcm16kBuffer) {
    if (!whisperBaseUrl) {
        throw new Error('Whisper server is not running');
    }

    const wavBuffer = createWavBuffer(pcm16kBuffer);
    const formData = new FormData();
    formData.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
    formData.append('response_format', 'json');
    formData.append('temperature', '0.0');
    formData.append('language', 'en');

    const response = await fetch(`${whisperBaseUrl}/inference`, {
        method: 'POST',
        body: formData,
    });

    if (!response.ok) {
        throw new Error(`Whisper server returned HTTP ${response.status}`);
    }

    const result = await response.json();
    const text = result.text?.trim() || '';
    console.log('[LocalAI] Transcription:', text);
    return text;
}

// Never rejects: it runs in each source's chain of transcriptions
async function transcribeSpeech(state, audioData, generation) {
    const current = () => isLocalActive && generation === sessionGeneration;
    let text = '';
    try {
        if (current()) text = await transcribeAudio(audioData);
    } catch (error) {
        console.error('[LocalAI] Transcription error:', error);
        if (current()) sendToRenderer('update-status', 'Transcription error: ' + error.message);
    } finally {
        state.pendingTranscriptions -= 1;
    }
    if (!current() || !turns) return;

    // The turn decides when this becomes a question; status changes once an answer starts
    turns.add(state.name, text);
    if (answerTracker.inFlight === 0) sendToRenderer('update-status', 'Listening...');
}

// Called by the turn assembler with a whole question from the other side
function answerHeard({ prompt, heard }) {
    sendToRenderer('update-status', 'Generating response...');
    // sendToLlama reports its own failures, so they are not relabelled as transcription errors
    sendToLlama({ prompt, display: `Heard: “${heard}”` }).catch(() => {});
}

function isSourceTalking(name) {
    const state = audioSources.get(name);
    return Boolean(state && (state.isSpeaking || state.pendingTranscriptions > 0));
}

// An answer arrives with the line shown above it ("Heard: ...", "Screenshot"), when there is one
function withQuestion(text, question) {
    return question ? { text, question } : text;
}

// Streams an answer to the window: the first piece at once, then at most one update per interval
function createResponseEmitter(question = '') {
    let started = false;
    let lastSent = '';
    let pending = null;
    let timer = null;

    const flushPending = () => {
        timer = null;
        if (pending !== null && pending !== lastSent) {
            sendToRenderer('update-response', pending);
            lastSent = pending;
        }
        pending = null;
    };

    return {
        push(text) {
            if (!started) {
                started = true;
                lastSent = text;
                sendToRenderer('new-response', withQuestion(text, question));
                return;
            }
            pending = text;
            if (!timer) timer = setTimeout(flushPending, RESPONSE_UPDATE_INTERVAL_MS);
        },
        finish(finalText) {
            clearTimeout(timer);
            timer = null;
            if (typeof finalText === 'string') pending = finalText;
            if (!started) {
                if (pending) {
                    started = true;
                    lastSent = pending;
                    sendToRenderer('new-response', withQuestion(pending, question));
                }
                pending = null;
                return;
            }
            flushPending();
        },
        cancel() {
            clearTimeout(timer);
            timer = null;
            pending = null;
        },
    };
}

function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function backendLabel(backend = llmBackend) {
    return { opencode: 'OpenCode', claude: 'Claude' }[backend] || 'Local AI';
}

async function readStreamingResponse(response, onText) {
    const decoder = new TextDecoder();
    let pendingText = '';
    let fullText = '';

    for await (const chunk of response.body) {
        pendingText += decoder.decode(chunk, { stream: true });
        const lines = pendingText.split('\n');
        pendingText = lines.pop() || '';

        for (const line of lines) {
            if (!line.startsWith('data: ')) continue;

            const data = line.slice(6).trim();
            if (!data || data === '[DONE]') continue;

            const event = JSON.parse(data);
            const token = event.choices?.[0]?.delta?.content || '';
            if (!token) continue;

            fullText += token;
            onText(fullText);
        }
    }

    return fullText;
}

async function requestLlama(messages, onText) {
    if (!llamaBaseUrl) {
        throw new Error('Llama server is not running');
    }

    const response = await fetch(`${llamaBaseUrl}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            model: 'local',
            messages,
            stream: true,
            max_tokens: 2048,
            chat_template_kwargs: {
                enable_thinking: false,
            },
        }),
        signal: answerAbort?.signal,
    });

    if (!response.ok || !response.body) {
        const errorText = await response.text();
        throw new Error(`Llama server returned HTTP ${response.status}: ${errorText}`);
    }

    return readStreamingResponse(response, onText);
}

// OpenCode keeps the conversation itself. A conversation that has grown large is replaced by a new one.
async function getOpencodeSessionId(state) {
    if (state.sessionId && state.inputTokens <= MAX_OPENCODE_CONTEXT_TOKENS) {
        return state.sessionId;
    }

    const previous = state.sessionId;
    const sessionId = await state.server.createSession('Cheating Daddy');
    if (state !== opencode) {
        // The session ended while this one was being created
        state.server.deleteSession(sessionId).catch(() => {});
        throw new DOMException('The session ended.', 'AbortError');
    }
    state.sessionId = sessionId;
    state.inputTokens = 0;
    if (previous) {
        console.log('[LocalAI] OpenCode conversation grew large, starting a new one');
        state.server.deleteSession(previous).catch(() => {});
    }
    return sessionId;
}

async function askOpencode(input, emitter) {
    // Taken before any wait: closing the session clears both
    const state = opencode;
    const { signal } = answerAbort;
    const system = currentSystemPrompt;
    const sessionId = await getOpencodeSessionId(state);
    signal.throwIfAborted();
    const result = await state.server.prompt(
        sessionId,
        { ...input, system, model: state.model, variant: state.variant },
        {
            onText: emitter.push,
            onThinking: () => sendToRenderer('update-status', 'Thinking...'),
            onRetry: retry => sendToRenderer('update-status', `OpenCode is retrying: ${retry.message || 'the model is busy'}`),
            signal,
        }
    );
    state.inputTokens = result.inputTokens;
    return result.text;
}

// Claude Code keeps the conversation, so only the new question goes to it.
// content: Anthropic content blocks; summary: the question as text, kept in case Claude Code restarts.
function askClaude(content, summary, emitter) {
    return claude.ask(content, summary, {
        onText: emitter.push,
        onThinking: () => sendToRenderer('update-status', 'Thinking...'),
        onStatus: status => sendToRenderer('update-status', status),
    });
}

// Answers run one at a time: two streams would overwrite each other on screen
function runInOrder(task) {
    const { signal } = answerAbort;
    const tracker = answerTracker;
    tracker.inFlight += 1;
    const run = answerQueue.then(() => {
        signal.throwIfAborted();
        return task();
    });
    answerQueue = run.catch(() => {});
    answerQueue.then(() => {
        tracker.inFlight -= 1;
        // Speech heard while this answer was on its way can be answered now, as one question
        if (tracker === answerTracker && tracker.inFlight === 0) turns?.schedule(0);
    });
    return run;
}

function trimLocalHistory() {
    if (localConversationHistory.length > 20) {
        localConversationHistory = localConversationHistory.slice(-20);
    }
    // A trimmed conversation must still open with the user
    while (localConversationHistory[0]?.role === 'assistant') {
        localConversationHistory.shift();
    }
}

// A question that got no answer must not stay in the history, or the next request has two user turns in a row
function removeFromHistory(entry) {
    const index = localConversationHistory.indexOf(entry);
    if (index >= 0) {
        localConversationHistory.splice(index, 1);
    }
}

// question: { prompt, display }: what goes to the model, and the line shown above the answer
function sendToLlama(question) {
    return runInOrder(() => answerText(question));
}

async function answerText({ prompt, display = '' }) {
    const question = prompt.trim();
    const label = backendLabel();
    const emitter = createResponseEmitter(display);
    let userEntry = null;

    try {
        let answer;
        if (llmBackend === 'opencode') {
            answer = await askOpencode({ text: question }, emitter);
        } else if (llmBackend === 'claude') {
            answer = await askClaude([{ type: 'text', text: question }], question, emitter);
        } else {
            userEntry = { role: 'user', content: question };
            localConversationHistory.push(userEntry);
            trimLocalHistory();
            const messages = [{ role: 'system', content: currentSystemPrompt || 'You are a helpful assistant.' }, ...localConversationHistory];
            answer = await requestLlama(messages, emitter.push);
            if (answer.trim()) {
                localConversationHistory.push({ role: 'assistant', content: answer.trim() });
            }
        }

        emitter.finish(answer);
        if (answer.trim()) {
            saveConversationTurn(question, answer);
        }
        console.log('[LocalAI] Response completed');
        sendToRenderer('update-status', 'Listening...');
    } catch (error) {
        emitter.cancel();
        if (userEntry) removeFromHistory(userEntry);
        if (error.name === 'AbortError') return; // the session ended

        console.error(`[LocalAI] ${label} response error:`, error);
        sendToRenderer('update-status', `${label} error: ${error.message}`);
        // The status line is small, so the reason also goes where the answer would have appeared
        sendToRenderer('new-response', withQuestion(`**${label} error:** ${escapeHtml(error.message)}`, display));
        throw error;
    }
}

function formatDownloadStatus(label, progress) {
    if (!progress.expectedBytes) {
        return `Downloading ${label}...`;
    }

    const percentage = Math.floor((progress.downloadedBytes / progress.expectedBytes) * 100);
    return `Downloading ${label}... ${percentage}%`;
}

function sendDownloadProgress(label, progress = null) {
    const percentage = progress?.expectedBytes ? Math.min(100, Math.floor((progress.downloadedBytes / progress.expectedBytes) * 100)) : null;
    sendToRenderer('local-ai-download-progress', {
        active: true,
        label,
        percentage,
    });
}

function getDirectoryEntries(directoryPath) {
    if (!fs.existsSync(directoryPath)) {
        return new Set();
    }

    const entries = new Set();
    const visit = currentPath => {
        for (const entry of fs.readdirSync(currentPath, { withFileTypes: true })) {
            const entryPath = path.join(currentPath, entry.name);
            entries.add(entryPath);
            if (entry.isDirectory()) {
                visit(entryPath);
            }
        }
    };

    visit(directoryPath);
    return entries;
}

function removeNewLlamaCacheEntries() {
    const cacheDirectory = path.join(getModelsDirectory(), 'llama');
    const currentEntries = Array.from(getDirectoryEntries(cacheDirectory));
    currentEntries.sort((first, second) => second.length - first.length);

    for (const entryPath of currentEntries) {
        if (!llamaCacheSnapshot.has(entryPath)) {
            fs.rmSync(entryPath, { recursive: true, force: true });
        }
    }
}

async function prepareNativeFiles(llamaModelReference, whisperModel, signal, needsLlama = true) {
    const binaryProgress = label => progress => {
        sendToRenderer('update-status', formatDownloadStatus(label, progress));
        sendDownloadProgress(label, progress);
    };

    let llamaBinaryPath = null;
    if (needsLlama) {
        sendDownloadProgress('Checking Llama runner');
        llamaBinaryPath = await ensureNativeBinary('llama', binaryProgress('Llama runner'), signal);
    }

    sendDownloadProgress('Checking Whisper runner');
    const whisperBinaryPath = await ensureNativeBinary('whisper', binaryProgress('Whisper runner'), signal);

    let whisperModelPath;
    sendToRenderer('whisper-downloading', true);
    try {
        sendDownloadProgress('Checking Whisper model');
        whisperModelPath = await ensureWhisperModel(whisperModel, binaryProgress('Whisper model'), signal);
    } finally {
        sendToRenderer('whisper-downloading', false);
    }

    if (!needsLlama) {
        return { whisperBinaryPath, whisperModelPath };
    }

    sendDownloadProgress('Checking language model');
    const llamaFiles = await ensureLlamaModel(llamaModelReference, binaryProgress('Language model'), binaryProgress('Vision model'), signal);
    return {
        llamaBinaryPath,
        whisperBinaryPath,
        whisperModelPath,
        llamaModelPath: llamaFiles.modelPath,
        projectorPath: llamaFiles.projectorPath,
    };
}

function validatePreparedNativeFiles(nativeFiles, needsLlama = true) {
    const requiredFiles = [
        ['Whisper runner', nativeFiles.whisperBinaryPath],
        ['Whisper model', nativeFiles.whisperModelPath],
    ];
    if (needsLlama) {
        requiredFiles.push(
            ['Llama runner', nativeFiles.llamaBinaryPath],
            ['Language model', nativeFiles.llamaModelPath],
            ['Vision model', nativeFiles.projectorPath]
        );
    }

    for (const [label, filePath] of requiredFiles) {
        if (!filePath || !fs.existsSync(filePath)) {
            throw new Error(`${label} path is invalid: ${filePath}`);
        }
    }
}

async function startWhisperServer(executablePath, modelPath) {
    const port = await getAvailablePort();
    whisperBaseUrl = `http://127.0.0.1:${port}`;
    whisperProcess = startNativeServer({
        executablePath,
        arguments: ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port)],
        name: 'Whisper',
    });

    await waitForServer(`${whisperBaseUrl}/`, whisperProcess, 120000);
}

async function startLlamaServer(executablePath, modelPath, projectorPath) {
    if (!modelPath || !fs.existsSync(modelPath)) {
        throw new Error(`Language model path is invalid: ${modelPath}`);
    }
    if (!projectorPath || !fs.existsSync(projectorPath)) {
        throw new Error(`Vision model path is invalid: ${projectorPath}`);
    }

    const port = await getAvailablePort();
    const argumentsList = [
        '--host',
        '127.0.0.1',
        '--port',
        String(port),
        '--alias',
        'local',
        '-c',
        '8192',
        '-m',
        modelPath,
        '--mmproj',
        projectorPath,
    ];

    if (process.platform === 'darwin') {
        argumentsList.push('-ngl', '99');
    }

    llamaBaseUrl = `http://127.0.0.1:${port}`;
    llamaProcess = startNativeServer({
        executablePath,
        arguments: argumentsList,
        name: 'Llama',
    });

    await waitForServer(`${llamaBaseUrl}/health`, llamaProcess, 30 * 60 * 1000);
}

function getOpencodeDataDir() {
    return path.join(getConfigDir(), 'opencode');
}

// Interview transcripts do not belong in the user's own OpenCode history, so the conversation is deleted with the session
function releaseOpencode(state) {
    if (!state) return;
    const sessionId = state.sessionId;
    state.sessionId = null;
    if (sessionId) {
        const deletion = state.server.deleteSession(sessionId).catch(() => {});
        pendingCleanup = Promise.all([pendingCleanup, deletion]).then(() => {});
    }
    state.server.release();
}

// Through the OpenCode app's service when it is installed (same account and allowance as the app), else `opencode serve`
async function startOpencode(model, preferredVariant, signal) {
    const server = await connectOpencode({ dataDir: getOpencodeDataDir(), smallModel: model });
    const state = { server, model, variant: undefined, sessionId: null, inputTokens: 0 };

    try {
        signal.throwIfAborted();

        const models = await server.listModels();
        const info = models.find(entry => entry.id === model);
        if (!info) {
            throw new Error(
                `${model} is not available in your OpenCode. Pick another model, or sign in with "opencode auth login" if it needs an OpenCode Go key.`
            );
        }
        state.variant = pickVariant(info.variants, preferredVariant);

        // One tiny question up front, so an expired key or a used-up free limit shows now rather than mid-session
        sendToRenderer('update-status', `Checking ${info.name}...`);
        sendDownloadProgress(`Checking ${info.name}`);
        await server.checkModel(info, { signal, timeoutMs: OPENCODE_CHECK_TIMEOUT_MS });

        signal.throwIfAborted();
        state.sessionId = await server.createSession('Cheating Daddy');
        return state;
    } catch (error) {
        releaseOpencode(state);
        throw error;
    }
}

// Starts Claude Code and checks the sign-in before anything is downloaded
async function startClaude(model, effort, signal) {
    sendToRenderer('update-status', 'Starting Claude...');
    sendDownloadProgress('Starting Claude');
    const chat = await claudeCode.createChat({ model, effort, systemPrompt: currentSystemPrompt });
    if (signal.aborted) {
        chat.close();
        signal.throwIfAborted();
    }
    return chat;
}

async function listOpencodeModels() {
    const server = await connectOpencode({ dataDir: getOpencodeDataDir() });
    try {
        return await server.listModels();
    } finally {
        server.release(60000);
    }
}

async function initializeLocalSession(model, whisperModel, profile, customPrompt, options = {}) {
    const backend = ['opencode', 'claude'].includes(options.backend) ? options.backend : 'llama';
    const usesLlama = backend === 'llama';
    const label = backendLabel(backend);
    console.log('[LocalAI] Initializing session:', { model, whisperModel, profile, backend });
    sendToRenderer('session-initializing', true);

    let controller = null;
    let opencodeState = null;
    let claudeState = null;
    try {
        closeLocalSession();
        llmBackend = backend;
        controller = new AbortController();
        initializationController = controller;
        llamaCacheSnapshot = getDirectoryEntries(path.join(getModelsDirectory(), 'llama'));
        currentSystemPrompt = getSystemPrompt(profile, withResume(customPrompt, getPreferences().resumeText), false);
        // With both sides heard, questions arrive as labelled lines ("Them: ...", "Me: ...")
        if (speakerSetup(options.audioMode).bothSides) currentSystemPrompt += `\n\n${SPEAKER_NOTE}`;
        llamaModel = usesLlama ? model : null;

        // Check the answering service before downloading anything
        if (backend === 'opencode') {
            sendToRenderer('update-status', 'Starting OpenCode...');
            sendDownloadProgress('Starting OpenCode');
            opencodeState = await startOpencode(model, options.variant, controller.signal);
        } else if (backend === 'claude') {
            claudeState = await startClaude(model, options.effort, controller.signal);
        }

        const nativeFiles = await prepareNativeFiles(model, whisperModel, controller.signal, usesLlama);
        validatePreparedNativeFiles(nativeFiles, usesLlama);

        sendToRenderer('update-status', 'Starting Whisper...');
        sendDownloadProgress('Starting Whisper');
        await startWhisperServer(nativeFiles.whisperBinaryPath, nativeFiles.whisperModelPath);

        if (usesLlama) {
            sendToRenderer('update-status', 'Loading local language model...');
            sendDownloadProgress('Loading language model');
            await startLlamaServer(nativeFiles.llamaBinaryPath, nativeFiles.llamaModelPath, nativeFiles.projectorPath);
        }
        // Cancel can arrive during steps that cannot be interrupted
        controller.signal.throwIfAborted();

        opencode = opencodeState;
        opencodeState = null;
        claude = claudeState;
        answerAbort = new AbortController();
        answerQueue = Promise.resolve();
        audioSources.clear();
        localConversationHistory = [];
        answerTracker = { inFlight: 0 };
        turns = new TurnAssembler({
            audioMode: options.audioMode,
            onQuestion: answerHeard,
            isBusy: () => answerTracker.inFlight > 0,
            isTalking: sources => sources.some(isSourceTalking),
        });

        initializeNewSession(profile, customPrompt);
        isLocalActive = true;
        initializationController = null;
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', `${label} ready - Listening...`);
        console.log('[LocalAI] Session initialized successfully');
        return true;
    } catch (error) {
        const wasCancelled = error.name === 'AbortError' || controller?.signal.aborted;
        if (wasCancelled) {
            console.log('[LocalAI] Initialization cancelled');
        } else {
            console.error('[LocalAI] Initialization error:', error);
        }
        releaseOpencode(opencodeState);
        closeLocalSession();
        if (wasCancelled) {
            removeNewLlamaCacheEntries();
        }
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', wasCancelled ? `${label} setup cancelled` : `${label} error: ${error.message}`);
        if (!wasCancelled) {
            sendToRenderer('session-start-error', `${label} could not start: ${error.message}`);
        }
        return false;
    }
}

// source is 'system' (what the other side says) or 'mic' (the user)
function processLocalAudio(monoChunk24k, source = 'system') {
    if (!isLocalActive) return;

    const state = getAudioSource(source);
    const pcm16k = resample24kTo16k(state, monoChunk24k);
    if (pcm16k.length > 0) {
        processVad(state, pcm16k);
    }
}

function closeLocalSession() {
    isLocalActive = false;
    sessionGeneration += 1;
    turns?.close();
    turns = null;
    initializationController?.abort();
    initializationController = null;
    answerAbort?.abort();
    answerAbort = null;
    answerQueue = Promise.resolve();
    answerTracker = { inFlight: 0 };
    releaseOpencode(opencode);
    opencode = null;
    claude?.close();
    claude = null;
    llmBackend = 'llama';
    stopNativeServer(llamaProcess);
    stopNativeServer(whisperProcess);
    llamaProcess = null;
    whisperProcess = null;
    llamaBaseUrl = null;
    whisperBaseUrl = null;
    llamaModel = null;
    audioSources.clear();
    localConversationHistory = [];
    currentSystemPrompt = null;
}

// Ends the session before the app quits, waiting briefly for OpenCode to delete the conversation
async function shutdown() {
    closeLocalSession();
    await Promise.race([pendingCleanup, new Promise(resolve => setTimeout(resolve, 2000))]);
}

async function cancelLocalInitialization() {
    if (!initializationController) {
        return false;
    }

    initializationController.abort();
    stopNativeServer(llamaProcess);
    stopNativeServer(whisperProcess);
    await new Promise(resolve => setTimeout(resolve, 300));
    removeNewLlamaCacheEntries();
    sendToRenderer('local-ai-download-progress', { active: false });
    sendToRenderer('session-initializing', false);
    return true;
}

function isLocalSessionActive() {
    return isLocalActive;
}

function hasActiveLlm() {
    if (!isLocalActive) return false;
    if (llmBackend === 'opencode') return Boolean(opencode);
    if (llmBackend === 'claude') return Boolean(claude);
    return Boolean(llamaProcess);
}

async function sendLocalText(text) {
    if (!hasActiveLlm()) {
        return { success: false, error: 'No active session' };
    }

    // The answer streams to the window, and failures are shown there, so the caller does not wait for it
    sendToLlama({ prompt: text, display: `You typed: “${text}”` }).catch(() => {});
    return { success: true };
}

async function sendLocalImage(base64Data, prompt, automatic = false) {
    if (!hasActiveLlm()) {
        return { success: false, error: 'No active session' };
    }

    try {
        // Automatic frames must not queue behind a manual question or speech.
        if (automatic && answerTracker.inFlight) return { success: true, busy: true };
        return await runInOrder(() => answerImage(base64Data, prompt, automatic));
    } catch (error) {
        return { success: false, error: error.name === 'AbortError' ? 'The session ended' : error.message };
    }
}

async function answerImage(base64Data, prompt, automatic) {
    const tracker = answerTracker;
    const label = backendLabel();
    const model = { opencode: opencode?.model, claude: claude?.model }[llmBackend] || llamaModel;
    // Buffer automatic replies until we know they are new. Manual requests still stream.
    const emitter = createResponseEmitter(automatic ? 'Auto screenshot' : 'Screenshot');
    const stream = automatic ? { push() {} } : emitter;
    let historyEntry = null;

    try {
        sendToRenderer('update-status', 'Analyzing image...');
        let answer;
        if (llmBackend === 'opencode') {
            answer = await askOpencode({ text: prompt, image: { base64: base64Data, mime: 'image/jpeg', filename: 'screenshot.jpg' } }, stream);
        } else if (llmBackend === 'claude') {
            answer = await askClaude(
                [
                    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: base64Data } },
                    { type: 'text', text: prompt },
                ],
                `${prompt} [screenshot]`,
                stream
            );
        } else {
            // History keeps the question only; the screenshot itself goes with this request alone
            historyEntry = { role: 'user', content: prompt };
            localConversationHistory.push(historyEntry);
            trimLocalHistory();
            const userMessage = {
                role: 'user',
                content: [
                    { type: 'text', text: prompt },
                    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${base64Data}` } },
                ],
            };
            const messages = [
                { role: 'system', content: currentSystemPrompt || 'You are a helpful assistant.' },
                ...localConversationHistory.slice(0, -1),
                userMessage,
            ];
            answer = await requestLlama(messages, stream.push);
        }
        if (tracker !== answerTracker) return { success: false, error: 'The session ended' };
        if (automatic) {
            const key = answerKey(answer);
            if (!key || key === 'NO_CHANGE' || key === tracker.lastAutoAnswer) {
                if (historyEntry) removeFromHistory(historyEntry);
                sendToRenderer('update-status', 'Listening...');
                return { success: true, suppressed: true, model };
            }
            tracker.lastAutoAnswer = key;
        }
        if (historyEntry && answer.trim()) localConversationHistory.push({ role: 'assistant', content: answer.trim() });

        emitter.finish(answer);
        if (answer.trim()) {
            saveScreenAnalysis(prompt, answer, model);
        }
        sendToRenderer('update-status', 'Listening...');
        return { success: true, text: answer, model };
    } catch (error) {
        emitter.cancel();
        if (historyEntry) removeFromHistory(historyEntry);
        if (error.name === 'AbortError') {
            return { success: false, error: 'The session ended' };
        }
        console.error(`[LocalAI] ${label} image error:`, error);
        sendToRenderer('update-status', `${label} image error: ${error.message}`);
        return { success: false, error: error.message };
    }
}

module.exports = {
    initializeLocalSession,
    cancelLocalInitialization,
    processLocalAudio,
    closeLocalSession,
    isLocalSessionActive,
    listOpencodeModels,
    sendLocalText,
    sendLocalImage,
    shutdown,
};
