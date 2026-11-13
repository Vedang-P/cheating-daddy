// OpenCode provider: calls models through the OpenCode Console inference gateway with a personal API key.
// Docs: https://opencode.ai/docs/console/api/inference/
// Every text model is served through the OpenAI Chat Completions endpoint (the gateway translates when a model
// speaks another API), so one request format covers all of them.
const crypto = require('crypto');
const { app, ipcMain } = require('electron');

const BASE_URL = 'https://opencode.ai/inference';
// Pay-as-you-go and the Go subscription are served from different base URLs
const PLANS = { go: `${BASE_URL}/go`, paygo: BASE_URL };
const DEFAULT_PLAN = 'go';

function planBase(plan) {
    return PLANS[plan] || PLANS[DEFAULT_PLAN];
}

const DEFAULT_MODEL = 'deepseek-v4.1-flash';
// 'default' sends no reasoning setting, so the model decides. 'off' turns thinking off (toggleable models only).
const DEFAULT_EFFORT = 'low';
const MAX_OUTPUT_TOKENS = 8192;
const MODELS_TIMEOUT_MS = 15000;
// A request is abandoned if nothing arrives for this long (the first token can take a while at high reasoning)
const IDLE_TIMEOUT_MS = 90000;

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
    const headers = { 'User-Agent': userAgent() };
    if (typeof apiKey === 'string' && apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
    try {
        const response = await fetch(`${planBase(plan)}/v1/models`, { headers, signal: AbortSignal.timeout(MODELS_TIMEOUT_MS) });
        if (response.status === 401) return { models: FALLBACK_MODELS, keyValid: false, error: 'This API key was rejected.' };
        if (!response.ok) return { models: FALLBACK_MODELS, keyValid: null, error: `Could not load models (HTTP ${response.status}).` };
        const json = await response.json();
        const models = mapModels(Array.isArray(json.data) ? json.data : []);
        return { models: models.length ? models : FALLBACK_MODELS, keyValid: headers.Authorization ? true : null, error: '' };
    } catch (error) {
        return { models: FALLBACK_MODELS, keyValid: null, error: `Could not reach OpenCode: ${error.message}` };
    }
}

// Removes <think>…</think> blocks some models put in the answer text (including one still being written)
function stripThinking(text) {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<think>[\s\S]*$/, '');
}

function describeError(status, body) {
    let message = '';
    try {
        message = JSON.parse(body)?.error?.message || '';
    } catch {}
    if (status === 401) return 'OpenCode rejected the API key. Check it in the OpenCode settings.';
    if (status === 402) return `OpenCode account has no credit left. ${message}`.trim();
    if (status === 403)
        return `OpenCode would not serve this model to this app (free-tier models only work inside OpenCode). Pick a paid or Go model. ${message}`.trim();
    if (status === 429) return `OpenCode usage limit reached. ${message}`.trim();
    return `OpenCode error ${status}: ${message || body.slice(0, 200)}`;
}

// Checks the settings sent by the renderer; returns a clean copy, or null if they are unusable
function normalizeSettings(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const modelOk = v => typeof v === 'string' && /^[A-Za-z0-9][\w.:@/-]{0,99}$/.test(v);
    const effortOk = v => v === undefined || (typeof v === 'string' && /^[a-z]{1,16}$/.test(v));
    if (!modelOk(raw.model) || !modelOk(raw.imageModel) || !effortOk(raw.effort) || !effortOk(raw.imageEffort)) return null;
    const plan = raw.plan === undefined ? DEFAULT_PLAN : raw.plan;
    if (!PLANS[plan]) return null;
    return {
        plan,
        model: raw.model,
        effort: raw.effort || DEFAULT_EFFORT,
        imageModel: raw.imageModel,
        imageEffort: raw.imageEffort || DEFAULT_EFFORT,
    };
}

function normalizeKey(raw) {
    if (typeof raw !== 'string') return null;
    const key = raw.trim();
    return /^[\x21-\x7e]{8,200}$/.test(key) ? key : null;
}

