// Answers come from OpenCode (https://opencode.ai), through the copy installed on this computer.
//
// The app does not call OpenCode's API itself. OpenCode's free models only work through OpenCode
// ("Free-tier chat models require OpenCode"), so the app runs the user's own OpenCode as a local
// server (`opencode serve`) and talks to that, the way OpenCode's own clients do.
//
// That server never sees the user's global OpenCode settings (plugins, MCP servers, "allow
// everything" permissions): it gets its own config directory and an empty working directory.
// Its one agent has every tool switched off and every permission denied. Screen content and
// speech reach the model, so the model must never be able to run commands, read files or browse.

const { spawn, execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_MODEL = 'opencode/deepseek-v4.1-flash-free';
const AGENT_NAME = 'cheating-daddy';
// OpenCode's own providers: free models, and Go models for subscribers. Paid Console models are left
// out of the menu so picking a model can never bill the user's credits.
const MODEL_PROVIDERS = ['opencode', 'opencode-go'];
// Fastest reasoning level first; a model without any of these uses its own default
const FAST_VARIANTS = ['low', 'minimal', 'none'];
const SERVER_START_TIMEOUT_MS = 30000;
const REQUEST_TIMEOUT_MS = 15000;
const IDLE_TIMEOUT_MS = 90000; // no event for the answer in this long means it is stuck
const SERVER_USERNAME = 'opencode';
const DENY_ALL = { read: 'deny', edit: 'deny', bash: 'deny', webfetch: 'deny', external_directory: 'deny' };
// Variables that would point OpenCode back at the user's own config
const INHERITED_CONFIG_VARIABLES = ['OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR', 'OPENCODE_CONFIG_CONTENT', 'OPENCODE_PERMISSION'];

class OpencodeError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'OpencodeError';
        this.code = code;
    }
}

function abortError() {
    return new DOMException('The operation was aborted.', 'AbortError');
}

function isExecutableFile(filePath) {
    try {
        fs.accessSync(filePath, fs.constants.X_OK);
        return fs.statSync(filePath).isFile();
    } catch {
        return false;
    }
}

// Apps opened from the Dock get a minimal PATH, so the usual install locations are checked as well
function findOpencodeBinary({ env = process.env, home = os.homedir(), platform = process.platform, isExecutable = isExecutableFile } = {}) {
    const paths = platform === 'win32' ? path.win32 : path.posix;
    const name = platform === 'win32' ? 'opencode.exe' : 'opencode';
    const candidates = [];
    if (env.OPENCODE_BIN) candidates.push(env.OPENCODE_BIN);
    for (const directory of (env.PATH || '').split(paths.delimiter)) {
        if (directory) candidates.push(paths.join(directory, name));
    }
    candidates.push(
        paths.join('/opt/homebrew/bin', name),
        paths.join('/usr/local/bin', name),
        paths.join(home, '.opencode', 'bin', name),
        paths.join(home, '.local', 'bin', name),
        paths.join(home, '.bun', 'bin', name),
        paths.join(home, '.npm-global', 'bin', name)
    );
    if (platform === 'win32') {
        for (const dir of [paths.join(home,'AppData/Local/hermes/node'),paths.join(home,'AppData/Roaming/npm'),...(env.PATH || '').split(';').filter(paths.isAbsolute)]) {
            candidates.push(paths.join(dir,'node_modules/@opencode/cli/node_modules/@opencode/cli-windows-x64/bin',name),
                paths.join(dir,'node_modules/opencode-ai/node_modules/opencode-windows-x64/bin',name));
        }
    }
    return candidates.find(candidate => isExecutable(candidate)) || null;
}

function buildServerConfig(smallModel = DEFAULT_MODEL) {
    return {
        $schema: 'https://opencode.ai/config.json',
        autoupdate: false,
        share: 'disabled',
        snapshot: false,
        // Anything OpenCode does on the side (such as naming a session) stays on the chosen model, never a paid one
        small_model: smallModel,
        tools: { '*': false },
        permission: { ...DENY_ALL },
        agent: {
            [AGENT_NAME]: {
                description: 'Answers questions and screenshots for Cheating Daddy. Has no tools.',
                mode: 'primary',
                prompt: 'Follow the instructions in the system message. You have no tools: answer only from what you are given.',
                tools: { '*': false },
                permission: { ...DENY_ALL },
            },
        },
    };
}

