// Answers from Claude through Claude Code, Anthropic's own client, driven by the Claude Agent SDK.
//
// Claude Code signs in with the user's own Claude subscription through Anthropic's own sign-in page and
// keeps the credentials itself; this app never sees, stores or passes them on. Anthropic's terms allow an
// end user to sign in to the unmodified Claude Code binary with their own subscription
// (https://code.claude.com/docs/en/legal-and-compliance). They do not allow offering that login to other
// people, so this mode is for the owner's own build: don't distribute an app with it turned on.
//
// Claude gets no tools, settings files, hooks, MCP servers or skills, and prompts are delivered verbatim:
// screen content and speech reach it, so it must never be able to act on the computer.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { getConfigDir } = require('../storage');
const { version } = require('../../package.json');

const DEFAULT_MODEL = 'claude-sonnet-5-5';
const DEFAULT_EFFORT = 'medium';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Offered until Claude Code reports which models this account has
const FALLBACK_MODELS = [
    { value: 'claude-sonnet-5-5', aliases: ['sonnet'], label: 'Claude Sonnet 5.5', description: '', efforts: EFFORTS },
    { value: 'claude-opus-5-5', aliases: ['opus'], label: 'Claude Opus 5.5', description: '', efforts: EFFORTS },
    { value: 'claude-haiku-5-5', aliases: ['haiku'], label: 'Claude Haiku 5.5', description: '', efforts: EFFORTS },
];
const AUTH_TIMEOUT_MS = 15000;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const START_TIMEOUT_MS = 45000;
// A turn is abandoned if Claude sends nothing at all for this long (thinking and streaming both count)
const TURN_IDLE_TIMEOUT_MS = 90000;
const NOT_SIGNED_IN = 'Not signed in to Claude. Click "Sign in with Claude" on the home screen.';

// Variables that belong to whatever started this app. A terminal inside the Claude desktop app, for
// example, carries its own token, API address and session; none of that may reach this Claude Code.
const INHERITED_PREFIXES = ['ANTHROPIC_', 'CLAUDE', 'OTEL_', 'AWS_BEARER_TOKEN_BEDROCK'];

// Claude Code features that overlap with this app or would slow it down
const ISOLATION_ENV = {
    CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
    CLAUDE_CODE_ENABLE_AWAY_SUMMARY: '0',
    CLAUDE_CODE_DISABLE_ADVISOR_TOOL: '1',
    DISABLE_AUTO_COMPACT: '1',
    ENABLE_TOOL_SEARCH: 'false',
    DISABLE_TELEMETRY: '1',
};

let sdkPromise = null;
function loadSdk() {
    // The SDK is ESM-only, so this CommonJS file loads it with a dynamic import
    if (!sdkPromise) sdkPromise = import('@anthropic-ai/claude-agent-sdk');
    return sdkPromise;
}

function buildClaudeEnv(baseEnv = process.env) {
    const env = {};
    for (const [name, value] of Object.entries(baseEnv)) {
        if (!INHERITED_PREFIXES.some(prefix => name.startsWith(prefix))) env[name] = value;
    }
    return { ...env, ...ISOLATION_ENV, CLAUDE_AGENT_SDK_CLIENT_APP: `cheating-daddy/${version}` };
}

function unpackedPath(filePath) {
    // Programs cannot be started from inside app.asar
    return filePath.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
}

// The Claude Code binary that ships with the SDK, as published by Anthropic
function resolveClaudeExecutable() {
    if (process.env.CHEATING_DADDY_CLAUDE_PATH) return process.env.CHEATING_DADDY_CLAUDE_PATH;
    const fileName = process.platform === 'win32' ? 'claude.exe' : 'claude';
    const packages = [`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`];
    if (process.platform === 'linux') packages.push(`@anthropic-ai/claude-agent-sdk-linux-${process.arch}-musl`);
    for (const pkg of packages) {
        try {
            const executable = unpackedPath(path.join(path.dirname(require.resolve(`${pkg}/package.json`)), fileName));
            if (fs.existsSync(executable)) return executable;
        } catch {
            // Not installed for this platform
        }
    }
    return null;
}

function workspaceDir() {
    const dir = path.join(getConfigDir(), 'claude-workspace');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
}

