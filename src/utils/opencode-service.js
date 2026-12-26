// Answers through the user's own OpenCode 2 background service: the server the OpenCode app runs, signed in
// with the user's OpenCode account. Cheating Daddy talks to it over OpenCode's HTTP API the way OpenCode's own
// CLI does, reading the address and password from OpenCode's service.json, so a model that answers in the
// OpenCode app answers here too, on the same account and the same free allowance.
//
// Tools: every session gets an empty folder and a rule that every tool must ask first, and Cheating Daddy refuses
// every request, so screen content and speech can never make OpenCode act on the computer. (Denying tools outright
// would be simpler, but OpenCode refuses free-model requests from sessions with no tools at all; tested 2026-12-20.)
// Sessions are deleted when a Cheating Daddy session ends. While one is open it also shows in the OpenCode app,
// titled "Cheating Daddy".
//
// Without the OpenCode app, connectOpencode() falls back to our own `opencode serve` (OpenCode 1, opencode.js).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { OpencodeError, findOpencodeBinary, getOpencodeServer, parseSseStream, pickVariant } = require('./opencode');

const SERVICE_FILE = path.join(os.homedir(), '.local', 'state', 'opencode', 'service.json');
// Where the OpenCode app keeps its own command, one folder per version ("2.6.4-arm64-48eeb5f63da1")
const APP_CLI_DIR = path.join(os.homedir(), 'Library', 'Application Support', 'rune-opencode.stable', 'cli');
const ASK_FOR_EVERYTHING = [{ action: '*', resource: '*', effect: 'ask' }];
const INSTRUCTIONS_KEY = 'cheating-daddy';
const TOOL_REFUSAL = 'Tools are not available here. Answer directly from the question and any screenshot you were given.';
// Each refused tool call costs time and free allowance, so the model is told up front
const TOOL_NOTE = 'Do not use any tools: they are not available. Answer directly from the question and any screenshot.';
const PROVIDERS = ['opencode', 'opencode-go'];
const REQUEST_TIMEOUT_MS = 15000;
const ANSWER_IDLE_TIMEOUT_MS = 90000;
const SERVICE_START_TIMEOUT_MS = 20000;
const CHECK_TIMEOUT_MS = 45000;
const EVENT_TYPES = [
    'session.execution.started',
    'session.text.delta',
    'session.reasoning.delta',
    'session.retry.scheduled',
    'session.step.failed',
    'session.execution.failed',
    'session.execution.succeeded',
    'session.execution.interrupted',
    'session.idle',
    'permission.asked',
];

function abortError() {
    const error = new Error('The request was cancelled');
    error.name = 'AbortError';
    return error;
}

// The service's address and password. Only a local address is accepted, so a changed file can't send
// anything elsewhere.
function readServiceInfo(file = SERVICE_FILE) {
    try {
        const info = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (typeof info?.url !== 'string' || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(info.url)) return null;
        if (typeof info.password !== 'string' || !info.password) return null;
        return { url: info.url, password: info.password, version: typeof info.version === 'string' ? info.version : '' };
    } catch {
        return null;
    }
}

function versionKey(folder) {
    return (/^(\d+)\.(\d+)\.(\d+)/.exec(folder) || [0, 0, 0, 0]).slice(1).map(Number);
}

// The newest command that came with the OpenCode app, used to start its service when it isn't running
function findServiceCli(dir = APP_CLI_DIR) {
    try {
        const folders = fs
            .readdirSync(dir)
            .filter(folder => fs.existsSync(path.join(dir, folder, 'opencode-cli')))
            .sort((a, b) => {
                const [x, y] = [versionKey(a), versionKey(b)];
                return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
            });
        return folders.length ? path.join(dir, folders[folders.length - 1], 'opencode-cli') : null;
    } catch {
        return null;
    }
}

function hasOpencodeApp({ serviceFile = SERVICE_FILE, cliDir = APP_CLI_DIR } = {}) {
    return Boolean(readServiceInfo(serviceFile) || findServiceCli(cliDir));
}