function buildServerEnv(baseEnv, configHome, password) {
    const env = { ...baseEnv };
    for (const name of INHERITED_CONFIG_VARIABLES) delete env[name];

    const pathEntries = (env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const directory of ['/opt/homebrew/bin', '/usr/local/bin']) {
        if (!pathEntries.includes(directory)) pathEntries.push(directory);
    }

    return {
        ...env,
        PATH: pathEntries.join(path.delimiter),
        XDG_CONFIG_HOME: configHome,
        OPENCODE_SERVER_USERNAME: SERVER_USERNAME,
        OPENCODE_SERVER_PASSWORD: password,
        OPENCODE_DISABLE_AUTOUPDATE: '1',
        OPENCODE_DISABLE_PROJECT_CONFIG: '1',
        // Otherwise OpenCode adds ~/.claude instructions to every prompt
        OPENCODE_DISABLE_CLAUDE_CODE: '1',
    };
}

function isFreeModel(model) {
    return (model?.cost?.input || 0) === 0 && (model?.cost?.output || 0) === 0;
}

// The models offered in the app: OpenCode's own models that accept screenshots
function selectImageModels(providersResponse) {
    const models = [];
    for (const provider of providersResponse?.providers || []) {
        if (!MODEL_PROVIDERS.includes(provider.id)) continue;

        for (const model of Object.values(provider.models || {})) {
            if (!model?.capabilities?.input?.image || model.status === 'deprecated') continue;

            const free = isFreeModel(model);
            if (provider.id === 'opencode' && !free) continue;

            const name = model.name || model.id;
            models.push({
                id: `${provider.id}/${model.id}`,
                name: provider.id === 'opencode-go' ? `${name} (Go)` : name,
                provider: provider.id,
                free,
                variants: Object.keys(model.variants || {}),
                status: model.status || 'active',
            });
        }
    }

    return models.sort((first, second) => Number(second.free) - Number(first.free) || first.name.localeCompare(second.name));
}

function pickVariant(variants = [], preferred = '') {
    if (preferred && variants.includes(preferred)) return preferred;
    return FAST_VARIANTS.find(variant => variants.includes(variant));
}

function splitModelId(modelId) {
    const separator = modelId.indexOf('/');
    if (separator <= 0 || separator === modelId.length - 1) {
        throw new OpencodeError('model', `"${modelId}" is not an OpenCode model ID (provider/model).`);
    }
    return { providerID: modelId.slice(0, separator), modelID: modelId.slice(separator + 1) };
}

function buildPromptBody({ text, image, system, model, variant }) {
    const parts = [{ type: 'text', text }];
    if (image) {
        parts.push({
            type: 'file',
            mime: image.mime || 'image/jpeg',
            filename: image.filename || 'screenshot.jpg',
            url: `data:${image.mime || 'image/jpeg'};base64,${image.base64}`,
        });
    }

    const body = {
        agent: AGENT_NAME,
        model: splitModelId(model),
        tools: { '*': false },
        parts,
    };
    if (system) body.system = system;
    if (variant) body.variant = variant;
    return body;
}

function describeError(error) {
    if (!error) return 'OpenCode reported an error without details.';

    const message = String(error.data?.message || error.message || '').trim();
    if (error.name === 'MessageOutputLengthError') {
        return 'The answer hit the model output limit. Pick a lower reasoning level or ask a shorter question.';
    }
    if (error.name === 'ProviderAuthError') {
        return `OpenCode could not sign in to ${error.data?.providerID || 'the model provider'}. ${message || 'Run "opencode auth login" in a terminal.'}`;
    }
    if (error.data?.statusCode === 401) {
        return `OpenCode rejected your API key. ${message || 'Run "opencode auth login" in a terminal.'}`;
    }
    return message || error.name || 'OpenCode reported an error without details.';
}

function describeRetry({ reason, message, action } = {}) {
    if (reason === 'free_tier_limit') {
        const detail = [action?.title, message].filter(Boolean).join(': ');
        // The free allowance belongs to the OpenCode account and comes back after a while
        return `Your OpenCode account has used up its free allowance for now${detail ? ` (${detail})` : ''}. It comes back after a while; until then, pick an OpenCode Go model (needs an OpenCode Go subscription), or use Claude or local AI.`;
    }
    return `OpenCode could not get an answer: ${message || 'the model is unavailable right now'}.`;
}