function runClaude(args, timeoutMs) {
    return new Promise((resolve, reject) => {
        const executable = resolveClaudeExecutable();
        if (!executable) {
            reject(new Error('The Claude Code program that comes with the app is missing. Reinstall the app.'));
            return;
        }
        const child = spawn(executable, args, { cwd: workspaceDir(), env: buildClaudeEnv(), windowsHide: true });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
            child.kill();
            reject(new Error('Claude Code did not answer in time.'));
        }, timeoutMs);
        child.stdout.on('data', data => (stdout += data));
        child.stderr.on('data', data => (stderr += data));
        child.on('error', error => {
            clearTimeout(timer);
            reject(error);
        });
        child.on('close', code => {
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
        });
    });
}

async function getAuthStatus() {
    try {
        const { stdout } = await runClaude(['auth', 'status'], AUTH_TIMEOUT_MS);
        const info = JSON.parse(stdout);
        return {
            available: true,
            loggedIn: info.loggedIn === true,
            authMethod: info.authMethod || 'none',
            email: info.email || null,
            subscriptionType: info.subscriptionType || null,
        };
    } catch (error) {
        return { available: !/missing/i.test(error.message), loggedIn: false, error: error.message };
    }
}

// Starts Anthropic's own sign-in: Claude Code opens the browser and stores the result itself.
// onUrl receives the sign-in address, so the app can offer it if no browser window opened.
let loginInProgress = null;
function login(onUrl) {
    if (loginInProgress) return loginInProgress;

    loginInProgress = new Promise(resolve => {
        const executable = resolveClaudeExecutable();
        if (!executable) {
            resolve({ success: false, error: 'The Claude Code program that comes with the app is missing. Reinstall the app.' });
            return;
        }
        const child = spawn(executable, ['auth', 'login', '--claudeai'], { cwd: workspaceDir(), env: buildClaudeEnv(), windowsHide: true });
        let output = '';
        let urlSent = false;
        const timer = setTimeout(() => child.kill(), LOGIN_TIMEOUT_MS);
        const onData = data => {
            output = (output + data.toString()).slice(-8000);
            const match = !urlSent && output.match(/https:\/\/\S+/);
            if (match) {
                urlSent = true;
                onUrl?.(match[0].replace(/[)\].,]+$/, ''));
            }
        };
        child.stdout.on('data', onData);
        child.stderr.on('data', onData);
        child.on('error', error => {
            clearTimeout(timer);
            resolve({ success: false, error: error.message });
        });
        child.on('close', async code => {
            clearTimeout(timer);
            const status = await getAuthStatus();
            resolve(
                status.loggedIn
                    ? { success: true, status }
                    : { success: false, error: code === 0 ? 'Sign-in was not completed.' : 'Sign-in failed or was cancelled.' }
            );
        });
    }).finally(() => {
        modelsCache = null;
        loginInProgress = null;
    });
    return loginInProgress;
}