class OpenCodeClient {
    constructor({ apiKey, settings }) {
        this.apiKey = apiKey;
        this.settings = settings;
        // One stable ID for the whole run lets the gateway route the conversation consistently and reuse its prompt cache
        this.sessionId = `ses_${crypto.randomBytes(32).toString('hex')}`;
        this.controllers = new Set();
        // Set when the gateway turns out not to accept the reasoning fields we send for a model
        this.skipReasoningFor = new Set();
        this.closed = false;
    }

    // Reasoning fields for one request. 'default' sends nothing; 'off' disables thinking; anything else is an effort level.
    reasoningFields(effort) {
        if (!effort || effort === 'default') return {};
        if (effort === 'off') return { thinking: { type: 'disabled' } };
        return { reasoning_effort: effort };
    }

    async request(messages, onText) {
        if (this.closed) throw new Error('OpenCode session is closed');
        const last = messages[messages.length - 1];
        const hasImage = Array.isArray(last?.content) && last.content.some(part => part.type === 'image_url');
        const model = hasImage ? this.settings.imageModel : this.settings.model;
        const effort = hasImage ? this.settings.imageEffort : this.settings.effort;

        let result = await this.send(model, messages, this.skipReasoningFor.has(model) ? {} : this.reasoningFields(effort), onText);
        if (result.reasoningRejected) {
            // The gateway refused the reasoning field for this model: remember, and answer without it
            this.skipReasoningFor.add(model);
            console.warn(`[OpenCode] ${model} rejected the reasoning setting; continuing without it`);
            result = await this.send(model, messages, {}, onText);
        }
        if (result.error) throw new Error(result.error);
        return result.text;
    }

    // Returns { text } on success, { error } on failure, or { reasoningRejected: true } for a 400 about reasoning fields
    async send(model, messages, extra, onText) {
        const controller = new AbortController();
        this.controllers.add(controller);
        let timer;
        const touch = () => {
            clearTimeout(timer);
            timer = setTimeout(() => controller.abort(new Error('OpenCode stopped responding. Try again.')), IDLE_TIMEOUT_MS);
        };
        try {
            touch();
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
                return { error: describeError(response.status, body) };
            }

            const decoder = new TextDecoder();
            let pending = '';
            let text = '';
            let sawReasoning = false;
            for await (const chunk of response.body) {
                touch();
                pending += decoder.decode(chunk, { stream: true });
                const lines = pending.split('\n');
                pending = lines.pop() || '';
                for (const line of lines) {
                    if (!line.startsWith('data:')) continue;
                    const data = line.slice(5).trim();
                    if (!data || data === '[DONE]') continue;
                    let event;
                    try {
                        event = JSON.parse(data);
                    } catch {
                        continue;
                    }
                    if (event.error) return { error: describeError(Number(event.error.code) || 500, JSON.stringify({ error: event.error })) };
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
                };
            }
            return { text: answer };
        } catch (error) {
            if (this.closed) return { error: 'OpenCode session closed' };
            return {
                error:
                    controller.signal.aborted && controller.signal.reason?.message
                        ? controller.signal.reason.message
                        : `OpenCode request failed: ${error.message}`,
            };
        } finally {
            clearTimeout(timer);
            this.controllers.delete(controller);
        }
    }

    close() {
        this.closed = true;
        for (const controller of this.controllers) controller.abort();
        this.controllers.clear();
    }
}

// Confirms the key before a session starts, so a wrong key fails at Start instead of on the first question
async function createClient({ apiKey, settings }) {
    const checked = await listModels(apiKey, settings.plan);
    if (checked.keyValid === false) throw new Error('OpenCode rejected the API key. Check it in the OpenCode settings.');
    return new OpenCodeClient({ apiKey, settings });
}

function setupOpencodeIpcHandlers() {
    ipcMain.handle('opencode-models', (event, apiKey, plan) => listModels(normalizeKey(apiKey) || undefined, PLANS[plan] ? plan : DEFAULT_PLAN));
}

module.exports = { DEFAULT_MODEL, DEFAULT_EFFORT, DEFAULT_PLAN, normalizeSettings, normalizeKey, createClient, listModels, setupOpencodeIpcHandlers };