function parseEventData(data) {
    try {
        const event = JSON.parse(data);
        return event && typeof event.type === 'string' ? event : null;
    } catch {
        return null;
    }
}

// Reads a server-sent event stream: each event is one or more "data:" lines followed by a blank line
async function* parseSseStream(chunks) {
    const decoder = new TextDecoder();
    let buffer = '';
    let dataLines = [];

    for await (const chunk of chunks) {
        buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });

        let newline;
        while ((newline = buffer.indexOf('\n')) >= 0) {
            let line = buffer.slice(0, newline);
            buffer = buffer.slice(newline + 1);
            if (line.endsWith('\r')) line = line.slice(0, -1);

            if (line === '') {
                if (dataLines.length > 0) {
                    const event = parseEventData(dataLines.join('\n'));
                    dataLines = [];
                    if (event) yield event;
                }
            } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).replace(/^ /, ''));
            }
        }
    }

    if (buffer.startsWith('data:')) dataLines.push(buffer.slice(5).replace(/^ /, ''));
    if (dataLines.length > 0) {
        const event = parseEventData(dataLines.join('\n'));
        if (event) yield event;
    }
}

// Follows one answer in OpenCode's event stream. handle() returns what changed, or null for events
// that are about something else (other sessions, the user's own message, heartbeats).
function createAnswerTracker(sessionId) {
    const roles = new Map(); // messageID -> 'user' | 'assistant'
    const parts = new Map(); // partID -> { messageID, type, text, hidden }
    const order = []; // partIDs in the order they appeared
    const earlyDeltas = new Map(); // text for parts not announced yet
    let thinking = false;
    let inputTokens = 0;
    let done = false;

    const isAssistant = messageID => roles.get(messageID) === 'assistant';

    function partOutcome(part) {
        if (!part || !isAssistant(part.messageID)) return null;
        if (part.type === 'reasoning') {
            if (thinking) return null;
            thinking = true;
            return { type: 'thinking' };
        }
        return part.type === 'text' && !part.hidden ? { type: 'text' } : null;
    }

    function handle(event) {
        const properties = event?.properties || {};

        switch (event?.type) {
            case 'message.updated': {
                const info = properties.info;
                if (!info || info.sessionID !== sessionId) return null;
                const wasKnown = roles.has(info.id);
                roles.set(info.id, info.role);
                if (info.role !== 'assistant') return null;

                const tokens = info.tokens;
                if (tokens) inputTokens = (tokens.input || 0) + (tokens.cache?.read || 0);
                if (info.error && info.error.name !== 'MessageAbortedError') {
                    return { type: 'error', message: describeError(info.error) };
                }
                // Text that arrived before OpenCode said whose message it was
                if (!wasKnown && order.some(id => parts.get(id).messageID === info.id && parts.get(id).type === 'text' && parts.get(id).text)) {
                    return { type: 'text' };
                }
                return null;
            }

            case 'message.part.updated': {
                const part = properties.part;
                if (!part || part.sessionID !== sessionId) return null;
                const known = parts.get(part.id);
                const snapshot = typeof part.text === 'string' ? part.text : '';
                // Streamed text only grows, so a snapshot shorter than what the deltas built is stale
                let text = snapshot.length >= (known?.text.length || 0) ? snapshot : known.text;
                if (!known && !text && earlyDeltas.has(part.id)) text = earlyDeltas.get(part.id);
                earlyDeltas.delete(part.id);

                const entry = { messageID: part.messageID, type: part.type, text, hidden: Boolean(part.synthetic || part.ignored) };
                parts.set(part.id, entry);
                if (!known) order.push(part.id);
                return partOutcome(entry);
            }

            case 'message.part.delta': {
                if (properties.sessionID !== sessionId || properties.field !== 'text' || !properties.delta) return null;
                const entry = parts.get(properties.partID);
                if (!entry) {
                    earlyDeltas.set(properties.partID, (earlyDeltas.get(properties.partID) || '') + properties.delta);
                    return null;
                }
                entry.text += properties.delta;
                return partOutcome(entry);
            }

            case 'session.status': {
                if (properties.sessionID !== sessionId) return null;
                const status = properties.status || {};
                if (status.type === 'retry') {
                    return {
                        type: 'retry',
                        attempt: status.attempt || 1,
                        message: status.message || '',
                        reason: status.action?.reason || '',
                        action: status.action,
                    };
                }
                if (status.type === 'idle') {
                    done = true;
                    return { type: 'idle' };
                }
                return null;
            }

            case 'session.idle':
                if (properties.sessionID !== sessionId) return null;
                done = true;
                return { type: 'idle' };

            case 'session.error':
                if (properties.sessionID && properties.sessionID !== sessionId) return null;
                if (!properties.sessionID && !properties.error) return null;
                if (properties.error?.name === 'MessageAbortedError') return null;
                return { type: 'error', message: describeError(properties.error) };

            default:
                return null;
        }
    }

    function answer() {
        return order
            .map(id => parts.get(id))
            .filter(part => part.type === 'text' && !part.hidden && isAssistant(part.messageID) && part.text)
            .map(part => part.text)
            .join('\n\n');
    }

    return {
        handle,
        answer,
        get done() {
            return done;
        },
        get inputTokens() {
            return inputTokens;
        },
    };
}

