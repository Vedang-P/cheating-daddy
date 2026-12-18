// OpenCode provider: calls models through the OpenCode Console inference gateway with a personal API key.
// Docs: https://opencode.ai/docs/console/api/inference/
// Every text model is served through the OpenAI Chat Completions endpoint (the gateway translates when a model
// speaks another API), so one request format covers all of them.
const crypto = require('crypto');
const { app, ipcMain } = require('electron');
const freeCli = require('./opencode-cli');

const BASE_URL = 'https://opencode.ai/inference';
// Pay-as-you-go and the Go subscription are served from different base URLs
const PLANS = { go: `${BASE_URL}/go`, paygo: BASE_URL };
const DEFAULT_PLAN = 'go';
const isPlan = plan => typeof plan === 'string' && (plan === 'free' || Object.hasOwn(PLANS, plan));

function planBase(plan) {
    return PLANS[plan] || PLANS[DEFAULT_PLAN];
}

const DEFAULT_MODEL = 'deepseek-v4.1-flash';
// The backup model used when the main one is down. '' (none) disables the backup.
const DEFAULT_FALLBACK_MODEL = 'glm-5.3-flash';
// 'default' sends no reasoning setting, so the model decides. 'off' turns thinking off (toggleable models only).
const DEFAULT_EFFORT = 'low';
// The backup only answers when the main model is down or on the backup hotkey, so it thinks as hard as it can
const DEFAULT_FALLBACK_EFFORT = 'max';
const MAX_OUTPUT_TOKENS = 8192;
const MODELS_TIMEOUT_MS = 15000;
// Nothing at all from the gateway for this long after sending the request (reasoning tokens count as something)
const FIRST_DATA_TIMEOUT_MS = 45000;
// A stream that goes quiet in the middle of an answer
const STALL_TIMEOUT_MS = 30000;
const RETRY_DELAY_MS = 600;
// After the main model failed twice and the backup answered, go straight to the backup for this long
const PRIMARY_DOWN_MS = 90000;

const FALLBACK_MODELS = [
    {
        id: DEFAULT_MODEL,
        name: 'DeepSeek V4.1 Flash',
        description: '',
        images: true,
        reasoning: { toggle: true, efforts: ['low', 'high', 'max'] },
        price: { input: 0.3, output: 1.2 },
    },
];

function userAgent() {
    // Identify this app honestly; the gateway only needs the key and the session header
    return `CheatingDaddy/${app.getVersion()}`;
}

// Turns the gateway's model list into what the settings screen needs
function mapModels(list) {
    return list
        .filter(m => m && m.type === 'chat' && typeof m.id === 'string')
        .map(m => {
            const input = m.modalities?.input || [];
            const reasoning = m.capabilities?.reasoning;
            return {
                id: m.id,
                name: m.name || m.id,
                description: m.description || '',
                images: input.some(type => typeof type === 'string' && type.startsWith('image')),
                reasoning: {
                    toggle: reasoning?.toggle === true,
                    efforts: Array.isArray(reasoning?.effort) ? reasoning.effort.filter(e => typeof e === 'string') : [],
                },
                price: m.cost?.text ? { input: m.cost.text.input?.price, output: m.cost.text.output?.price } : null,
            };
        })
        .sort((a, b) => (a.id === DEFAULT_MODEL ? -1 : b.id === DEFAULT_MODEL ? 1 : a.name.localeCompare(b.name)));
}