// The models offered in the app: OpenCode's free models and OpenCode Go models that accept screenshots
function selectServiceModels(response) {
    const models = [];
    for (const model of response?.data || []) {
        if (!PROVIDERS.includes(model?.providerID) || model.enabled === false || model.status === 'deprecated') continue;
        if (!(model.capabilities?.input || []).includes('image')) continue;
        const costs = Array.isArray(model.cost) ? model.cost : [];
        const costsNothing = costs.length > 0 && costs.every(cost => !cost?.input && !cost?.output);
        const isGo = model.providerID === 'opencode-go';
        // OpenCode's own paid models need a separate API balance; they are left out, as with OpenCode 1
        if (!isGo && !costsNothing) continue;
        models.push({
            id: `${model.providerID}/${model.id}`,
            name: isGo ? `${model.name || model.id} (Go)` : model.name || model.id,
            free: !isGo,
            variants: (model.variants || []).map(variant => variant?.id).filter(Boolean),
        });
    }
    return models.sort((a, b) => Number(b.free) - Number(a.free) || a.name.localeCompare(b.name));
}

function isFreeLimit(error) {
    return /free[-_ ]?limit/i.test(error?.type || '') || /free usage limit/i.test(error?.message || '');
}

function formatWait(minutes) {
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return `${hours} h${rest ? ` ${rest} min` : ''}`;
}

// error: the service's structured error ({ type, message, status, retryAfterMs })
function describeServiceError(error, now = Date.now()) {
    if (!error) return 'OpenCode reported an error without details.';
    if (isFreeLimit(error)) {
        const waitMs = Number(error.retryAfterMs) || 0;
        const when = waitMs
            ? ` OpenCode says it resets in about ${formatWait(Math.max(1, Math.round(waitMs / 60000)))} (around ${new Date(
                  now + waitMs
              ).toLocaleTimeString([], {
                  hour: 'numeric',
                  minute: '2-digit',
              })}).`
            : '';
        return `Your OpenCode account has used up its free allowance for now.${when} Until then, pick an OpenCode Go model (needs an OpenCode Go subscription), or use Claude or local AI.`;
    }
    if (error.status === 401 || error.status === 403) {
        return `OpenCode could not use your account (${error.message || `HTTP ${error.status}`}). Check that you are signed in in the OpenCode app.`;
    }
    return error.message || error.type || 'OpenCode reported an error without details.';
}

function runCli(cli, args, timeoutMs) {
    return new Promise(resolve => {
        let child;
        try {
            child = spawn(cli, args, { stdio: 'ignore', windowsHide: true });
        } catch {
            resolve(false);
            return;
        }
        const timer = setTimeout(() => {
            child.kill('SIGTERM');
            resolve(false);
        }, timeoutMs);
        child.on('exit', code => {
            clearTimeout(timer);
            resolve(code === 0);
        });
        child.on('error', () => {
            clearTimeout(timer);
            resolve(false);
        });
    });
}

class OpencodeService {
    constructor({ workspace, serviceFile = SERVICE_FILE, cliDir = APP_CLI_DIR } = {}) {
        this.kind = 'service';
        this.workspace = workspace;
        this.serviceFile = serviceFile;
        this.cliDir = cliDir;
        this.info = null;
        this.sessions = new Map(); // sessionId → { model, variant, system }
    }

    isRunning() {
        return Boolean(this.info);
    }

    // The service belongs to the OpenCode app: Cheating Daddy never stops it
    hold() {}
    release() {}
    stop() {}

    authorization(info = this.info) {
        return 'Basic ' + Buffer.from(`opencode:${info.password}`).toString('base64');
    }

    async ping(info) {
        try {
            const response = await fetch(`${info.url}/api/model/default`, {
                headers: { Authorization: this.authorization(info) },
                signal: AbortSignal.timeout(3000),
            });
            return response.ok;
        } catch {
            return false;
        }
    }