function processCommandLine(pid) {
    return new Promise(resolve => {
        execFile('ps', ['-p', String(pid), '-o', 'command='], { timeout: 2000 }, (error, stdout) => resolve(error ? '' : stdout.trim()));
    });
}

// A server left behind by a crash would keep running, so the next start stops it
async function stopLeftoverServer(pidFile) {
    let pid;
    try {
        pid = Number.parseInt(fs.readFileSync(pidFile, 'utf8'), 10);
    } catch {
        return;
    }
    if (!Number.isInteger(pid) || pid <= 1 || process.platform === 'win32') return;

    const command = await processCommandLine(pid);
    if (/opencode/.test(command) && /\bserve\b/.test(command)) {
        try {
            process.kill(pid, 'SIGTERM');
            console.log('[OpenCode] Stopped a server left from an earlier run:', pid);
        } catch {
            // Already gone
        }
    }
    fs.rmSync(pidFile, { force: true });
}

class OpencodeServer {
    constructor({ dataDir, binaryPath = null }) {
        this.kind = 'command'; // our own `opencode serve`, as opposed to the OpenCode app's service (opencode-service.js)
        this.dataDir = dataDir;
        this.binaryPath = binaryPath;
        this.workspace = path.join(dataDir, 'workspace');
        this.configHome = path.join(dataDir, 'config');
        this.pidFile = path.join(dataDir, 'server.pid');
        this.child = null;
        this.baseUrl = null;
        this.authHeader = null;
        this.startPromise = null;
        this.holds = 0;
        this.stopTimer = null;
    }

    isRunning() {
        return Boolean(this.child && this.child.exitCode === null && this.child.signalCode === null && this.baseUrl);
    }

    async start({ smallModel = DEFAULT_MODEL } = {}) {
        if (this.isRunning()) return;
        if (!this.startPromise) {
            this.startPromise = this._start(smallModel).finally(() => {
                this.startPromise = null;
            });
        }
        return this.startPromise;
    }