// With a key the gateway lists only the models that key may call; without one it lists everything.
// A rejected key (401) is reported so the settings screen can say so.
async function listModels(apiKey, plan = DEFAULT_PLAN) {
    if (plan === 'free') {
        try {
            const { models } = await freeCatalog();
            return { models, keyValid: null, error: models.length ? '' : 'OpenCode currently lists no free chat models for this installation.' };
        } catch (error) {
            return { models: [], keyValid: null, error: error.message };
        }
    }
    const headers = { 'User-Agent': userAgent() };
    if (typeof apiKey === 'string' && apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
    try {
        const response = await fetch(`${planBase(plan)}/v1/models`, { headers, signal: AbortSignal.timeout(MODELS_TIMEOUT_MS) });
        if (response.status === 401) return { models: FALLBACK_MODELS, keyValid: false, error: 'This API key was rejected.' };
        if (!response.ok) return { models: FALLBACK_MODELS, keyValid: null, error: `Could not load models (HTTP ${response.status}).` };
        const json = await response.json();
        const models = mapModels(Array.isArray(json.data) ? json.data : []).filter(m => plan !== 'paygo' || !isFree(m));
        return { models: models.length ? models : FALLBACK_MODELS, keyValid: headers.Authorization ? true : null, error: '' };
    } catch (error) {
        return { models: FALLBACK_MODELS, keyValid: null, error: `Could not reach OpenCode: ${error.message}` };
    }
}

function isFree(model) {
    return model.price?.input === 0 && model.price?.output === 0;
}

async function freeCatalog() {
    const { cli, ids } = await freeCli.listModelIds();
    const response = await fetch(`${BASE_URL}/v1/models`, {
        headers: { 'User-Agent': userAgent() },
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Could not load OpenCode's free model catalog (HTTP ${response.status}).`);
    const json = await response.json();
    const models = mapModels(Array.isArray(json.data) ? json.data : []).filter(model => isFree(model) && ids.has(model.id));
    return { cli, models };
}

// Removes <think>…</think> blocks some models put in the answer text (including one still being written)
function stripThinking(text) {
    if (!text.includes('<think>')) return text;
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
}

function errorMessage(body) {
    try {
        return JSON.parse(body)?.error?.message || '';
    } catch {
        return '';
    }
}

function describeError(status, body) {
    const message = errorMessage(body);
    if (status === 401) return 'OpenCode rejected the API key. Check it in the OpenCode settings.';
    if (status === 402) return `OpenCode account has no credit left. ${message}`.trim();
    if (status === 403)
        return `OpenCode would not serve this model to this app (free-tier models only work inside OpenCode). Pick a paid or Go model. ${message}`.trim();
    if (status === 429) return `OpenCode usage limit reached. ${message}`.trim();
    return `OpenCode error ${status}: ${message || body.slice(0, 200)}`;
}

// What kind of failure was this? It decides whether to retry and whether the backup model may be used.
//   auth        – the key or the account is the problem; any model would fail the same way. Never retried, never switched.
//   unavailable – this model cannot be used right now (not found / not enabled). Certain, so no retry, go to the backup.
//   rate, server, network, timeout, dropped, empty – the model (or the connection) failed this time. Retried once, then the backup.
//   other       – a bad request or something unknown. Surfaced as is (switching models would not help and could hide a bug).
function classify(status, body) {
    if (status === 401 || status === 402) return 'auth';
    if (status === 429) return 'rate';
    if (status === 408 || status >= 500) return 'server';
    if (status === 404) return 'unavailable';
    if (status === 400 || status === 403) {
        const message = errorMessage(body);
        if (
            /model/i.test(message) &&
            /(not found|not available|unavailable|not supported|not enabled|does not exist|unknown|disabled|no access|not allowed)/i.test(message)
        ) {
            return 'unavailable';
        }
    }
    return 'other';
}

const RETRYABLE = new Set(['rate', 'server', 'network', 'timeout', 'dropped', 'empty']);

class OpenCodeError extends Error {
    constructor(message, kind) {
        super(message);
        this.kind = kind;
        this.cancelled = kind === 'cancelled';
    }
}

// Checks the settings sent by the renderer; returns a clean copy, or null if they are unusable
function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const modelOk = v => typeof v === 'string' && /^[A-Za-z0-9][\w.:@/-]{0,99}$/.test(v);
    const effortOk = v => v === undefined || (typeof v === 'string' && /^[a-z]{1,16}$/.test(v));
    if (!modelOk(raw.model) || !modelOk(raw.imageModel) || !effortOk(raw.effort) || !effortOk(raw.imageEffort) || !effortOk(raw.fallbackEffort))
        return null;
    // undefined = use the default backup; '' = no backup
    if (raw.fallbackModel !== undefined && raw.fallbackModel !== '' && !modelOk(raw.fallbackModel)) return null;
    const plan = raw.plan === undefined ? DEFAULT_PLAN : raw.plan;
    if (!isPlan(plan)) return null;
    return {
        plan,
        model: raw.model,
        effort: raw.effort || DEFAULT_EFFORT,
        imageModel: raw.imageModel,
        imageEffort: raw.imageEffort || DEFAULT_EFFORT,
        fallbackModel: raw.fallbackModel === undefined ? DEFAULT_FALLBACK_MODEL : raw.fallbackModel,
        fallbackEffort: raw.fallbackEffort || DEFAULT_FALLBACK_EFFORT,
    };
}

function normalizeKey(raw) {
    if (typeof raw !== 'string') return null;
    const key = raw.trim();
    return /^[\x21-\x7e]{8,200}$/.test(key) ? key : null;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

class OpenCodeClient {
    constructor({ apiKey, settings, models = [], cli }) {
        this.apiKey = apiKey;
        this.settings = settings;
        this.cli = cli;
        this.modelInfo = new Map(models.map(m => [m.id, m]));
        // One stable ID for the whole run lets the gateway route the conversation consistently and reuse its prompt cache
        this.sessionId = `ses_${crypto.randomBytes(32).toString('hex')}`;
        this.controllers = new Set();
        // For each model + reasoning choice, which way of spelling it the gateway accepted last (see reasoningAttempts)
        this.reasoningStart = new Map();
        this.closed = false;
        this.primaryDownUntil = 0;
        this.lastMeta = null; // how the latest answer was produced: model, timings, tokens, whether the backup was used
        this.onEvent = null; // ({ type: 'fallback', from, to, reason }) when the backup model takes over
        this.notes = []; // things the user should be told at start-up (for example an unavailable backup model)
    }

    // The ways to ask for a reasoning level, best first; the last one sends nothing. 'default' sends nothing at all,
    // 'off' disables thinking, anything else is an effort level. The gateway can reject a spelling for a given model.
    reasoningAttempts(effort) {
        if (!effort || effort === 'default') return [{}];
        if (effort === 'off') return [{ thinking: { type: 'disabled' } }, { reasoning_effort: 'none' }, {}];
        return [{ reasoning_effort: effort }, {}];
    }

    identityNote(model) {
        // Without this, models trained on other models' output often claim to be Claude/GPT when asked what they are
        const source = this.cli ? 'the OpenCode CLI' : 'the OpenCode API';
        return `Model identity: you are ${model}, accessed through ${source}. Questions like "tell me about yourself" or "who are you" are addressed to the user, not to you: answer them in your role above, as the user would. Only when someone explicitly asks which AI, model or LLM is answering, say it is ${model} via ${source}; never claim to be Claude, ChatGPT or any other model.`;
    }

    // The backup model for this kind of request, or null when none is set or it could not do the job
    backupFor(hasImage, primaryModel) {
        const id = this.settings.fallbackModel;
        if (!id || id === primaryModel) return null;
        const info = this.modelInfo.get(id);
        if (hasImage && info && !info.images) return null; // a text-only backup cannot read a screenshot
        return { model: id, effort: this.fitted(id, this.settings.fallbackEffort || DEFAULT_FALLBACK_EFFORT) };
    }

    fitted(modelId, effort) {
        return fitEffort([...this.modelInfo.values()], modelId, effort);
    }

    // options: { forceBackup, quiet, effort, signal, onMeta }
    //   forceBackup – answer with the backup model only (the manual switch)
    //   quiet       – housekeeping call (summaries): no statistics, no effect on the main/backup state
    //   effort      – reasoning level to use for the main model instead of the configured one
    //   signal      – AbortSignal that stops just this request (other answers being written carry on)
    //   onMeta      – called with this request's statistics (lastMeta is shared by requests running side by side)
    async request(messages, onText, options = {}) {
        if (this.closed) throw new OpenCodeError('OpenCode session is closed', 'closed');
        const last = messages[messages.length - 1];
        const hasImage = Array.isArray(last?.content) && last.content.some(part => part.type === 'image_url');
        const primary = {
            model: hasImage ? this.settings.imageModel : this.settings.model,
            effort: options.effort || (hasImage ? this.settings.imageEffort : this.settings.effort),
        };
        const backup = this.backupFor(hasImage, primary.model);

        let order;
        if (options.forceBackup) {
            if (!backup) throw new OpenCodeError('No backup model is available. Pick one in the OpenCode settings.', 'other');
            order = [backup];
        } else if (!backup) {
            order = [primary];
        } else if (!options.quiet && this.primaryDownUntil > Date.now()) {
            order = [backup, primary]; // the main model failed recently: try the backup first, the main model last
        } else {
            order = [primary, backup];
        }

        const startedAt = Date.now();
        let firstTextAt = 0;
        const track = text => {
            if (!firstTextAt) firstTextAt = Date.now();
            onText?.(text);
        };

        let failure = null;
        for (let i = 0; i < order.length; i++) {
            const entry = order[i];
            try {
                const result = await this.runModel(entry, messages, track, options.signal);
                if (!options.quiet) {
                    const usedBackup = entry === backup;
                    if (usedBackup && !options.forceBackup && order[0] === primary) {
                        this.primaryDownUntil = Date.now() + PRIMARY_DOWN_MS;
                        this.onEvent?.({
                            type: 'fallback',
                            from: primary.model,
                            to: entry.model,
                            reason: failure?.message || 'the main model failed',
                        });
                    } else if (!usedBackup && !options.forceBackup) {
                        this.primaryDownUntil = 0;
                    }
                    this.lastMeta = {
                        model: entry.model,
                        backup: usedBackup,
                        forced: !!options.forceBackup,
                        ttfbMs: firstTextAt ? firstTextAt - startedAt : null,
                        totalMs: Date.now() - startedAt,
                        usage: result.usage || null,
                    };
                    options.onMeta?.(this.lastMeta);
                }
                return result.text;
            } catch (error) {
                failure = error;
                const mayFailOver = error.kind && (RETRYABLE.has(error.kind) || error.kind === 'unavailable');
                if (!mayFailOver || i === order.length - 1) throw error;
                console.warn(`[OpenCode] ${entry.model} failed (${error.kind}): ${error.message}; trying ${order[i + 1].model}`);
            }
        }
        throw failure;
    }

    // Runs one model: at most two tries, the second only for a failure that can be temporary
    async runModel(entry, messages, onText, signal) {
        const withIdentity = messages.map((m, i) =>
            i === 0 && m.role === 'system' && typeof m.content === 'string'
                ? { ...m, content: `${m.content}\n\n${this.identityNote(entry.model)}` }
                : m
        );
        let failure;
        for (let attempt = 0; attempt < 2; attempt++) {
            const result = await this.sendWithReasoningFallback(entry.model, withIdentity, entry.effort, onText, signal);
            if (result.error === undefined) return result;
            failure = new OpenCodeError(result.error, result.kind || 'other');
            if (!RETRYABLE.has(failure.kind) || this.closed || signal?.aborted) break;
            if (attempt === 0) await sleep(result.retryAfterMs || RETRY_DELAY_MS);
        }
        throw failure;
    }

    // Tries the reasoning spellings in order (see reasoningAttempts); returns the result of the one the gateway accepts
    async sendWithReasoningFallback(model, messages, effort, onText, signal) {
        if (this.cli) return this.send(model, messages, {}, onText, signal);
        const attempts = this.reasoningAttempts(effort);
        const memoKey = `${model}|${effort}`;
        let index = this.reasoningStart.get(memoKey) || 0;
        for (;;) {
            const result = await this.send(model, messages, attempts[index], onText, signal);
            if (result.reasoningRejected && index < attempts.length - 1) {
                // The gateway refused this spelling for this model: try the next one and remember what works
                index++;
                this.reasoningStart.set(memoKey, index);
                console.warn(`[OpenCode] ${model} rejected the reasoning setting for "${effort}"; trying another form`);
                continue;
            }
            if (result.reasoningRejected) return { error: 'OpenCode rejected the request.', kind: 'other' };
            return result;
        }
    }

    // Returns { text, usage } on success, { error, kind } on failure, or { reasoningRejected: true } for a 400 about reasoning fields
    async send(model, messages, extra, onText, signal) {
        if (signal?.aborted) return { error: 'Cancelled', kind: 'cancelled' };
        const controller = new AbortController();
        this.controllers.add(controller);
        const stopThis = () => controller.abort(Object.assign(new Error('Cancelled'), { cancelled: true }));
        signal?.addEventListener('abort', stopThis, { once: true });
        let timer;
        const touch = ms => {
            clearTimeout(timer);
            timer = setTimeout(() => controller.abort(Object.assign(new Error('OpenCode stopped responding.'), { timeout: true })), ms);
        };
        try {
            touch(FIRST_DATA_TIMEOUT_MS);
            if (this.cli) {
                const info = this.modelInfo.get(model);
                if (!info) return { error: 'Choose an available free OpenCode model in settings.', kind: 'unavailable' };
                const hasImage = messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url'));
                if (hasImage && !info.images) return { error: 'Choose a free OpenCode model that supports screenshots.', kind: 'unavailable' };
                return await freeCli.request(this.cli, model, messages, controller.signal, onText, () => touch(STALL_TIMEOUT_MS));
            }
            const response = await fetch(`${planBase(this.settings.plan)}/openai/v1/chat/completions`, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${this.apiKey}`,
                    'Content-Type': 'application/json',
                    'User-Agent': userAgent(),
                    'x-opencode-session': this.sessionId,
                },
                body: JSON.stringify({
                    model,
                    messages,
                    stream: true,
                    stream_options: { include_usage: true },
                    max_tokens: MAX_OUTPUT_TOKENS,
                    ...extra,
                }),
                signal: controller.signal,
            });

            if (!response.ok) {
                const body = await response.text();
                if (response.status === 400 && Object.keys(extra).length && /reasoning|thinking/i.test(body)) return { reasoningRejected: true };
                const retryAfter = Number(response.headers.get('retry-after'));
                return {
                    error: describeError(response.status, body),
                    kind: classify(response.status, body),
                    retryAfterMs: retryAfter > 0 ? Math.min(retryAfter * 1000, 3000) : 0,
                };
            }

            const decoder = new TextDecoder();
            let pending = '';
            let text = '';
            let sawReasoning = false;
            let finishReason = null;
            let sawDone = false;
            let usage = null;
            for await (const chunk of response.body) {
                touch(STALL_TIMEOUT_MS);
                pending += decoder.decode(chunk, { stream: true });
                const lines = pending.split('\n');
                pending = lines.pop() || '';
                for (const line of lines) {
                    if (!line.startsWith('data:')) continue;
                    const data = line.slice(5).trim();
                    if (data === '[DONE]') sawDone = true;
                    if (!data || data === '[DONE]') continue;
                    let event;
                    try {
                        event = JSON.parse(data);
                    } catch {
                        continue;
                    }
                    if (event.error) {
                        const status = Number(event.error.code) || 500;
                        const body = JSON.stringify({ error: event.error });
                        return { error: describeError(status, body), kind: classify(status, body) };
                    }
                    if (event.usage) usage = event.usage;
                    finishReason = event.choices?.[0]?.finish_reason || finishReason;
                    const delta = event.choices?.[0]?.delta;
                    if (delta?.reasoning_content) sawReasoning = true;
                    if (delta?.content) {
                        text += delta.content;
                        const visible = stripThinking(text);
                        if (visible) onText?.(visible);
                    }
                }
            }

            const answer = stripThinking(text).trim();
            if (!answer) {
                return {
                    error: sawReasoning
                        ? 'The model used its whole output budget thinking and gave no answer. Lower the reasoning level in the OpenCode settings.'
                        : 'The model returned an empty answer.',
                    kind: 'empty',
                };
            }
            // A stream that just stops (no finish reason and no [DONE]) is a dropped connection, not a finished answer
            if (!finishReason && !sawDone) return { error: 'The connection to OpenCode ended before the answer was finished.', kind: 'dropped' };
            if (finishReason === 'length') {
                return { text: `${answer}\n\n(Answer cut off at the output limit. Lower the reasoning level or ask for a shorter answer.)`, usage };
            }
            return { text: answer, usage };
        } catch (error) {
            const reason = controller.signal.aborted ? controller.signal.reason : null;
            if (this.closed) return { error: 'OpenCode session closed', kind: 'closed' };
            if (reason?.cancelled) return { error: 'Cancelled', kind: 'cancelled' };
            if (reason?.timeout) return { error: 'OpenCode stopped responding.', kind: 'timeout' };
            return { error: `OpenCode request failed: ${error.message}`, kind: 'network' };
        } finally {
            clearTimeout(timer);
            this.controllers.delete(controller);
            signal?.removeEventListener('abort', stopThis);
        }
    }

    // Stops whatever is being generated right now; the session stays usable
    cancel() {
        for (const controller of this.controllers) controller.abort(Object.assign(new Error('Cancelled'), { cancelled: true }));
    }

    close() {
        this.closed = true;
        for (const controller of this.controllers) controller.abort();
        this.controllers.clear();
    }
}

// Confirms the key before a session starts, so a wrong key fails at Start instead of on the first question
async function createClient({ apiKey, settings }) {
    if (settings.plan === 'free') {
        const { cli, models } = await freeCatalog();
        if (!models.some(model => model.id === settings.model)) throw new Error('Choose an available free OpenCode text model in settings.');
        const fallbackModel = models.some(model => model.id === settings.fallbackModel) ? settings.fallbackModel : '';
        return new OpenCodeClient({ settings: { ...settings, fallbackModel }, models, cli });
    }
    const checked = await listModels(apiKey, settings.plan);
    if (checked.keyValid === false) throw new Error('OpenCode rejected the API key. Check it in the OpenCode settings.');
    const notes = [];
    let fitted = settings;
    if (checked.keyValid === true) {
        // Drop a reasoning level the chosen model does not offer (the saved default "low" may not exist for every model)
        fitted = {
            ...settings,
            effort: fitEffort(checked.models, settings.model, settings.effort),
            imageEffort: fitEffort(checked.models, settings.imageModel, settings.imageEffort),
            fallbackEffort: fitEffort(checked.models, settings.fallbackModel, settings.fallbackEffort || DEFAULT_FALLBACK_EFFORT),
        };
        // A backup model this key cannot use would only fail at the worst moment, so it is switched off up front
        if (fitted.fallbackModel && !checked.models.some(m => m.id === fitted.fallbackModel)) {
            notes.push(
                `Backup model ${fitted.fallbackModel} is not enabled for this key, so there is no backup. Enable it in the OpenCode console or pick another.`
            );
            fitted = { ...fitted, fallbackModel: '' };
        }
    }
    const client = new OpenCodeClient({ apiKey, settings: fitted, models: checked.keyValid === true ? checked.models : [] });
    client.notes = notes;
    return client;
}

function fitEffort(models, modelId, effort) {
    const model = models.find(m => m.id === modelId);
    if (!model || effort === 'default') return effort;
    const canReason = model.reasoning.toggle || model.reasoning.efforts.length > 0;
    if (effort === 'off') return canReason ? 'off' : 'default';
    return model.reasoning.efforts.includes(effort) ? effort : 'default';
}

function setupOpencodeIpcHandlers() {
    ipcMain.handle('opencode-models', (event, apiKey, plan) => listModels(normalizeKey(apiKey) || undefined, isPlan(plan) ? plan : DEFAULT_PLAN));
}

module.exports = {
    DEFAULT_MODEL,
    DEFAULT_FALLBACK_MODEL,
    DEFAULT_EFFORT,
    DEFAULT_PLAN,
    normalizeSettings,
    normalizeKey,
    createClient,
    listModels,
    setupOpencodeIpcHandlers,
    // exported for tests
    classify,
    OpenCodeClient,
};