    // Connects to the running service, starting it with the OpenCode app's own command when needed
    async start() {
        const current = readServiceInfo(this.serviceFile);
        if (current && (await this.ping(current))) {
            this.info = current;
            return;
        }
        this.info = null;
        const cli =
            findServiceCli(this.cliDir) || (process.platform === 'win32' && this.serviceFile === SERVICE_FILE && current && findOpencodeBinary());
        if (!cli) {
            throw new OpencodeError('not_running', "The OpenCode app's background service isn't running. Open the OpenCode app, then try again.");
        }
        await runCli(cli, ['service', 'start'], SERVICE_START_TIMEOUT_MS);
        for (let attempt = 0; attempt < 20; attempt++) {
            const info = readServiceInfo(this.serviceFile);
            if (info && (await this.ping(info))) {
                this.info = info;
                return;
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        throw new OpencodeError('not_running', "The OpenCode app's background service didn't start. Open the OpenCode app, then try again.");
    }

    async request(method, route, body, { signal, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
        if (!this.info) throw new OpencodeError('not_running', 'OpenCode is not connected.');
        const timeout = AbortSignal.timeout(timeoutMs);
        const response = await fetch(`${this.info.url}${route}`, {
            method,
            headers: { Authorization: this.authorization(), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        const text = await response.text();
        let json = null;
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            // not JSON
        }
        if (!response.ok) {
            if (response.status === 401) this.info = null; // the service restarted with a new password
            const detail = json?.message || json?.error?.message || text.slice(0, 200);
            throw new OpencodeError('http', `OpenCode returned HTTP ${response.status} for ${route.split('?')[0]}. ${detail || ''}`.trim());
        }
        return json;
    }

    async listModels() {
        return selectServiceModels(await this.request('GET', '/api/model'));
    }

    async createSession(title = 'Cheating Daddy') {
        fs.mkdirSync(this.workspace, { recursive: true });
        const created = await this.request('POST', '/api/session', {
            title,
            location: { directory: this.workspace },
            permissions: ASK_FOR_EVERYTHING,
        });
        const id = created?.data?.id;
        if (typeof id !== 'string' || !id) throw new OpencodeError('http', 'OpenCode did not create a session.');
        this.sessions.set(id, {});
        return id;
    }

    async deleteSession(sessionId) {
        this.sessions.delete(sessionId);
        await this.request('DELETE', `/api/session/${encodeURIComponent(sessionId)}`);
    }

    async abortSession(sessionId) {
        await this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/interrupt`, {});
    }

    // Applies the model, reasoning level and instructions a question asks for. Returns text to put in front of the
    // question when the service has no instruction entries (they are experimental in OpenCode 2).
    async configure(sessionId, { model, variant, system }) {
        const id = encodeURIComponent(sessionId);
        const state = this.sessions.get(sessionId) || {};
        if (model && (state.model !== model || state.variant !== variant)) {
            const slash = model.indexOf('/');
            const ref = { providerID: model.slice(0, slash), id: model.slice(slash + 1), ...(variant ? { variant } : {}) };
            await this.request('POST', `/api/session/${id}/model`, { model: ref });
            state.model = model;
            state.variant = variant;
        }
        let prefix = '';
        if (system && state.system !== system) {
            try {
                await this.request('PUT', `/api/experimental/session/${id}/instructions/entries/${INSTRUCTIONS_KEY}`, {
                    value: `${system}\n\n${TOOL_NOTE}`,
                });
            } catch (error) {
                if (error.name === 'AbortError') throw error;
                prefix = `${system}\n\n${TOOL_NOTE}\n\n---\n\n`;
            }
            state.system = system;
        }
        this.sessions.set(sessionId, state);
        return prefix;
    }

    // Sends one question (with an optional screenshot) and streams the answer. onText receives the whole answer so far.
    async prompt(sessionId, input, { onText, onThinking, onRetry, signal } = {}) {
        if (signal?.aborted) throw abortError();
        const prefix = await this.configure(sessionId, input);

        const controller = new AbortController();
        const onCallerAbort = () => controller.abort();
        signal?.addEventListener('abort', onCallerAbort, { once: true });

        const parts = new Map(); // "message:ordinal" → text, in the order they started
        const answer = () => [...parts.values()].join('\n\n').trim();
        let failure = null;
        let started = false;
        let lastError = null;
        let idleTimer = null;
        const resetIdle = () => {
            clearTimeout(idleTimer);
            idleTimer = setTimeout(() => {
                failure = new OpencodeError('timeout', 'OpenCode stopped responding. Try again.');
                controller.abort();
            }, ANSWER_IDLE_TIMEOUT_MS);
        };

        let events = null;
        try {
            // Listen first, so no part of the answer is missed
            const query = new URLSearchParams();
            for (const type of EVENT_TYPES) query.append('types', type);
            const response = await fetch(`${this.info.url}/api/event?${query}`, {
                headers: { Authorization: this.authorization(), Accept: 'text/event-stream' },
                signal: controller.signal,
            });
            if (!response.ok) throw new OpencodeError('http', `OpenCode event stream failed with HTTP ${response.status}.`);
            events = parseSseStream(response.body)[Symbol.asyncIterator]();

            const files = input.image
                ? [
                      {
                          uri: `data:${input.image.mime || 'image/jpeg'};base64,${input.image.base64}`,
                          name: input.image.filename || 'screenshot.jpg',
                          source: { type: 'inline' },
                      },
                  ]
                : undefined;
            resetIdle();
            await this.request(
                'POST',
                `/api/session/${encodeURIComponent(sessionId)}/prompt`,
                { text: `${prefix}${input.text || ''}`, ...(files ? { files } : {}) },
                { signal: controller.signal }
            );

            for (;;) {
                const { value: event, done } = await events.next();
                if (done) throw new OpencodeError('http', 'OpenCode closed its event stream.');
                const data = event.data || {};
                if (data.sessionID !== sessionId) continue;
                resetIdle();

                switch (event.type) {
                    case 'session.execution.started':
                        started = true;
                        break;
                    case 'session.text.delta': {
                        started = true;
                        const key = `${data.assistantMessageID}:${data.ordinal}`;
                        parts.set(key, (parts.get(key) || '') + (data.delta || ''));
                        onText?.(answer());
                        break;
                    }
                    case 'session.reasoning.delta':
                        started = true;
                        onThinking?.();
                        break;
                    case 'session.retry.scheduled':
                        // A used-up free allowance won't come back during this answer
                        if (isFreeLimit(data.error)) throw new OpencodeError('free_limit', describeServiceError(data.error));
                        onRetry?.({ message: data.error?.message });
                        break;
                    case 'permission.asked':
                        // Every tool asks first, and every request is refused: nothing runs on this computer
                        this.request('POST', `/api/session/${encodeURIComponent(sessionId)}/permission/${encodeURIComponent(data.id)}/reply`, {
                            decision: 'reject',
                            message: TOOL_REFUSAL,
                        }).catch(() => {});
                        break;
                    case 'session.step.failed':
                        lastError = data.error || lastError;
                        if (isFreeLimit(data.error)) throw new OpencodeError('free_limit', describeServiceError(data.error));
                        break;
                    case 'session.execution.failed': {
                        const error = data.error || lastError;
                        throw new OpencodeError(isFreeLimit(error) ? 'free_limit' : 'model', describeServiceError(error));
                    }
                    case 'session.execution.interrupted':
                        throw abortError();
                    case 'session.execution.succeeded':
                    case 'session.idle': {
                        if (!started && event.type === 'session.idle') break; // idle before this question started
                        const text = answer();
                        if (text) {
                            // This service omits token counts. Use a per-session estimate for the
                            // context rotation threshold only, never for billing or quota reporting.
                            const state = this.sessions.get(sessionId);
                            const prior = state?.estimatedTokens ?? Math.ceil((input.system?.length || 0) / 4);
                            const added = Math.ceil(((input.text?.length || 0) + text.length) / 4) + (input.image ? 1200 : 0);
                            const inputTokens = prior + added;
                            if (state) state.estimatedTokens = inputTokens;
                            return { text, inputTokens };
                        }
                        if (lastError) throw new OpencodeError(isFreeLimit(lastError) ? 'free_limit' : 'model', describeServiceError(lastError));
                        throw new OpencodeError('empty', 'OpenCode returned an empty answer.');
                    }
                }
            }
        } catch (error) {
            let reported = error;
            if (failure) reported = failure;
            else if (signal?.aborted) reported = abortError();
            if (reported.name === 'AbortError' || reported === failure || reported.code === 'free_limit') {
                this.abortSession(sessionId).catch(() => {});
            }
            throw reported;
        } finally {
            clearTimeout(idleTimer);
            signal?.removeEventListener('abort', onCallerAbort);
            controller.abort();
            events?.return?.().catch(() => {});
        }
    }

    // One tiny question in a throwaway session, so a used-up allowance shows up before a call
    async checkModel(info, { signal, timeoutMs = CHECK_TIMEOUT_MS } = {}) {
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
}

let service = null;
function getOpencodeService(workspace) {
    if (!service) service = new OpencodeService({ workspace });
    return service;
}

// How to reach OpenCode: the OpenCode app's service when it is installed, otherwise our own `opencode serve`.
// The result is started and held; call release() when done with it.
async function connectOpencode({ dataDir, smallModel } = {}) {
    if (hasOpencodeApp()) {
        const appService = getOpencodeService(path.join(dataDir, 'service-workspace'));
        try {
            await appService.start();
            return appService;
        } catch (error) {
            if (!findOpencodeBinary()) throw error;
            console.warn('[OpenCode] The OpenCode app service is not available, using the opencode command:', error.message);
        }
    }
    const server = getOpencodeServer(dataDir);
    server.hold();
    try {
        await server.start({ smallModel });
    } catch (error) {
        server.release();
        throw error;
    }
    return server;
}

module.exports = {
    OpencodeService,
    connectOpencode,
    describeServiceError,
    findServiceCli,
    hasOpencodeApp,
    readServiceInfo,
    selectServiceModels,
};