    async _start(smallModel) {
        const binaryPath = this.binaryPath || findOpencodeBinary();
        if (!binaryPath) {
            throw new OpencodeError(
                'not_installed',
                'OpenCode is not installed. Install it from https://opencode.ai (for example "brew install sst/tap/opencode"), sign in with "opencode auth login", then try again.'
            );
        }

        fs.mkdirSync(path.join(this.configHome, 'opencode'), { recursive: true });
        fs.mkdirSync(this.workspace, { recursive: true });
        fs.writeFileSync(path.join(this.configHome, 'opencode', 'opencode.json'), JSON.stringify(buildServerConfig(smallModel), null, 2));
        await stopLeftoverServer(this.pidFile);

        const password = crypto.randomBytes(24).toString('hex');
        const child = spawn(binaryPath, ['serve', '--hostname', '127.0.0.1', '--port', '0', '--pure'], {
            cwd: this.workspace,
            env: buildServerEnv(process.env, this.configHome, password),
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true,
        });

        const baseUrl = await new Promise((resolve, reject) => {
            let output = '';
            const finish = (error, url) => {
                clearTimeout(timer);
                child.stdout.off('data', onData);
                child.stderr.off('data', onData);
                child.off('exit', onExit);
                child.off('error', onError);
                if (error) reject(error);
                else resolve(url);
            };
            const onData = data => {
                output = (output + data.toString()).slice(-4000);
                const match = output.match(/listening on (http:\/\/127\.0\.0\.1:\d+)/);
                if (match) finish(null, match[1]);
            };
            const onExit = (code, signal) => {
                const lastLines = output.trim().split('\n').slice(-3).join(' ');
                finish(new OpencodeError('start', `OpenCode stopped while starting (${signal || `exit code ${code}`}). ${lastLines}`.trim()));
            };
            const onError = error => finish(new OpencodeError('start', `Could not start OpenCode: ${error.message}`));
            const timer = setTimeout(() => {
                child.kill('SIGTERM');
                finish(new OpencodeError('start', 'OpenCode did not start within 30 seconds.'));
            }, SERVER_START_TIMEOUT_MS);

            child.stdout.on('data', onData);
            child.stderr.on('data', onData);
            child.once('exit', onExit);
            child.once('error', onError);
        });

        // Keep draining output so a full pipe never stalls the server
        child.stdout.on('data', () => {});
        child.stderr.on('data', data => {
            const text = data.toString().trim();
            if (/\bERROR\b/.test(text)) console.error('[OpenCode]', text.slice(0, 500));
        });
        child.on('exit', (code, signal) => {
            console.log('[OpenCode] Server stopped:', signal || code);
            if (this.child === child) {
                this.child = null;
                this.baseUrl = null;
            }
            fs.rmSync(this.pidFile, { force: true });
        });

        this.child = child;
        this.baseUrl = baseUrl;
        this.authHeader = `Basic ${Buffer.from(`${SERVER_USERNAME}:${password}`).toString('base64')}`;
        fs.writeFileSync(this.pidFile, String(child.pid));
        console.log('[OpenCode] Server ready at', baseUrl);
    }

    stop() {
        clearTimeout(this.stopTimer);
        this.stopTimer = null;
        const child = this.child;
        this.child = null;
        this.baseUrl = null;
        if (child && child.exitCode === null) child.kill('SIGTERM');
    }

    // A session holds the server; once nothing does, it stops after a short delay
    hold() {
        this.holds += 1;
        clearTimeout(this.stopTimer);
        this.stopTimer = null;
    }

    release(delayMs = 30000) {
        this.holds = Math.max(0, this.holds - 1);
        if (this.holds > 0) return;

        clearTimeout(this.stopTimer);
        this.stopTimer = setTimeout(() => {
            if (this.holds === 0) this.stop();
        }, delayMs);
        this.stopTimer.unref?.();
    }

