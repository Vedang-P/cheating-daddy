const fs = require('fs');
const os = require('os');
const path = require('path');
const { getSystemPrompt } = require('./prompts');
const { sendToRenderer, initializeNewSession, saveConversationTurn } = require('./gemini');
const {
    ensureNativeBinary,
    ensureFastWhisperBinary,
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
let promptInputs = null; // { profile, customPrompt }, so the prompt can follow the Response length setting live

// The system prompt for the next request. Rebuilt each time so a change to "Response length" in Settings
// applies to the very next answer instead of waiting for a new session.
// detail: a Response length for this one answer ("Longer" = detailed, "Shorter" = brief), instead of the setting
function activeSystemPrompt(detail) {
    if (!promptInputs) return currentSystemPrompt;
    try {
        return getSystemPrompt(
            promptInputs.profile,
            promptInputs.customPrompt,
            false,
            detail || require('../storage').getPreferences().responseDetail
        );
    } catch {
        return currentSystemPrompt;
    }
}
let isLocalActive = false;
// Which model answers: 'llama' = local GGUF model, 'claude' = Claude via the user's subscription,
// 'opencode' = OpenCode API key. Whisper always runs locally.
let llmBackend = 'llama';
let opencodeClient = null; // OpenCode API client (opencode backend)
const BACKEND_LABELS = { llama: 'Local AI', claude: 'Claude', opencode: 'OpenCode' };
let claudeChat = null;
let claudeImageChatPromise = null; // separate session for screenshots, only when their model/effort differ from text
let claudeSettings = null; // { model, effort, imageModel, imageEffort }
let initializationController = null;
let llamaCacheSnapshot = new Set();

// ── Live audio pipeline: the interviewer's speech -> text -> model ──
//
// Audio arrives as 0.1 s frames. While someone talks, their speech is cut into segments at natural pauses and each
// segment is transcribed right away, one after another, so when they stop only the last few seconds are left to do.
//   - 1 s of quiet ends an utterance: its text is sent to the model.
//   - A monologue is also sent every PERIODIC_SEND_BYTES of speech, so an answer never waits for a pause that never comes.
//   - Whisper gets one request at a time. Real transcriptions always go first; the live preview of the words being
//     spoken only runs when Whisper has nothing else to do. Every request has a timeout.
//   - If Whisper falls behind the speaker (a model that is too slow for this computer), it is switched to a faster
//     model that is already downloaded, and the user is told.
//   - A question heard while an answer is still being written waits for that answer instead of writing over it.

const FRAME_BYTES = 3200; // 0.1 s of 16 kHz PCM16
const SECOND_BYTES = 32000;
const START_FRAMES = 2; // 0.2 s of voice starts an utterance
const PREROLL_FRAMES = 3; // keep 0.3 s from before the voice was detected, so the first syllable is not cut off
const SOFT_PAUSE_FRAMES = 3; // 0.3 s of quiet: a natural break
const END_FRAMES = 10; // 1 s of quiet ends the utterance
const KEEP_TAIL_FRAMES = 3; // keep 0.3 s of the trailing quiet
const SOFT_CUT_MIN_BYTES = 6 * SECOND_BYTES; // only cut a segment at a pause once it is 6 s long (short pieces lose context)
const HARD_CUT_BYTES = 12 * SECOND_BYTES; // a segment never grows past 12 s (Whisper's window is 14 s in fast mode)
const HARD_CUT_SEARCH_FRAMES = 30; // the hard cut goes at the quietest moment of the last 3 s
const PERIODIC_SEND_BYTES = 20 * SECOND_BYTES; // a monologue is sent to the model after every 20 s of speech
const MIN_UTTERANCE_BYTES = 16000; // under 0.5 s is a click or a cough, not a question
const INTERIM_EVERY_BYTES = SECOND_BYTES; // live preview at most once per second of new speech
const INTERIM_MAX_BYTES = 8 * SECOND_BYTES; // the preview only looks at the newest 8 s
const SLOW_WHISPER_MS = 4000; // Whisper taking longer than this, and longer than the audio itself, for a piece of speech means it cannot keep up
const NOISE_WINDOW = 100; // frames (10 s) used to estimate the background noise level

// Energy thresholds, relative to the background noise so a call with a noisy line still finds the pauses
const MIN_START_RMS = 0.015;
const MIN_STAY_RMS = 0.009;

let pipelineGen = 0; // bumped when a session closes, so late results from the old one are ignored
const vad = { speaking: false, speechRun: 0, quietRun: 0, preroll: [], noise: [] };
let seg = null; // the open segment: { frames: [{ buf, rms }], bytes, voiced, sinceInterim }
let utt = null; // the utterance being heard: { id, parts: [{ promise, text }], bytes }
let spec = null; // early transcript of a short segment, started at the first pause: { job, frames }
let uttCounter = 0;
let utteranceChain = Promise.resolve(); // utterances are finished in the order they were spoken
let pendingParts = []; // heard but not yet sent: [{ uttId, text }], answered together
const suppressedUtts = new Set(); // utterances the user replaced with their own corrected text
let questionLoop = null;

function resetPipeline() {
    pipelineGen += 1;
    Object.assign(vad, { speaking: false, speechRun: 0, quietRun: 0, preroll: [], noise: [] });
    seg = null;
    utt = null;
    spec = null;
    utteranceChain = Promise.resolve();
    pendingParts = [];
    suppressedUtts.clear();
    questionLoop = null;
    frameRemainder = Buffer.alloc(0);
    for (const job of whisperQueue.splice(0)) job.cancel();
    whisperSlowCount = 0;
    whisperSwitching = null;
}

function live(stage, text = '', extra = {}) {
    sendToRenderer('live-input', { stage, text, ts: Date.now(), ...extra });
}

// ── Whisper: one request at a time ──

let whisperWindowLimited = false; // fast mode: Whisper handles at most 14 s per request
let whisperSetup = null; // { executablePath, modelPath, model }
const whisperQueue = [];
let whisperBusy = false;
let whisperSlowCount = 0;
let whisperSwitching = null;
let lastWhisperMs = 0;

class TranscriptionCancelled extends Error {}

// kind: 'final' (part of what is sent to the model) or 'interim' (live preview, dropped whenever there is real work)
function queueTranscription(pcm, kind) {
    const job = { pcm, kind, queuedAt: Date.now(), cancelled: false, gen: pipelineGen };
    job.promise = new Promise((resolve, reject) => {
        job.resolve = resolve;
        job.reject = reject;
    });
    job.promise.catch(() => {}); // a failure is handled where the result is used
    job.cancel = () => {
        if (job.cancelled) return;
        job.cancelled = true;
        job.reject(new TranscriptionCancelled('cancelled'));
    };
    if (kind === 'interim') {
        for (const old of whisperQueue.filter(j => j.kind === 'interim')) {
            old.cancel();
            whisperQueue.splice(whisperQueue.indexOf(old), 1);
        }
    }
    whisperQueue.push(job);
    pumpWhisper();
    return job;
}

function queuedFinalBytes() {
    return whisperQueue.filter(j => j.kind === 'final' && !j.cancelled).reduce((n, j) => n + j.pcm.length, 0);
}

async function pumpWhisper() {
    if (whisperBusy) return;
    whisperBusy = true;
    try {
        while (whisperQueue.length) {
            if (whisperSwitching) await whisperSwitching;
            const index = whisperQueue.findIndex(j => j.kind === 'final');
            const job = whisperQueue.splice(index === -1 ? 0 : index, 1)[0];
            if (job.cancelled || job.gen !== pipelineGen) continue;
            const started = Date.now();
            try {
                const text = await transcribeChunk(job.pcm);
                lastWhisperMs = Date.now() - started;
                job.resolve(text);
            } catch (error) {
                job.reject(error);
            }
            if (job.kind === 'final' && job.gen === pipelineGen) checkWhisperKeepsUp(Date.now() - started, (job.pcm.length / SECOND_BYTES) * 1000);
        }
    } finally {
        whisperBusy = false;
    }
}

// A model that is slower than the speaker builds an ever-growing backlog: questions arrive minutes late.
// Two slow segments in a row switch Whisper to the fastest model already on disk.
function checkWhisperKeepsUp(lagMs, audioMs) {
    if (lagMs < SLOW_WHISPER_MS || lagMs < audioMs * 0.8) {
        whisperSlowCount = 0;
        return;
    }
    whisperSlowCount += 1;
    console.warn(
        `[LocalAI] Whisper is slow: ${Math.round(lagMs / 100) / 10}s for ${Math.round(audioMs / 100) / 10}s of speech (${whisperSlowCount})`
    );
    if (whisperSlowCount >= 2 && !whisperSwitching) {
        whisperSwitching = switchToFasterWhisper(lagMs).finally(() => {
            whisperSwitching = null;
        });
    }
}

const WHISPER_SPEED_ORDER = ['tiny.en', 'tiny', 'base.en', 'base', 'small.en', 'small', 'medium.en', 'medium'];

async function switchToFasterWhisper(lagMs, atStartup = false) {
    if (!whisperSetup) return;
    const current = WHISPER_SPEED_ORDER.indexOf(whisperSetup.model);
    const dir = path.dirname(whisperSetup.modelPath);
    const faster = WHISPER_SPEED_ORDER.filter((name, i) => (current === -1 || i < current) && fs.existsSync(path.join(dir, `ggml-${name}.bin`)));
    if (!faster.length) {
        if (!whisperSetup.warned) live('notice', `Transcription is slow on this computer (${Math.round(lagMs / 1000)} s per piece of speech).`);
        whisperSetup.warned = true;
        return;
    }
    const next = faster[0];
    const gen = pipelineGen;
    const oldProcess = whisperProcess;
    try {
        sendToRenderer('update-status', `Switching Whisper to ${next}...`);
        const started = await launchWhisper(whisperSetup.executablePath, path.join(dir, `ggml-${next}.bin`));
        if (gen !== pipelineGen || (!atStartup && !isLocalActive)) {
            stopNativeServer(started.process);
            return;
        }
        const from = whisperSetup.model;
        stopNativeServer(oldProcess);
        whisperProcess = started.process;
        whisperBaseUrl = started.url;
        whisperWindowLimited = started.fast;
        lastWhisperMs = started.probeMs;
        whisperSetup = { ...whisperSetup, modelPath: path.join(dir, `ggml-${next}.bin`), model: next };
        whisperSlowCount = 0;
        console.log(`[LocalAI] Whisper switched from ${from} to ${next}`);
        live(
            'notice',
            `Whisper ${from} is too slow on this computer (${Math.round(lagMs / 1000)} s per piece of speech), so this session switched to ${next} to keep answers live. You can change the model in Settings.`
        );
    } catch (error) {
        console.warn('[LocalAI] Could not switch Whisper model:', error.message);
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

// Whisper's typical inventions on noise or silence
const NON_SPEECH = /\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g;
const FILLER_ONLY = /^(?:thank you\.?|thanks for watching[.!]?|you\.?|bye\.?|okay\.?|so\.?|um\.?|uh\.?|[.,!?\s>"'-]*)$/i;

function cleanTranscript(text) {
    const cleaned = String(text || '')
        .replace(NON_SPEECH, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (FILLER_ONLY.test(cleaned) || looksLikeVocabularyEcho(cleaned)) return '';
    return cleaned;
}

// ── Vocabulary hint ──
// Whisper is given a list of the technical terms and names likely to come up: common interview vocabulary plus the
// terms in the user's own custom prompt. It biases the spelling toward them. Measured on spoken technical questions with
// small.en, terms like ZSET, rvalue, Qdrant and PostgreSQL went from 82% to 92% right.
const BASE_VOCABULARY = [
    'API',
    'REST',
    'gRPC',
    'GraphQL',
    'WebSocket',
    'SSE',
    'HTTP',
    'TCP',
    'UDP',
    'DNS',
    'CDN',
    'JSON',
    'SQL',
    'NoSQL',
    'PostgreSQL',
    'MySQL',
    'MongoDB',
    'Redis',
    'ZSET',
    'Kafka',
    'RabbitMQ',
    'Elasticsearch',
    'Kubernetes',
    'StatefulSet',
    'DaemonSet',
    'Docker',
    'Nginx',
    'AWS',
    'GCP',
    'Azure',
    'CI/CD',
    'microservices',
    'sharding',
    'MVCC',
    'ACID',
    'CAP theorem',
    'idempotent',
    'p99 latency',
    'throughput',
    'LRU cache',
    'hash map',
    'BFS',
    'DFS',
    'O(n log n)',
    'O(1)',
    'heap',
    'trie',
    'B-tree',
    'mutex',
    'semaphore',
    'lock-free',
    'compare-and-swap',
    'cache line',
    'SIMD',
    'C++',
    'std::move',
    'rvalue',
    'RAII',
    'Python',
    'Java',
    'TypeScript',
    'React',
    'Next.js',
    'Node.js',
    'FastAPI',
    'PyTorch',
    'TensorFlow',
    'LLM',
    'RAG',
    'embeddings',
    'transformer',
    'HFT',
    'market making',
    'order book',
    'Sharpe ratio',
    'Black-Scholes',
];
const COMMON_CAPITALIZED = new Set(
    (
        'I A An The This That These Those It Its If In On At For From With Without And Or But So As Be By To Of Do Does Did Is Are ' +
        'Was Were Has Have Had Not No Yes My Me We Our You Your They Their He She His Her Him What When Where Which Who Why How ' +
        'Also Other Some Any All Each Every Use Using Used About After Before Between Into Over Under Than Then There Here Short ' +
        'Long Skills Projects Coursework Candidate Self Friend Head Team Research Systems Challenge Workshop Intern'
    ).split(' ')
);
const ENGLISH_WORDS = new Set(
    (
        'for get set put post update delete select insert keys key values value data user users results result accepted measured ' +
        'target targets metrics metric double single events event progressive design concept planner rate sprint match king queen ' +
        'black white streams stream engine critic coder likely weaknesses strengths architecture completed pending running failed ' +
        'success error errors true false null none new old first last next previous high low fast slow small large total time ' +
        'state status mode type types level levels note notes example examples question questions answer answers problem problems ' +
        'solution solutions approach approaches system systems project projects model models score scores team teams work worked ' +
        'build built test tests tested final summary overview details detail role roles open close start end done ready'
    ).split(' ')
);
const VOCABULARY_MAX_CHARS = 700; // longer hints lose their start: Whisper keeps only the last ~220 tokens
const VOCABULARY_BASE_CHARS = 400; // share of the hint for common interview terms; the rest is the user's own
let whisperVocabulary = '';

function buildWhisperVocabulary(customPrompt) {
    const text = String(customPrompt || '');
    const counts = new Map();
    for (const match of text.matchAll(/(?<![\w.+#/-])([A-Za-z][\w+#./-]*[\w+#])(?![\w+#-])/g)) {
        const word = match[1];
        if (word.length > 30) continue;
        // acronyms and mixed case (PostgreSQL, LoRaWAN), words with digits or symbols (C++, Next.js, H7CTF)
        const technical = /[A-Z].*[A-Z]|\d|[+#]|\w\.\w/.test(word);
        // capitalized names that do not start a sentence (Zapdos, Janus, Qdrant)
        const before = text.slice(Math.max(0, match.index - 3), match.index);
        const name = /^[A-Z][a-z]{2,}$/.test(word) && /\S/.test(before) && !/[.!?•\n]\s*$/.test(before) && !COMMON_CAPITALIZED.has(word);
        if (!technical && !/^[A-Z][a-z]{2,}$/.test(word)) continue;
        const seen = counts.get(word) || { n: 0, technical: false, name: false };
        counts.set(word, { n: seen.n + 1, technical: seen.technical || technical, name: seen.name || name });
    }
    // A plain capitalized word counts as a name when it appears mid-sentence at least once and comes up more than once.
    // Ordinary English words (UPDATE, Results, Likely) are skipped: Whisper already spells those right.
    const own = [...counts.entries()]
        .filter(([word, c]) => !ENGLISH_WORDS.has(word.toLowerCase()) && (c.technical || (c.name && c.n >= 2)))
        .sort((a, b) => b[1].n - a[1].n)
        .map(([word]) => word);
    const ownLower = new Set(own.map(word => word.toLowerCase()));
    // a fixed share for common interview terms, the rest for the user's own, most frequent first
    const base = [];
    for (const term of BASE_VOCABULARY) {
        if (ownLower.has(term.toLowerCase())) continue;
        if ([...base, term].join(', ').length > VOCABULARY_BASE_CHARS) break;
        base.push(term);
    }
    const ownPart = [];
    for (const word of own) {
        if ([...base, ...ownPart, word].join(', ').length > VOCABULARY_MAX_CHARS - 32) break;
        ownPart.push(word);
    }
    // the user's own terms go last, the most frequent at the very end, since a cut hint keeps its end
    return `Technical interview. Terms: ${[...base, ...ownPart.reverse()].join(', ')}.`;
}

// With a hint, Whisper sometimes "hears" the list itself in silence or noise: a comma-separated run of hint terms
function looksLikeVocabularyEcho(text) {
    if (!whisperVocabulary || !text) return false;
    if (/technical interview\.? terms/i.test(text)) return true;
    const parts = text
        .split(/[,;]/)
        .map(part => part.trim().replace(/[.]+$/, '').toLowerCase())
        .filter(Boolean);
    if (parts.length < 4) return false;
    const hint = whisperVocabulary.toLowerCase();
    const listed = parts.filter(part => part.length <= 30 && hint.includes(part)).length;
    return listed / parts.length >= 0.6;
}

async function transcribeChunk(pcm16kBuffer, baseUrl = whisperBaseUrl) {
    if (!baseUrl) {
        throw new Error('Whisper server is not running');
    }

    const wavBuffer = createWavBuffer(pcm16kBuffer);
    const formData = new FormData();
    formData.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'speech.wav');
    formData.append('response_format', 'json');
    formData.append('temperature', '0.0');
    formData.append('language', 'en');
    if (whisperVocabulary) formData.append('prompt', whisperVocabulary);

    // Generous, but never forever: a stuck Whisper must not leave the window on "Transcribing..."
    const seconds = pcm16kBuffer.length / SECOND_BYTES;
    const response = await fetch(`${baseUrl}/inference`, {
        method: 'POST',
        body: formData,
        signal: AbortSignal.timeout(Math.round(30000 + seconds * 4000)),
    }).catch(error => {
        throw new Error(error.name === 'TimeoutError' ? 'Whisper took too long to answer' : error.message);
    });

    if (!response.ok) {
        throw new Error(`Whisper server returned HTTP ${response.status}`);
    }

    const result = await response.json();
    const text = cleanTranscript(result.text);
    console.log('[LocalAI] Transcription:', text);
    return text;
}

// ── Voice activity: frames -> segments -> utterances ──

let resampleRemainder = Buffer.alloc(0);
let frameRemainder = Buffer.alloc(0); // audio that does not fill a whole 0.1 s frame yet

function resample24kTo16k(inputBuffer) {
    const combined = Buffer.concat([resampleRemainder, inputBuffer]);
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
    resampleRemainder = remainderStart < combined.length ? combined.slice(remainderStart) : Buffer.alloc(0);

    return outputBuffer;
}

function calculateRms(pcm16Buffer) {
    const samples = Math.floor(pcm16Buffer.length / 2);
    if (samples === 0) return 0;

    let sumSquares = 0;
    for (let i = 0; i < samples; i++) {
        const sample = pcm16Buffer.readInt16LE(i * 2) / 32768;
        sumSquares += sample * sample;
    }

    return Math.sqrt(sumSquares / samples);
}

// Background level = the quietest 10% of the last 10 s. Gaps between words keep it low while someone talks;
// a constantly noisy line raises it, so the pauses in that speech are still found.
function noiseLevel() {
    if (vad.noise.length < 20) return 0.004;
    const sorted = [...vad.noise].sort((a, b) => a - b);
    return Math.min(0.05, sorted[Math.floor(sorted.length * 0.1)]);
}

function newSegment(frames = []) {
    return { frames, bytes: frames.reduce((n, f) => n + f.buf.length, 0), voiced: frames.filter(f => f.voice).length, sinceInterim: 0 };
}

function segmentPcm(frames) {
    return Buffer.concat(frames.map(f => f.buf));
}

function processFrame(buf) {
    const rms = calculateRms(buf);
    vad.noise.push(rms);
    if (vad.noise.length > NOISE_WINDOW) vad.noise.shift();
    const noise = noiseLevel();
    const startRms = Math.max(MIN_START_RMS, noise * 3.5);
    const stayRms = Math.max(MIN_STAY_RMS, noise * 2.2);
    const frame = { buf: Buffer.from(buf), rms, voice: rms > (vad.speaking ? stayRms : startRms) };

    if (!vad.speaking) {
        vad.preroll.push(frame);
        if (vad.preroll.length > PREROLL_FRAMES + START_FRAMES) vad.preroll.shift();
        vad.speechRun = frame.voice ? vad.speechRun + 1 : 0;
        if (vad.speechRun >= START_FRAMES) startUtterance(rms);
        return;
    }

    seg.frames.push(frame);
    seg.bytes += frame.buf.length;
    seg.sinceInterim += frame.buf.length;

    if (frame.voice) {
        seg.voiced += 1;
        vad.quietRun = 0;
        // the speaker carried on: the early transcript was of an unfinished sentence
        if (spec) {
            spec.job.cancel();
            spec = null;
        }
    } else {
        vad.quietRun += 1;
        if (vad.quietRun === SOFT_PAUSE_FRAMES) {
            if (seg.bytes >= SOFT_CUT_MIN_BYTES) cutSegment(seg.frames.length);
            else if (seg.voiced > 0 && seg.bytes >= MIN_UTTERANCE_BYTES) {
                // start on the text now; if the quiet lasts it is the last piece of the question, ready early
                spec = { job: queueTranscription(segmentPcm(seg.frames), 'final'), frames: seg.frames.length };
            }
        }
        if (vad.quietRun >= END_FRAMES) {
            endUtterance();
            return;
        }
    }

    if (seg.bytes >= HARD_CUT_BYTES) {
        // no pause long enough: cut at the quietest moment of the last few seconds
        const from = Math.max(1, seg.frames.length - HARD_CUT_SEARCH_FRAMES);
        let cut = seg.frames.length;
        let quietest = Infinity;
        for (let i = from; i < seg.frames.length; i++) {
            if (seg.frames[i].rms < quietest) {
                quietest = seg.frames[i].rms;
                cut = i + 1;
            }
        }
        cutSegment(cut);
    }

    if (seg.sinceInterim >= INTERIM_EVERY_BYTES) {
        seg.sinceInterim = 0;
        requestInterim();
    }
}

function startUtterance(rms) {
    vad.speaking = true;
    vad.quietRun = 0;
    vad.speechRun = 0;
    seg = newSegment(vad.preroll.splice(0));
    utt = { id: ++uttCounter, parts: [], bytes: 0 };
    console.log('[LocalAI] Speech started (RMS:', rms.toFixed(4), ')');
    sendToRenderer('update-status', 'Listening... (speech detected)');
    live('hearing', '', { uttId: utt.id });
}

// What has been transcribed of the current utterance so far, in order
function committedText(u) {
    const texts = [];
    for (const part of u.parts) {
        if (part.text === undefined) break;
        if (part.text) texts.push(part.text);
    }
    return texts.join(' ');
}

function addPart(u, job, bytes) {
    const part = { promise: job.promise, text: undefined };
    u.parts.push(part);
    u.bytes += bytes;
    const gen = pipelineGen;
    job.promise.then(
        text => {
            part.text = text;
            if (gen === pipelineGen && u === utt && vad.speaking) {
                const shown = committedText(u);
                if (shown) live('hearing', shown, { uttId: u.id });
            }
        },
        () => {
            part.text = '';
        }
    );
}

// Sends the first `count` frames of the open segment to Whisper; the rest stays open
function cutSegment(count) {
    const frames = seg.frames.slice(0, count);
    const rest = seg.frames.slice(count);
    if (frames.some(f => f.voice)) {
        const pcm = segmentPcm(frames);
        const job = spec && spec.frames === frames.length ? spec.job : queueTranscription(pcm, 'final');
        if (spec && job !== spec.job) spec.job.cancel();
        addPart(utt, job, pcm.length);
    } else if (spec) {
        spec.job.cancel();
    }
    spec = null;
    seg = newSegment(rest);

    // a long monologue: send what has been said so far and keep listening
    if (utt.bytes >= PERIODIC_SEND_BYTES) {
        const done = utt;
        utt = { id: ++uttCounter, parts: [], bytes: 0 };
        finishUtterance(done, true);
    }
}

function endUtterance() {
    vad.speaking = false;
    vad.speechRun = 0;
    // keep a little of the trailing quiet, drop the rest
    const keep = seg.frames.length - (END_FRAMES - KEEP_TAIL_FRAMES);
    const frames = seg.frames.slice(0, Math.max(0, keep));
    const usable = frames.some(f => f.voice) && (utt.parts.length > 0 || segmentPcm(frames).length >= MIN_UTTERANCE_BYTES);
    if (spec && usable && spec.frames <= seg.frames.length) {
        // the early transcript covers exactly this audio (only quiet came after it)
        addPart(utt, spec.job, segmentPcm(seg.frames.slice(0, spec.frames)).length);
    } else {
        spec?.job.cancel();
        if (usable) addPart(utt, queueTranscription(segmentPcm(frames), 'final'), segmentPcm(frames).length);
    }
    spec = null;
    seg = null;
    const done = utt;
    utt = null;
    console.log('[LocalAI] Speech ended,', done.bytes, 'bytes in', done.parts.length, 'piece(s)');
    if (!done.parts.length) {
        sendToRenderer('update-status', 'Listening...');
        live('done', '', { empty: true });
        return;
    }
    sendToRenderer('update-status', 'Transcribing...');
    live('transcribing', committedText(done), { uttId: done.id });
    finishUtterance(done, false);
}

function finishUtterance(u, partial) {
    const gen = pipelineGen;
    utteranceChain = utteranceChain.then(async () => {
        const results = await Promise.allSettled(u.parts.map(p => p.promise));
        if (gen !== pipelineGen || !isLocalActive) return;
        // the user already sent their own corrected version of this speech
        if (u.suppressed || suppressedUtts.has(u.id)) return;
        const text = results
            .filter(r => r.status === 'fulfilled')
            .map(r => r.value)
            .filter(Boolean)
            .join(' ')
            .trim();
        const failure = results.find(r => r.status === 'rejected' && !(r.reason instanceof TranscriptionCancelled));
        if (!text) {
            if (failure) {
                console.error('[LocalAI] Transcription error:', failure.reason);
                sendToRenderer('update-status', 'Transcription error: ' + failure.reason.message);
                live('error', 'Transcription error: ' + failure.reason.message);
            } else if (!partial) {
                console.log('[LocalAI] Empty transcription, skipping');
                if (!questionLoop) sendToRenderer('update-status', 'Listening...');
                live('done', '', { empty: true });
            }
            return;
        }
        if (failure) console.warn('[LocalAI] Part of the speech could not be transcribed:', failure.reason.message);
        deliverQuestion(text, u.id);
    });
}

function requestInterim() {
    if (!whisperBaseUrl || !seg || !utt) return;
    // only when Whisper is idle and quick enough that the preview cannot delay the real transcription
    if (whisperBusy || whisperQueue.length || whisperSwitching || lastWhisperMs > 3000) return;
    let pcm = segmentPcm(seg.frames);
    if (pcm.length < MIN_UTTERANCE_BYTES || !seg.voiced) return;
    if (pcm.length > INTERIM_MAX_BYTES) pcm = pcm.subarray(pcm.length - INTERIM_MAX_BYTES);
    const u = utt;
    const gen = pipelineGen;
    queueTranscription(pcm, 'interim').promise.then(
        text => {
            if (gen !== pipelineGen || u !== utt || !vad.speaking || !text) return;
            live('hearing', [committedText(u), text].filter(Boolean).join(' '), { uttId: u.id });
        },
        () => {}
    );
}

// ── Questions -> answers ──
// Spoken and typed questions are answered one at a time (a question heard during an answer is answered right after it).
// A screenshot answer runs alongside: it never holds up what the interviewer says, and the interviewer never holds it up.

function textTurns() {
    // screenshots and re-answers (Longer, Shorter, Regenerate, Backup, a corrected question) run alongside: a new
    // question from the interviewer never waits for them
    return [...activeTurns].filter(turn => !turn.image && !turn.alongside);
}

async function waitForTextAnswers() {
    for (let list = textTurns(); list.length; list = textTurns()) await Promise.allSettled(list.map(turn => turn.run));
}

const pendingText = () => pendingParts.map(part => part.text).join(' ');

function deliverQuestion(text, uttId = null) {
    pendingParts.push({ uttId, text });
    if (questionLoop || textTurns().length) {
        // an answer is still being written: this question is answered right after it, not on top of it
        live('heard', pendingText(), { queued: true, uttIds: pendingParts.map(part => part.uttId).filter(Boolean) });
        sendToRenderer('update-status', 'Heard the next question - answering it after the current answer');
    }
    if (questionLoop) return;
    const gen = pipelineGen;
    questionLoop = (async () => {
        try {
            while (pendingParts.length && gen === pipelineGen && isLocalActive) {
                await waitForTextAnswers();
                if (gen !== pipelineGen || !isLocalActive || !pendingParts.length) break;
                const parts = pendingParts;
                pendingParts = [];
                const question = parts.map(part => part.text).join(' ');
                const uttIds = parts.map(part => part.uttId).filter(Boolean);
                live('heard', question, { uttIds });
                sendToRenderer('update-status', 'Generating response...');
                try {
                    await sendToLlama(question, { spoken: true, uttIds });
                } catch (error) {
                    // runTurn already showed the failure
                    console.error('[LocalAI] Response error:', error);
                }
            }
        } finally {
            if (gen === pipelineGen) questionLoop = null;
        }
    })();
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

// Creates the screenshot session once. Callers share one promise, so simultaneous screenshots
// cannot each start their own session, and a session closed mid-creation is shut down again.
function getClaudeImageChat() {
    if (!claudeImageChatPromise) {
        const parent = claudeChat;
        const settings = claudeSettings;
        const prompt = currentSystemPrompt;
        const promise = (async () => {
            const chat = await require('./claudeai').createChat({
                model: settings.imageModel,
                effort: settings.imageEffort,
                systemPrompt: prompt,
                alreadyVerified: true,
            });
            if (claudeChat !== parent) {
                chat.close();
                throw new Error('Claude session closed');
            }
            chat.history = parent.history.slice();
            if (chat.history.length) {
                const earlier = chat.history.map(t => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text}`).join('\n\n');
                chat.addNote(`Conversation so far:\n\n${earlier}`);
            }
            return chat;
        })();
        claudeImageChatPromise = promise;
        // A failed start must not be cached, so the next screenshot can try again
        promise.catch(() => {
            if (claudeImageChatPromise === promise) claudeImageChatPromise = null;
        });
    }
    return claudeImageChatPromise;
}

// The last message is always the newest user turn; Claude keeps earlier turns in its own session.
async function requestClaude(messages, onText) {
    if (!claudeChat) {
        throw new Error('Claude session is not running');
    }

    const last = messages[messages.length - 1];
    const parts = typeof last.content === 'string' ? [{ type: 'text', text: last.content }] : last.content;
    const blocks = [];
    let summary = '';
    for (const part of parts) {
        if (part.type === 'text') {
            blocks.push({ type: 'text', text: part.text });
            summary += part.text;
        } else if (part.type === 'image_url') {
            const match = /^data:(image\/[a-z+.-]+);base64,(.+)$/s.exec(part.image_url?.url || '');
            if (match) {
                blocks.push({ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } });
                summary += ' [screenshot]';
            }
        }
    }

    const hasImage = blocks.some(block => block.type === 'image');
    if (!hasImage) {
        return claudeChat.ask(blocks, summary.trim(), onText);
    }

    // Same model and effort as text: stay in the main session
    const sameAsText =
        claudeSettings.imageModel === claudeSettings.model && (claudeSettings.imageEffort || 'default') === (claudeSettings.effort || 'default');
    if (sameAsText) {
        return claudeChat.ask(blocks, summary.trim(), onText);
    }

    // Otherwise screenshots get their own session. It starts with the conversation so far. The main session gets the
    // real screenshot and the answer with its next message (Claude does not trust a mere description of an image),
    // so follow-up questions about it work.
    const imageChat = await getClaudeImageChat();
    const answer = await imageChat.ask(blocks, summary.trim(), onText);
    const question = summary.replace('[screenshot]', '').trim();
    claudeChat.addNote([
        {
            type: 'text',
            text: `For context, earlier I shared the screenshot below${question ? ` with the message "${question}"` : ''} and you answered "${answer}".`,
        },
        ...blocks.filter(block => block.type === 'image'),
    ]);
    claudeChat.history.push({ role: 'user', text: summary.trim() }, { role: 'assistant', text: answer });
    if (claudeChat.history.length > 400) claudeChat.history = claudeChat.history.slice(-400);
    return answer;
}

function requestOpencode(messages, onText, options) {
    if (!opencodeClient) {
        throw new Error('OpenCode session is not running');
    }
    return opencodeClient.request(messages, onText, options);
}

function requestLlm(messages, onText, options = {}) {
    if (llmBackend === 'claude') return requestClaude(messages, onText);
    if (llmBackend === 'opencode') return requestOpencode(messages, onText, options);
    return requestLlama(messages, onText);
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
    });

    if (!response.ok || !response.body) {
        const errorText = await response.text();
        throw new Error(`Llama server returned HTTP ${response.status}: ${errorText}`);
    }

    return readStreamingResponse(response, onText);
}

// How much of the conversation is sent back to the model with every question. The old fixed limit of 20 messages (10
// questions) forgot the start of an interview within minutes. Cloud models get a size budget instead: roughly 60k tokens,
// which holds well over an hour of interview questions and answers. The small local model keeps its short window.
const HISTORY_LIMITS = {
    llama: { messages: 20, chars: 24000 },
    opencode: { messages: 1000, chars: 240000 },
    claude: { messages: 1000, chars: 240000 },
};

function messageChars(message) {
    return typeof message.content === 'string' ? message.content.length : JSON.stringify(message.content).length;
}

// Drops the oldest messages until the conversation fits the limits of the active backend
function trimHistory() {
    const limit = HISTORY_LIMITS[llmBackend] || HISTORY_LIMITS.llama;
    let total = localConversationHistory.reduce((n, m) => n + messageChars(m), 0);
    let drop = 0;
    while (drop < localConversationHistory.length - 1 && (localConversationHistory.length - drop > limit.messages || total > limit.chars)) {
        total -= messageChars(localConversationHistory[drop]);
        drop++;
    }
    // Start on a question, not on an answer whose question was dropped
    while (drop < localConversationHistory.length - 1 && localConversationHistory[drop].role !== 'user') drop++;
    if (drop > 0) localConversationHistory = localConversationHistory.slice(drop);
}

// ── Turns: one question (typed, spoken or a screenshot) and its answer ──

let lastTurn = null; // the newest question, kept so it can be answered again
const allTurns = new Map(); // turnId -> turn, so an earlier question can be corrected and asked again
const activeTurns = new Set(); // turns whose answer is being generated right now
let turnCounter = 0;

// What each re-answer hotkey asks for. The note is added to the system prompt for that one answer only.
const REANSWER_MODES = {
    regenerate: {
        note: 'Give a fresh answer to the same question, taking a different angle or wording than your previous one.',
        status: 'Regenerating...',
    },
    // answered exactly as with Response length = Detailed, whatever the setting is
    longer: {
        detail: 'detailed',
        ask: 'Give the detailed version: a thorough, well-structured answer, whatever length the question above asks for.',
        note: 'The candidate asked for the detailed version of your answer to this question. This overrides any length the question itself asks for (such as "in two sentences"). It must be clearly longer and deeper than your previous answer: explain the reasoning step by step, give concrete examples, and for technical or coding questions give the approach, full code, time and space complexity, edge cases and trade-offs. Structure it with headings or bullets.',
        status: 'Making it detailed...',
    },
    // answered exactly as with Response length = Brief
    shorter: {
        detail: 'brief',
        ask: 'Give the short version: one to three sentences, whatever length the question above asks for.',
        note: 'The candidate asked for the short version of your answer to this question (this overrides any length the question itself asks for): one to three sentences with just the key point, ready to say aloud. No headings, no lists, no code unless the question is only about code.',
        status: 'Making it shorter...',
    },
    backup: { note: '', status: 'Asking the backup model...', forceBackup: true },
};

// Runs one turn and streams the answer to the window. historyText is how the question is remembered in the conversation
// (screenshots are remembered by their text only). Returns { text } or { cancelled: true }; failures are thrown.
async function runTurn(userMessage, historyText, opts = {}) {
    const text = historyText.trim();
    // Fixed now: closing the session resets the backend, and a late error must still name the one that was asked
    const backendLabel = BACKEND_LABELS[llmBackend];
    const gen = pipelineGen;
    const sessionEnded = () => gen !== pipelineGen || !isLocalActive;
    // Every answer has its own id: the window puts its text in its own slot, so answers written at the same time
    // (a screenshot and a spoken question) never write over each other
    const turnId = ++turnCounter;
    live('sent', text, { backend: backendLabel, image: !!opts.image, turnId, uttIds: opts.uttIds || [] });
    if (opts.image) sendToRenderer('update-status', 'Analyzing image...');
    else if (opts.status) sendToRenderer('update-status', opts.status);

    const entry = { role: 'user', content: text };
    localConversationHistory.push(entry);
    trimHistory();
    const turn = {
        id: turnId,
        userMessage,
        historyText: text,
        image: !!opts.image,
        alongside: !!opts.alongside,
        spoken: !!opts.spoken,
        imagePrompts: opts.imagePrompts || null, // the screenshot instruction for each Response length
        uttIds: opts.uttIds || [], // the speech this question came from
        completed: false,
        entry,
        answerEntry: null,
        meta: null,
        controller: new AbortController(), // stops this answer only
        run: null,
    };
    lastTurn = turn;

    // Built right now, before any await, so a question asked while this one is still being answered cannot leak into it
    const system = [activeSystemPrompt(opts.detail) || 'You are a helpful assistant.', historyNote(), opts.spoken ? SPOKEN_NOTE : '', opts.note]
        .filter(Boolean)
        .join('\n\n');
    // A question still being answered (a screenshot being worked on) is left out: the model would take it as an open
    // request and answer that instead of this question
    const unanswered = new Set([...activeTurns].filter(other => !other.completed).map(other => other.entry));
    const messages = [
        { role: 'system', content: system },
        ...localConversationHistory.slice(0, -1).filter(message => !unanswered.has(message)),
        userMessage,
    ];

    const run = (async () => {
        try {
            let isFirst = true;
            const fullText = await requestLlm(
                messages,
                partial => {
                    if (sessionEnded() || turn.controller.signal.aborted) return;
                    sendToRenderer(isFirst ? 'new-response' : 'update-response', {
                        turnId,
                        text: partial,
                        question: text,
                        image: turn.image,
                        replaces: opts.replaces || null, // a corrected question: its answer goes in the old one's place
                    });
                    isFirst = false;
                },
                { forceBackup: !!opts.forceBackup, signal: turn.controller.signal, onMeta: meta => (turn.meta = meta) }
            );

            // The session was ended or restarted while this answer was being written: it belongs to no session now
            if (sessionEnded()) return { cancelled: true };

            if (turn.controller.signal.aborted) throw Object.assign(new Error('Cancelled'), { cancelled: true });
            if (fullText.trim()) {
                // right after its own question, even if another question was asked while this answer was written
                turn.answerEntry = { role: 'assistant', content: fullText.trim() };
                const at = localConversationHistory.lastIndexOf(entry);
                if (at === -1) localConversationHistory.push(turn.answerEntry);
                else localConversationHistory.splice(at + 1, 0, turn.answerEntry);
                turn.completed = true;
                saveConversationTurn(text, fullText);
                sendAnswerMeta(opts.mode, turn.meta || (llmBackend === 'opencode' ? opencodeClient?.lastMeta : null), turnId);
            }
            console.log('[LocalAI] Response completed');
            if (activeTurns.size <= 1) sendToRenderer('update-status', 'Listening...');
            live('done', '', { turnId });
            maybeCompactHistory();
            return { text: fullText };
        } catch (error) {
            // Ending the session stops the answer on purpose; that is not an error and nothing is shown
            if (sessionEnded() || error.kind === 'closed') {
                console.log('[LocalAI] Answer stopped because the session ended');
                return { cancelled: true };
            }
            const index = localConversationHistory.lastIndexOf(entry);
            if (error.cancelled || turn.controller.signal.aborted) {
                // Replaced by a newer answer: leave no trace of the question that was cut off
                if (index !== -1) localConversationHistory.splice(index, 1);
                return { cancelled: true };
            }
            console.error('[LocalAI] Response error:', error);
            live('error', backendLabel + ' error: ' + error.message, { turnId });
            sendToRenderer('update-status', backendLabel + ' error: ' + error.message);
            throw error;
        } finally {
            // the window stops treating this slot as "being written", however it ended
            if (!sessionEnded()) sendToRenderer('answer-end', { turnId });
        }
    })();
    turn.run = run;
    allTurns.set(turnId, turn);
    if (allTurns.size > 500) allTurns.delete(allTurns.keys().next().value);
    activeTurns.add(turn);
    run.then(
        () => activeTurns.delete(turn),
        () => activeTurns.delete(turn)
    );
    return run;
}

// Live transcription mishears technical words; the model can usually tell what was meant
const SPOKEN_NOTE =
    'The user\'s message is a live speech-recognition transcript of what the interviewer just said. It can contain mis-heard words, especially technical terms and names (for example "Cuba Nets" for Kubernetes, "Z set" for ZSET, "revalue" for rvalue, "Kdrant" for Qdrant). Read it by meaning, answer what the interviewer most likely asked, and never point out the transcription mistakes.';

async function sendToLlama(transcription, options = {}) {
    const result = await runTurn({ role: 'user', content: transcription.trim() }, transcription, {
        spoken: !!options.spoken,
        uttIds: options.uttIds,
    });
    return result;
}

// How an answer was produced, for the small line under it: model, speed, tokens
function sendAnswerMeta(mode, meta, turnId) {
    if (!meta) return;
    const usage = meta.usage || {};
    sendToRenderer('answer-meta', {
        turnId,
        model: meta.model,
        backup: meta.backup,
        mode: mode || null,
        ttfbMs: meta.ttfbMs,
        totalMs: meta.totalMs,
        tokensIn: usage.prompt_tokens ?? null,
        tokensOut: usage.completion_tokens ?? null,
        tokensReasoning: usage.completion_tokens_details?.reasoning_tokens ?? null,
        cost: usage.opencode?.list_cost ?? null,
    });
}

// Hotkeys / buttons: answer a question again (fresh, longer, shorter, or with the backup model): the one whose
// answer is on screen (turnId), else the newest. Its answer is stopped if still being written, and the new answer
// takes its place in the same slot.
async function reanswerLast(mode, turnId = null) {
    const config = REANSWER_MODES[mode];
    if (!config) return { success: false, error: 'Unknown action' };
    if (!hasActiveLlm() || llmBackend !== 'opencode') return { success: false, error: 'This works with an OpenCode session.' };
    const target = turnId ? allTurns.get(Number(turnId)) : lastTurn;
    if (!target) return { success: false, error: 'There is no question to answer again yet.' };
    if (config.forceBackup && !opencodeClient.settings.fallbackModel)
        return { success: false, error: 'No backup model is set. Pick one in the OpenCode settings.' };

    // Only the answer being replaced is stopped; a screenshot answer being written at the same time carries on
    const turn = target;
    if (activeTurns.has(turn)) {
        turn.controller.abort();
        await Promise.allSettled([turn.run]);
    }
    // the earlier answer and its question are replaced by the new ones (a question whose answer failed would
    // otherwise be in the conversation twice)
    const h = localConversationHistory;
    for (const item of [turn.answerEntry, turn.entry]) {
        const at = item ? h.lastIndexOf(item) : -1;
        if (at !== -1) h.splice(at, 1);
    }
    try {
        // a screenshot asked again in another length gets that length's screenshot instruction too
        let userMessage = turn.userMessage;
        const imagePrompt = config.detail && turn.imagePrompts?.[config.detail];
        if (turn.image && imagePrompt && Array.isArray(userMessage.content)) {
            userMessage = {
                ...userMessage,
                content: userMessage.content.map(part => (part.type === 'text' ? { type: 'text', text: imagePrompt } : part)),
            };
        } else if (config.ask && typeof userMessage.content === 'string') {
            // said right with the question, so a length in the question itself ("in two sentences") does not win
            userMessage = { ...userMessage, content: `${userMessage.content}\n\n(${config.ask})` };
        }
        const result = await runTurn(userMessage, turn.historyText, {
            detail: config.detail,
            imagePrompts: turn.imagePrompts,
            spoken: turn.spoken,
            image: turn.image,
            note: config.note,
            status: config.status,
            forceBackup: config.forceBackup,
            mode,
            alongside: true,
            uttIds: turn.uttIds,
            replaces: turn.id,
        });
        return { success: !result.cancelled, cancelled: !!result.cancelled };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ── Summary of the oldest part of a long conversation (OpenCode) ──
// Instead of just dropping old messages, the oldest part is condensed into a short note that stays in the system prompt.

const COMPACT_AT_CHARS = 120000; // about 30k tokens of conversation
const COMPACT_KEEP_CHARS = 50000; // the newest messages kept word for word
let historySummary = '';
let compacting = false;

function historyNote() {
    return historySummary ? `Summary of the earlier part of this conversation (older messages were condensed to save space):\n${historySummary}` : '';
}

async function maybeCompactHistory() {
    const client = opencodeClient;
    if (llmBackend !== 'opencode' || !client || compacting) return;
    const total = localConversationHistory.reduce((n, m) => n + messageChars(m), 0);
    if (total <= COMPACT_AT_CHARS) return;

    // Take the oldest messages, up to a question boundary, leaving the newest ones untouched
    let count = 0;
    let remaining = total;
    while (count < localConversationHistory.length - 2 && remaining > COMPACT_KEEP_CHARS) {
        remaining -= messageChars(localConversationHistory[count]);
        count++;
    }
    while (count < localConversationHistory.length - 1 && localConversationHistory[count].role !== 'user') count++;
    const chunk = localConversationHistory.slice(0, count);
    if (chunk.length < 4) return;

    compacting = true;
    try {
        const transcript = chunk.map(m => `${m.role === 'user' ? 'QUESTION' : 'ANSWER GIVEN'}: ${m.content}`).join('\n\n');
        const earlier = historySummary ? `Summary of an even earlier part:\n${historySummary}\n\n` : '';
        const summary = await client.request(
            [
                {
                    role: 'system',
                    content:
                        'You condense part of a live conversation (an interview, meeting or exam) into notes for the assistant that is helping in it. ' +
                        'Keep every concrete fact that could matter later: the questions asked, the answers already given, names, companies, numbers, ' +
                        "the user's stated background and claims, decisions and anything promised. Drop pleasantries and repetition. " +
                        'Write compact plain-text bullet points, at most 350 words, and nothing else.',
                },
                { role: 'user', content: `${earlier}Conversation to condense:\n\n${transcript}` },
            ],
            null,
            { quiet: true, effort: 'off' }
        );
        const note = summary.trim().slice(0, 6000);
        // Only apply it if the session is still the same and those messages are still at the front
        if (note && client === opencodeClient && chunk.every((m, i) => localConversationHistory[i] === m)) {
            localConversationHistory = localConversationHistory.slice(count);
            historySummary = note;
            console.log(`[LocalAI] Condensed ${chunk.length} old messages into a ${note.length}-character summary`);
        }
    } catch (error) {
        // Not critical: the size limit in trimHistory still keeps the conversation bounded
        console.warn('[LocalAI] Could not condense the history:', error.message);
    } finally {
        compacting = false;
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
    // The fast build is a bonus: if it cannot be fetched, the runner above is used as before
    let fastWhisperBinaryPath = null;
    try {
        sendDownloadProgress('Checking fast Whisper runner');
        fastWhisperBinaryPath = await ensureFastWhisperBinary(binaryProgress('Fast Whisper runner'), signal);
    } catch (error) {
        if (signal?.aborted) throw error;
        console.warn('[LocalAI] Fast Whisper runner unavailable, using the standard one:', error.message);
    }

    let whisperModelPath;
    sendToRenderer('whisper-downloading', true);
    try {
        sendDownloadProgress('Checking Whisper model');
        whisperModelPath = await ensureWhisperModel(whisperModel, binaryProgress('Whisper model'), signal);
    } finally {
        sendToRenderer('whisper-downloading', false);
    }

    if (!needsLlama) {
        return { whisperBinaryPath, fastWhisperBinaryPath, whisperModelPath };
    }

    sendDownloadProgress('Checking language model');
    const llamaFiles = await ensureLlamaModel(llamaModelReference, binaryProgress('Language model'), binaryProgress('Vision model'), signal);
    return {
        llamaBinaryPath,
        whisperBinaryPath,
        fastWhisperBinaryPath,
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

// Starts a Whisper server. The "fast" start uses more threads and a shorter audio window (Whisper normally pads every
// clip to 30 s, which makes each transcription take a couple of seconds however short the sentence). It is checked with a
// real transcription; if it does not start or fails that check, Whisper is started exactly as before.
async function launchWhisper(executablePath, modelPath) {
    let wantFast = true;
    try {
        wantFast = require('../storage').getPreferences().whisperFast !== false;
    } catch {
        // keep the default
    }

    let lastError;
    for (const fast of wantFast ? [true, false] : [false]) {
        const port = await getAvailablePort();
        const args = ['-m', modelPath, '--host', '127.0.0.1', '--port', String(port)];
        if (fast) args.push('-t', String(Math.max(4, Math.min(8, os.cpus().length))), '-ac', '768');
        const url = `http://127.0.0.1:${port}`;
        const proc = startNativeServer({ executablePath, arguments: args, name: 'Whisper' });
        try {
            await waitForServer(`${url}/`, proc, 120000);
            // one second of silence: proves transcription works with these settings, and shows how quick this model is here
            const probeStart = Date.now();
            await transcribeChunk(Buffer.alloc(SECOND_BYTES), url);
            return { process: proc, url, fast, probeMs: Date.now() - probeStart };
        } catch (error) {
            lastError = error;
            console.warn(`[LocalAI] Whisper ${fast ? 'fast start' : 'start'} failed: ${error.message}`);
            stopNativeServer(proc);
        }
    }
    throw lastError;
}

async function startWhisperServer(executablePath, modelPath, fastExecutablePath = null) {
    let started = null;
    let wantFast = true;
    try {
        wantFast = require('../storage').getPreferences().whisperFast !== false;
    } catch {
        // keep the default
    }
    if (fastExecutablePath && wantFast) {
        try {
            started = await launchWhisper(fastExecutablePath, modelPath);
            executablePath = fastExecutablePath;
        } catch (error) {
            console.warn('[LocalAI] Fast Whisper runner did not start, using the standard one:', error.message);
        }
    }
    if (!started) started = await launchWhisper(executablePath, modelPath);
    whisperProcess = started.process;
    whisperBaseUrl = started.url;
    whisperWindowLimited = started.fast;
    lastWhisperMs = started.probeMs;
    whisperSetup = {
        executablePath,
        modelPath,
        model: path
            .basename(modelPath)
            .replace(/^ggml-/, '')
            .replace(/\.bin$/, ''),
    };
    console.log(`[LocalAI] Whisper ${whisperSetup.model} ready (${started.fast ? 'fast' : 'standard'} mode, ${started.probeMs} ms per clip)`);
    // The check above takes as long as a real sentence would. A model that slow would answer every question late,
    // so a faster one that is already downloaded is used from the start.
    if (started.probeMs > SLOW_WHISPER_MS) await switchToFasterWhisper(started.probeMs, true);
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

async function initializeLocalSession(model, whisperModel, profile, customPrompt, options = {}) {
    const backend = ['claude', 'opencode'].includes(options.backend) ? options.backend : 'llama';
    const usesLlama = backend === 'llama';
    console.log('[LocalAI] Initializing native local session:', { model, whisperModel, profile, backend });
    sendToRenderer('session-initializing', true);

    try {
        closeLocalSession();
        llmBackend = backend;
        initializationController = new AbortController();
        llamaCacheSnapshot = getDirectoryEntries(path.join(getModelsDirectory(), 'llama'));
        promptInputs = { profile, customPrompt };
        whisperVocabulary = buildWhisperVocabulary(customPrompt);
        currentSystemPrompt = getSystemPrompt(profile, customPrompt, false, require('../storage').getPreferences().responseDetail);
        llamaModel = model;

        if (backend === 'opencode') {
            // Check the key first: on a first run the Whisper download below takes minutes, and a wrong key
            // should be reported right away, not after the wait.
            sendToRenderer('update-status', 'Connecting to OpenCode...');
            const client = await require('./opencodeai').createClient(options.opencode);
            if (initializationController?.signal.aborted) {
                client.close();
                throw Object.assign(new Error('Initialization cancelled'), { name: 'AbortError' });
            }
            // The backup model takes over: tell the user in the window
            client.onEvent = event => {
                if (event.type === 'fallback') {
                    sendToRenderer('update-status', `${event.from} is not responding - answering with ${event.to}`);
                    live('notice', `${event.from} is not responding, so ${event.to} answered. The main model is tried again shortly.`);
                }
            };
            opencodeClient = client;
            for (const note of client.notes) live('notice', note);
        }

        const nativeFiles = await prepareNativeFiles(model, whisperModel, initializationController.signal, usesLlama);
        validatePreparedNativeFiles(nativeFiles, usesLlama);

        sendToRenderer('update-status', 'Starting Whisper...');
        sendDownloadProgress('Starting Whisper');
        await startWhisperServer(nativeFiles.whisperBinaryPath, nativeFiles.whisperModelPath, nativeFiles.fastWhisperBinaryPath);

        if (usesLlama) {
            sendToRenderer('update-status', 'Loading local language model...');
            sendDownloadProgress('Loading language model');
            await startLlamaServer(nativeFiles.llamaBinaryPath, nativeFiles.llamaModelPath, nativeFiles.projectorPath);
        } else if (backend === 'claude') {
            sendToRenderer('update-status', 'Connecting to Claude...');
            sendDownloadProgress('Connecting to Claude');
            claudeSettings = options.claude;
            const chat = await require('./claudeai').createChat({
                model: options.claude.model,
                effort: options.claude.effort,
                systemPrompt: currentSystemPrompt,
            });
            // createChat cannot be interrupted, so honour a Cancel that arrived while it was running
            if (initializationController?.signal.aborted) {
                chat.close();
                throw Object.assign(new Error('Initialization cancelled'), { name: 'AbortError' });
            }
            claudeChat = chat;
        }

        resetPipeline();
        resampleRemainder = Buffer.alloc(0);
        localConversationHistory = [];

        initializeNewSession(profile, customPrompt);
        isLocalActive = true;
        initializationController = null;
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', BACKEND_LABELS[backend] + ' ready - Listening...');
        console.log('[LocalAI] Native session initialized successfully');
        return true;
    } catch (error) {
        const wasCancelled = error.name === 'AbortError' || initializationController?.signal.aborted;
        if (wasCancelled) {
            console.log('[LocalAI] Initialization cancelled');
        } else {
            console.error('[LocalAI] Initialization error:', error);
        }
        closeLocalSession();
        if (wasCancelled) {
            removeNewLlamaCacheEntries();
        }
        sendToRenderer('local-ai-download-progress', { active: false });
        sendToRenderer('session-initializing', false);
        sendToRenderer('update-status', wasCancelled ? 'Local AI download cancelled' : BACKEND_LABELS[backend] + ' error: ' + error.message);
        return false;
    }
}

function processLocalAudio(monoChunk24k) {
    if (!isLocalActive) return;

    const pcm16k = resample24kTo16k(monoChunk24k);
    // Everything in the pipeline counts in 0.1 s frames, so cut the audio into exactly that size whatever chunk size arrives
    frameRemainder = frameRemainder.length ? Buffer.concat([frameRemainder, pcm16k]) : pcm16k;
    let offset = 0;
    while (frameRemainder.length - offset >= FRAME_BYTES) {
        processFrame(frameRemainder.subarray(offset, offset + FRAME_BYTES));
        offset += FRAME_BYTES;
    }
    frameRemainder = Buffer.from(frameRemainder.subarray(offset));
}

function closeLocalSession() {
    isLocalActive = false;
    initializationController?.abort();
    initializationController = null;
    claudeChat?.close();
    claudeChat = null;
    opencodeClient?.close();
    opencodeClient = null;
    claudeImageChatPromise?.then(
        chat => chat.close(),
        () => {}
    );
    claudeImageChatPromise = null;
    claudeSettings = null;
    llmBackend = 'llama';
    stopNativeServer(llamaProcess);
    stopNativeServer(whisperProcess);
    llamaProcess = null;
    whisperProcess = null;
    llamaBaseUrl = null;
    whisperBaseUrl = null;
    llamaModel = null;
    resetPipeline();
    whisperSetup = null;
    whisperVocabulary = '';
    lastWhisperMs = 0;
    resampleRemainder = Buffer.alloc(0);
    localConversationHistory = [];
    historySummary = '';
    lastTurn = null;
    allTurns.clear();
    activeTurns.clear();
    whisperWindowLimited = false;
    currentSystemPrompt = null;
    promptInputs = null;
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
    if (llmBackend === 'claude') return !!claudeChat;
    if (llmBackend === 'opencode') return !!opencodeClient;
    return !!llamaProcess;
}

async function sendLocalText(text) {
    if (!hasActiveLlm()) {
        return { success: false, error: 'No active local session' };
    }

    try {
        await waitForTextAnswers();
        await sendToLlama(text);
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

async function sendLocalImage(base64Data, prompt, imagePrompts = null) {
    if (!hasActiveLlm()) {
        return { success: false, error: 'No active local session' };
    }

    const question = typeof prompt === 'string' && prompt.trim() ? prompt : 'What is on this screen? Help me with it.';
    const userMessage = {
        role: 'user',
        content: [
            { type: 'text', text: question },
            {
                type: 'image_url',
                image_url: {
                    url: `data:image/jpeg;base64,${base64Data}`,
                },
            },
        ],
    };

    try {
        const result = await runTurn(userMessage, question, { image: true, imagePrompts });
        return { success: true, text: result.text || '', model: llamaModel, cancelled: !!result.cancelled };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// ── Corrections by the user (the editable question boxes) ──

function cleanEdit(text) {
    return typeof text === 'string' ? text.replace(/\s+$/g, '').replace(/^\s+/g, '').slice(0, 8000) : '';
}

// A question that was already sent, corrected: its answer is stopped if still being written, the old question and
// answer leave the conversation, and the corrected question is answered in the same place.
async function editQuestion(turnId, text) {
    const question = cleanEdit(text);
    if (!question) return { success: false, error: 'The question is empty.' };
    if (!hasActiveLlm()) return { success: false, error: 'No active session' };
    const turn = allTurns.get(Number(turnId));
    if (!turn) return { success: false, error: 'That question is no longer available.' };
    if (activeTurns.has(turn)) {
        turn.controller.abort();
        await Promise.allSettled([turn.run]);
    }
    const h = localConversationHistory;
    for (const item of [turn.answerEntry, turn.entry]) {
        const at = item ? h.lastIndexOf(item) : -1;
        if (at !== -1) h.splice(at, 1);
    }
    let userMessage = { role: 'user', content: question };
    if (turn.image && Array.isArray(turn.userMessage.content)) {
        // a screenshot: same image, corrected instruction
        userMessage = {
            ...turn.userMessage,
            content: turn.userMessage.content.map(part => (part.type === 'text' ? { type: 'text', text: question } : part)),
        };
    }
    try {
        const result = await runTurn(userMessage, question, {
            spoken: turn.spoken,
            image: turn.image,
            imagePrompts: turn.imagePrompts,
            uttIds: turn.uttIds,
            replaces: turn.id,
            alongside: true,
            status: 'Answering the corrected question...',
        });
        return { success: !result.cancelled, cancelled: !!result.cancelled };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Speech corrected by the user before it was sent (or while it is still being heard): their text is sent instead,
// and the automatic transcript of that speech is dropped, so the question is not answered twice.
async function replaceUtterance(uttId, text) {
    const question = cleanEdit(text);
    if (!question) return { success: false, error: 'The question is empty.' };
    if (!hasActiveLlm()) return { success: false, error: 'No active session' };
    const id = Number(uttId);
    // already sent meanwhile: correct that question instead
    const sent = [...allTurns.values()].reverse().find(turn => turn.uttIds.includes(id));
    if (sent) return editQuestion(sent.id, question);
    // waiting to be sent: replace it there
    // waiting to be sent: the box showed all the waiting parts joined, so the corrected text replaces all of them
    if (pendingParts.some(part => part.uttId === id)) {
        pendingParts = [{ uttId: null, text: question }];
        return { success: true, queued: true };
    }
    suppressedUtts.add(id);
    if (utt && utt.id === id) {
        // still being heard: what was said so far is replaced by the user's text; speech from now on is a new question
        utt.suppressed = true;
        spec?.job.cancel();
        spec = null;
        if (seg) seg = newSegment([]);
        utt = { id: ++uttCounter, parts: [], bytes: 0 };
    }
    deliverQuestion(question, null);
    return { success: true };
}

// Read-only copy of the conversation for the diagram feature (diagram.js); it never changes anything here
function getConversationForDiagram() {
    return {
        summary: historySummary,
        messages: localConversationHistory
            .filter(m => typeof m.content === 'string' && m.content.trim())
            .map(m => ({ role: m.role, content: m.content })),
    };
}

module.exports = {
    getConversationForDiagram,
    editQuestion,
    replaceUtterance,
    initializeLocalSession,
    cancelLocalInitialization,
    processLocalAudio,
    closeLocalSession,
    isLocalSessionActive,
    sendLocalText,
    sendLocalImage,
    reanswerLast,
};