async function logout() {
    try {
        const result = await runClaude(['auth', 'logout'], AUTH_TIMEOUT_MS);
        if (result.code !== 0) throw Error('Claude Code could not sign out.');
        modelsCache = null;
        return { success: true };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Lets one long-lived Claude Code process take questions as they come
class InputQueue {
    constructor() {
        this.items = [];
        this.waiting = null;
        this.closed = false;
    }

    push(item) {
        if (this.closed) return;
        if (this.waiting) {
            const resolve = this.waiting;
            this.waiting = null;
            resolve({ value: item, done: false });
        } else {
            this.items.push(item);
        }
    }

    close() {
        this.closed = true;
        if (this.waiting) this.waiting({ value: undefined, done: true });
        this.waiting = null;
    }

    [Symbol.asyncIterator]() {
        return {
            next: () => {
                if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
                if (this.closed) return Promise.resolve({ value: undefined, done: true });
                return new Promise(resolve => (this.waiting = resolve));
            },
        };
    }
}

function cleanEffort(effort) {
    return EFFORTS.includes(effort) ? effort : DEFAULT_EFFORT;
}

// Model aliases ("sonnet") or ids ("claude-sonnet-5-5"); anything else falls back to the default
function cleanModel(model) {
    return typeof model === 'string' && /^[A-Za-z0-9][\w.:@[\]/-]{0,99}$/.test(model) ? model : DEFAULT_MODEL;
}

// Plain chat: nothing from the user's Claude Code setup is loaded, nothing runs, nothing is saved
function buildQueryOptions({ executable, cwd, model, effort, systemPrompt, stderr }) {
    return {
        pathToClaudeCodeExecutable: executable,
        cwd,
        env: buildClaudeEnv(),
        model: cleanModel(model),
        effort: cleanEffort(effort),
        thinking: { type: 'adaptive' },
        systemPrompt: systemPrompt || 'You are a helpful assistant.',
        tools: [],
        skills: [],
        settingSources: [],
        settings: { disableAllHooks: true },
        strictMcpConfig: true,
        mcpServers: {},
        permissionMode: 'dontAsk',
        persistSession: false,
        includePartialMessages: true,
        // Speech and screen text are not the user typing: no @file expansion or slash commands
        verbatimPrompts: true,
        stderr,
    };
}

function friendlyError(message) {
    if (/not logged in|\/login|authentication_error|invalid api key|unauthorized|api error:?\s*401/i.test(message)) return NOT_SIGNED_IN;
    if (/rate[ _-]?limit|usage limit|overloaded_error|api error:?\s*429/i.test(message)) {
        return 'Claude usage limit reached. Try again later or pick another model.';
    }
    return message;
}

function abortError(message = 'The Claude session ended.') {
    return new DOMException(message, 'AbortError');
}

class ClaudeChat {
    constructor({ model, effort, systemPrompt }) {
        this.model = cleanModel(model);
        this.effort = cleanEffort(effort);
        this.systemPrompt = systemPrompt;
        this.query = null;
        this.input = null;
        this.turn = null;
        this.chain = Promise.resolve();
        this.history = []; // text record, so a restarted process can be told the conversation so far
        this.closed = false;
    }

    async start() {
        const { query } = await loadSdk();
        const executable = resolveClaudeExecutable();
        if (!executable) throw new Error('The Claude Code program that comes with the app is missing. Reinstall the app.');

        this.input = new InputQueue();
        const stderrLines = [];
        const options = buildQueryOptions({
            executable,
            cwd: workspaceDir(),
            model: this.model,
            effort: this.effort,
            systemPrompt: this.systemPrompt,
            stderr: line => {
                stderrLines.push(line);
                if (stderrLines.length > 20) stderrLines.shift();
            },
        });
        const activeQuery = query({ prompt: this.input, options });
        this.query = activeQuery;
        this.pump(activeQuery, stderrLines);

        // Sign-in and startup problems show now, not on the first question
        let startTimer;
        let init;
        try {
            init = await Promise.race([
                activeQuery.initializationResult(),
                new Promise((_, reject) => {
                    startTimer = setTimeout(() => reject(new Error('Claude Code did not start in time.')), START_TIMEOUT_MS);
                }),
            ]);
        } catch (error) {
            this.discardProcess();
            throw new Error(friendlyError(error.message));
        } finally {
            clearTimeout(startTimer);
        }

        const account = init?.account;
        if (account && account.tokenSource === 'none' && !account.apiKeySource) {
            this.close();
            throw new Error(NOT_SIGNED_IN);
        }
        this.observe = require('./limits').tracker('claude', this.model, this.effort, () => readWindows(activeQuery));
        this.observe();
    }

    async pump(activeQuery, stderrLines) {
        let failure = null;
        try {
            for await (const message of activeQuery) {
                this.handleMessage(message);
            }
        } catch (error) {
            failure = error;
        }
        if (this.query === activeQuery) {
            this.query = null;
            this.input?.close();
            this.input = null;
        }
        if (this.turn) {
            const detail = failure?.message || stderrLines.join('\n').trim() || 'Claude Code stopped unexpectedly.';
            this.turn.reject(this.closed ? abortError() : new Error(friendlyError(detail)));
            this.turn = null;
        }
    }

    handleMessage(message) {
        const turn = this.turn;
        if (!turn) return;
        turn.touch();

        if (message.type === 'stream_event' && message.parent_tool_use_id == null) {
            const event = message.event;
            if (event?.type === 'content_block_start' && event.content_block?.type === 'thinking') {
                turn.onThinking?.();
            } else if (event?.type === 'content_block_delta' && event.delta?.type === 'text_delta' && event.delta.text) {
                turn.text += event.delta.text;
                turn.onText?.(turn.text);
            }
        } else if (message.type === 'system' && message.subtype === 'api_retry') {
            const resetsAt = message.usage_limit?.resets_at;
            turn.onStatus?.(
                resetsAt
                    ? `Claude usage limit reached; it resets at ${new Date(resetsAt * 1000).toLocaleTimeString()}.`
                    : `Claude is retrying (attempt ${message.attempt} of ${message.max_retries})...`
            );
        } else if (message.type === 'system' && message.subtype === 'model_refusal_fallback') {
            // Another model answers from the start, so what was shown so far is replaced
            turn.text = '';
            turn.onStatus?.(`${message.fallback_model} is answering instead of ${message.original_model}.`);
        } else if (message.type === 'system' && message.subtype === 'model_refusal_no_fallback') {
            this.turn = null;
            turn.reject(new Error('Claude declined to answer this.'));
        } else if (message.type === 'result') {
            const u = message.usage;
            if (Number.isFinite(u?.input_tokens) && Number.isFinite(u?.output_tokens))
                this.lastTokens = u.input_tokens + u.output_tokens + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
            this.turn = null;
            if (message.is_error) {
                const detail = Array.isArray(message.errors) && message.errors.length ? message.errors.join('\n') : message.result || message.subtype;
                turn.reject(new Error(friendlyError(String(detail))));
            } else {
                if (!turn.text && typeof message.result === 'string') {
                    turn.text = message.result;
                    turn.onText?.(turn.text);
                }
                turn.resolve(turn.text);
            }
        }
    }

    // content: Anthropic content blocks ({ type: 'text' } / { type: 'image' }); summary: the text kept for replay
    ask(content, summary, handlers = {}) {
        const run = async () => {
            if (this.closed) throw abortError();
            let blocks = content;
            if (!this.query) {
                await this.start();
                if (this.closed) throw abortError();
                if (this.history.length) {
                    const replay = this.history.map(entry => `${entry.role === 'user' ? 'User' : 'Assistant'}: ${entry.text}`).join('\n\n');
                    blocks = [{ type: 'text', text: `Earlier in this conversation:\n\n${replay}\n\nContinue from here.` }, ...content];
                }
            }

            const text = await new Promise((resolve, reject) => {
                let timer;
                const touch = () => {
                    clearTimeout(timer);
                    timer = setTimeout(() => {
                        // Drop the stuck process so the next question starts a fresh one
                        this.turn = null;
                        this.discardProcess();
                        reject(new Error('Claude stopped responding. Try again.'));
                    }, TURN_IDLE_TIMEOUT_MS);
                };
                this.turn = {
                    ...handlers,
                    text: '',
                    touch,
                    resolve: value => {
                        clearTimeout(timer);
                        resolve(value);
                    },
                    reject: error => {
                        clearTimeout(timer);
                        reject(error);
                    },
                };
                touch();
                this.input.push({ type: 'user', message: { role: 'user', content: blocks }, parent_tool_use_id: null });
            });

            this.history.push({ role: 'user', text: summary }, { role: 'assistant', text });
            if (this.history.length > 40) this.history = this.history.slice(-40);
            return text;
        };

        const result = this.chain.then(run, run);
        this.chain = result.catch(() => {});
        return result;
    }

    // Stops the process but keeps the chat usable: the next question starts a new one and replays the history
    discardProcess() {
        const activeQuery = this.query;
        this.query = null;
        this.input?.close();
        this.input = null;
        try {
            activeQuery?.close();
        } catch {
            // Already stopped
        }
    }

    close() {
        this.closed = true;
        this.discardProcess();
        if (this.turn) {
            this.turn.reject(abortError());
            this.turn = null;
        }
    }
}

async function createChat({ model, effort, systemPrompt }) {
    const status = await getAuthStatus();
    if (!status.available) throw new Error(status.error || 'Claude Code is not available.');
    if (!status.loggedIn) throw new Error(NOT_SIGNED_IN);

    const chat = new ClaudeChat({ model, effort, systemPrompt });
    await chat.start();
    return chat;
}

// "claude-sonnet-5-5" → "Claude Sonnet 5.5", "claude-haiku-4-5-20251001" → "Claude Haiku 4.5"
function modelNameFromId(id) {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(typeof id === 'string' ? id : '');
    if (!match) return null;
    const [, family, major, minor, longContext] = match;
    const name = `${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()}`;
    return `Claude ${name} ${minor ? `${major}.${minor}` : major}${longContext ? ' (1M context)' : ''}`;
}

// Claude Code's descriptions read "Opus 5.5 · For complex work · $4/$20 per Mtok", or for its default
// "Use the default model (currently Opus 5.5) · ..."
function modelNameFromDescription(description) {
    const text = typeof description === 'string' ? description.trim() : '';
    const match = /^([A-Z][a-z]+) (\d+(?:\.\d+)?)(?: ·|$)/.exec(text) || /\(currently ([A-Z][a-z]+) (\d+(?:\.\d+)?)\)/.exec(text);
    return match ? `Claude ${match[1]} ${match[2]}` : null;
}

// Only the tagline: the name is shown already, and API prices don't apply to a subscription
function modelTagline(description) {
    if (typeof description !== 'string') return '';
    return description
        .split('·')
        .map(part => part.trim())
        .filter(part => part && !/\$|per Mtok/i.test(part) && !/^[A-Z][a-z]+ \d+(?:\.\d+)?$/.test(part))
        .join(' · ');
}

function modelEfforts(model) {
    if (model.supportsEffort === false) return [];
    const reported = Array.isArray(model.supportedEffortLevels) ? EFFORTS.filter(level => model.supportedEffortLevels.includes(level)) : [];
    return reported.length ? reported : EFFORTS;
}

// Claude Code lists its models under aliases ("default", "opus", "sonnet") with bare names ("Opus").
// Each model is offered once, under its full name, and saved by its model id so the choice doesn't
// change when Claude Code points an alias at a newer model. Aliases are kept to match older saved choices.
function toModelChoices(models) {
    const rows = (Array.isArray(models) ? models : []).filter(model => model && typeof model.value === 'string' && model.value);
    const choices = [];
    const add = (model, atFront = false) => {
        const value = typeof model.resolvedModel === 'string' && model.resolvedModel ? model.resolvedModel : model.value;
        const existing = choices.find(choice => choice.value === value);
        if (existing) {
            if (!existing.aliases.includes(model.value)) existing.aliases.push(model.value);
            return;
        }
        const choice = {
            value,
            aliases: model.value === value ? [] : [model.value],
            label: modelNameFromId(value) || modelNameFromDescription(model.description) || model.displayName || value,
            description: modelTagline(model.description),
            efforts: modelEfforts(model),
        };
        if (atFront) choices.unshift(choice);
        else choices.push(choice);
    };
    // "Default" repeats one of the other models, so it only gets its own row when it points elsewhere
    rows.filter(model => model.value !== 'default').forEach(model => add(model));
    rows.filter(model => model.value === 'default').forEach(model => add(model, true));
    return choices;
}

function withDefaultModel(models) {
    // The app's default stays selectable even if Claude Code doesn't list it
    const hasDefault = models.some(model => model.value === DEFAULT_MODEL || (model.aliases || []).includes(DEFAULT_MODEL));
    return hasDefault ? models : [FALLBACK_MODELS[0], ...models];
}

// Asks Claude Code which models this account can use; no question is sent, so no usage is counted
let modelsCache = null;
let modelsPromise = null;
function listModels(force = false) {
    if (modelsCache && !force) return Promise.resolve(modelsCache);
    if (!modelsPromise) {
        modelsPromise = probeModels().finally(() => {
            modelsPromise = null;
        });
    }
    return modelsPromise;
}

async function readWindows(query) {
    const usage = await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
    return require('./limits').claudeWindows(usage);
}
async function inspectLimits() {
    const auth = await getAuthStatus();
    if (!auth.loggedIn) return { error: 'Sign in to Claude on Home to check your limits.', models: [] };
    const result = await probeModels(true);
    return Array.isArray(result) ? { models: result, windows: [] } : result;
}
async function probeModels(withLimits = false) {
    const executable = resolveClaudeExecutable();
    if (!executable) return FALLBACK_MODELS;

    const { query } = await loadSdk();
    const input = new InputQueue();
    const probe = query({ prompt: input, options: buildQueryOptions({ executable, cwd: workspaceDir() }) });
    let timer;
    try {
        const init = await Promise.race([
            probe.initializationResult(),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Claude Code did not start in time.')), 30000);
            }),
        ]);
        const models = toModelChoices(init.models);
        if (models.length) modelsCache = withDefaultModel(models);
        if (withLimits) {
            clearTimeout(timer);
            const windows = await Promise.race([
                readWindows(probe).catch(() => []),
                new Promise(resolve => {
                    timer = setTimeout(() => resolve([]), 12000);
                }),
            ]);
            return { models, windows };
        }
        return modelsCache || FALLBACK_MODELS;
    } catch (error) {
        console.error('[Claude] Could not list models:', error.message);
        return FALLBACK_MODELS;
    } finally {
        clearTimeout(timer);
        input.close();
        try {
            probe.close();
        } catch {
            // Already stopped
        }
    }
}

module.exports = {
    DEFAULT_EFFORT,
    DEFAULT_MODEL,
    EFFORTS,
    FALLBACK_MODELS,
    buildClaudeEnv,
    buildQueryOptions,
    cleanEffort,
    cleanModel,
    createChat,
    inspectLimits,
    getAuthStatus,
    listModels,
    login,
    logout,
    modelNameFromId,
    resolveClaudeExecutable,
    toModelChoices,
    withDefaultModel,
};