    async request(method, route, body, { signal, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
        if (!this.isRunning()) throw new OpencodeError('not_running', 'OpenCode is not running.');

        const url = new URL(route, this.baseUrl);
        url.searchParams.set('directory', this.workspace);
        const timeout = AbortSignal.timeout(timeoutMs);
        const response = await fetch(url, {
            method,
            headers: { Authorization: this.authHeader, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });

        if (!response.ok) {
            const detail = (await response.text().catch(() => '')).slice(0, 300);
            throw new OpencodeError('http', `OpenCode returned HTTP ${response.status} for ${route}. ${detail}`.trim());
        }
        const text = await response.text();
        return text ? JSON.parse(text) : null;
    }

    async *events(signal) {
        const url = new URL('/event', this.baseUrl);
        url.searchParams.set('directory', this.workspace);
        const response = await fetch(url, { headers: { Authorization: this.authHeader, Accept: 'text/event-stream' }, signal });
        if (!response.ok || !response.body) {
            throw new OpencodeError('http', `OpenCode event stream failed with HTTP ${response.status}.`);
        }
        yield* parseSseStream(response.body);
    }

    async listModels() {
        return selectImageModels(await this.request('GET', '/config/providers'));
    }

    async createSession(title = 'Cheating Daddy') {
        const permission = [{ permission: '*', pattern: '*', action: 'deny' }];
        try {
            return (await this.request('POST', '/session', { title, permission })).id;
        } catch (error) {
            // Older OpenCode versions do not take per-session permissions; the agent config still denies everything
            if (!/HTTP 400/.test(error.message)) throw error;
            return (await this.request('POST', '/session', { title })).id;
        }
    }

    // Asks a model one tiny question, so an expired key or a used-up free limit shows up front.
    // info is an entry from listModels().
    async checkModel(info, { signal, timeoutMs = 45000 } = {}) {
        const sessionId = await this.createSession('Cheating Daddy check');
        const timeout = AbortSignal.timeout(timeoutMs);
        try {
            await this.prompt(
                sessionId,
                {
                    text: 'Reply with the single word OK.',
                    system: 'Reply with the single word OK.',
                    model: info.id,
                    variant: pickVariant(info.variants),
                },
                { signal: signal ? AbortSignal.any([signal, timeout]) : timeout }
            );
        } catch (error) {
            if (timeout.aborted && !signal?.aborted) {
                throw new Error(`${info.name} did not answer a test question within ${timeoutMs / 1000} seconds. Try again or pick another model.`);
            }
            throw error;
        } finally {
            this.deleteSession(sessionId).catch(() => {});
        }
    }

    async deleteSession(sessionId) {
        await this.request('DELETE', `/session/${encodeURIComponent(sessionId)}`);
    }

    async abortSession(sessionId) {
        await this.request('POST', `/session/${encodeURIComponent(sessionId)}/abort`);
    }

    // Sends one question (with an optional screenshot) and streams the answer. onText receives the whole answer so far.
    async prompt(sessionId, input, { onText, onThinking, onRetry, signal } = {}) {
        if (signal?.aborted) throw abortError();

        const controller = new AbortController();
        const onCallerAbort = () => controller.abort(abortError());
        signal?.addEventListener('abort', onCallerAbort, { once: true });

        const tracker = createAnswerTracker(sessionId);
        let failure = null;
        let idleTimer = null;
        const restartIdleTimer = () => {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                failure = new OpencodeError('timeout', 'OpenCode stopped responding. Try again.');
                controller.abort(failure);
            }, IDLE_TIMEOUT_MS);
        };

        try {
            restartIdleTimer();
            const stream = this.events(controller.signal);
            // Listen first, so no part of the answer is missed
            const first = await stream.next();
            if (first.done) throw new OpencodeError('http', 'OpenCode closed its event stream.');

            await this.request('POST', `/session/${encodeURIComponent(sessionId)}/prompt_async`, buildPromptBody(input), {
                signal: controller.signal,
            });
            restartIdleTimer();

            for await (const event of stream) {
                const outcome = tracker.handle(event);
                if (!outcome) continue;
                restartIdleTimer();

                if (outcome.type === 'text') {
                    onText?.(tracker.answer());
                } else if (outcome.type === 'thinking') {
                    onThinking?.();
                } else if (outcome.type === 'retry') {
                    onRetry?.(outcome);
                    // OpenCode would keep retrying with growing delays; nobody waits that long for an answer
                    if (outcome.reason === 'free_tier_limit' || outcome.attempt >= 2) {
                        failure = new OpencodeError(outcome.reason || 'retry', describeRetry(outcome));
                        break;
                    }
                } else if (outcome.type === 'error') {
                    failure = new OpencodeError('model', outcome.message);
                    break;
                } else if (outcome.type === 'idle') {
                    break;
                }
            }

            if (failure) throw failure;
            if (controller.signal.aborted) throw controller.signal.reason || abortError();

            const text = tracker.answer().trim();
            if (!text) throw new OpencodeError('empty', 'OpenCode returned an empty answer.');
            return { text, inputTokens: tracker.inputTokens };
        } catch (error) {
            if (failure) throw failure;
            if (signal?.aborted) throw abortError();
            throw error;
        } finally {
            clearTimeout(idleTimer);
            signal?.removeEventListener('abort', onCallerAbort);
            controller.abort();
            if (!tracker.done && this.isRunning()) {
                // Stop OpenCode working on an answer nobody will see
                this.abortSession(sessionId).catch(() => {});
            }
        }
    }
}

let sharedServer = null;

function getOpencodeServer(dataDir) {
    if (!sharedServer || sharedServer.dataDir !== dataDir) {
        sharedServer?.stop();
        sharedServer = new OpencodeServer({ dataDir });
    }
    return sharedServer;
}

function stopOpencodeServer() {
    sharedServer?.stop();
}

module.exports = {
    AGENT_NAME,
    DEFAULT_MODEL,
    OpencodeError,
    OpencodeServer,
    buildPromptBody,
    buildServerConfig,
    buildServerEnv,
    createAnswerTracker,
    describeError,
    describeRetry,
    findOpencodeBinary,
    getOpencodeServer,
    parseSseStream,
    pickVariant,
    selectImageModels,
    stopOpencodeServer,
};
