import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';

const CLAUDE_EFFORT_LABELS = {
    low: 'Low (fastest)',
    medium: 'Medium (default)',
    high: 'High',
    xhigh: 'Extra high',
    max: 'Max (slowest)',
};
const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
// Shown until Claude Code reports its own list (see toModelChoices in utils/claude.js)
const CLAUDE_DEFAULT_MODELS = [
    { value: 'claude-sonnet-5-5', aliases: ['sonnet'], label: 'Claude Sonnet 5.5', description: '', efforts: CLAUDE_EFFORTS },
    { value: 'claude-opus-5-5', aliases: ['opus'], label: 'Claude Opus 5.5', description: '', efforts: CLAUDE_EFFORTS },
    { value: 'claude-haiku-5-5', aliases: ['haiku'], label: 'Claude Haiku 5.5', description: '', efforts: CLAUDE_EFFORTS },
];

// A saved choice may be a model id ("claude-sonnet-5-5") or an alias saved by an older version ("sonnet")
function findClaudeModel(models, saved) {
    return models.find(model => model.value === saved) || models.find(model => (model.aliases || []).includes(saved)) || null;
}

// "claude-fable-5-2" → "Claude Fable 5.2", for a saved model that isn't in the list
function claudeModelName(id) {
    const match = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(id || '');
    if (!match) return id;
    const [, family, major, minor] = match;
    return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1).toLowerCase()} ${minor ? `${major}.${minor}` : major}`;
}

const LOCAL_LLM_PRESETS = [
    { value: 'unsloth/Qwen3.5-0.8B-GGUF:Q4_K_M', label: 'Qwen 3.5 0.8B Q4 — 0.74 GB · Fastest' },
    { value: 'unsloth/Qwen3.5-0.8B-GGUF:Q8_0', label: 'Qwen 3.5 0.8B Q8 — 1.02 GB' },
    { value: 'unsloth/Qwen3.5-2B-GGUF:Q4_K_M', label: 'Qwen 3.5 2B Q4 — 1.95 GB' },
    { value: 'unsloth/Qwen3.5-2B-GGUF:Q8_0', label: 'Qwen 3.5 2B Q8 — 2.68 GB' },
    { value: 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M', label: 'Qwen 3.5 4B Q4 — 3.42 GB · Recommended' },
    { value: 'unsloth/Qwen3.5-4B-GGUF:Q8_0', label: 'Qwen 3.5 4B Q8 — 5.16 GB' },
    { value: 'unsloth/Qwen3.5-9B-GGUF:Q4_K_M', label: 'Qwen 3.5 9B Q4 — 6.60 GB' },
    { value: 'unsloth/Qwen3.5-9B-GGUF:Q8_0', label: 'Qwen 3.5 9B Q8 — 10.45 GB' },
    { value: 'unsloth/Qwen3.5-27B-GGUF:Q4_K_M', label: 'Qwen 3.5 27B Q4 — 17.67 GB' },
    { value: 'unsloth/Qwen3.5-35B-A3B-GGUF:Q4_K_M', label: 'Qwen 3.5 35B-A3B Q4 — 22.92 GB · Largest' },
];

export class MainView extends LitElement {
    static styles = css`
        * {
            font-family: var(--font);
            cursor: default;
            user-select: none;
            box-sizing: border-box;
        }

        :host {
            height: 100%;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            padding: var(--space-xl) var(--space-lg);
        }

        .form-wrapper {
            width: 100%;
            max-width: 420px;
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
        }

        .page-title {
            font-size: var(--font-size-xl);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
            margin-bottom: var(--space-xs);
        }

        .page-title .mode-suffix {
            opacity: 0.5;
        }

        .page-subtitle {
            font-size: var(--font-size-sm);
            color: var(--text-muted);
            margin-bottom: var(--space-md);
        }

        /* ── Cloud promo card ── */

        .cloud-promo {
            position: relative;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            gap: 10px;
            padding: 14px 16px;
            border-radius: var(--radius-md);
            border: 1px solid rgba(59, 130, 246, 0.45);
            background: linear-gradient(135deg, rgba(59, 130, 246, 0.12) 0%, rgba(139, 92, 246, 0.09) 100%);
            cursor: pointer;
            transition:
                border-color 0.2s,
                background 0.2s;
        }

        .cloud-promo:hover {
            border-color: rgba(59, 130, 246, 0.65);
            background: linear-gradient(135deg, rgba(59, 130, 246, 0.16) 0%, rgba(139, 92, 246, 0.12) 100%);
            box-shadow:
                0 0 20px rgba(59, 130, 246, 0.15),
                0 0 40px rgba(139, 92, 246, 0.08);
        }

        .cloud-promo-glow {
            position: absolute;
            top: -40%;
            right: -20%;
            width: 120px;
            height: 120px;
            background: radial-gradient(circle, rgba(59, 130, 246, 0.15) 0%, transparent 70%);
            pointer-events: none;
        }

        .cloud-promo-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
        }

        .cloud-promo-title {
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .cloud-promo-arrow {
            color: var(--accent);
            font-size: 16px;
            transition: transform 0.2s;
        }

        .cloud-promo:hover .cloud-promo-arrow {
            transform: translateX(2px);
        }

        .cloud-promo-desc {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            line-height: var(--line-height);
        }

        /* ── Form controls ── */

        .form-group {
            display: flex;
            flex-direction: column;
            gap: var(--space-xs);
        }

        .config-section {
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            background: var(--bg-surface);
            overflow: hidden;
        }

        .config-summary {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
            padding: 12px 14px;
            cursor: pointer;
            list-style: none;
        }

        .config-summary::-webkit-details-marker {
            display: none;
        }

        .config-summary-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .config-summary-title {
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-medium);
            color: var(--text-primary);
        }

        .config-summary-description {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .config-chevron {
            width: 16px;
            height: 16px;
            color: var(--text-muted);
            transition: transform var(--transition);
        }

        .config-section[open] .config-chevron {
            transform: rotate(180deg);
        }

        .config-content {
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            padding: 14px;
            border-top: 1px solid var(--border);
        }

        .config-note {
            padding: 10px 12px;
            border: 1px solid rgba(212, 160, 23, 0.28);
            border-radius: var(--radius-sm);
            background: rgba(212, 160, 23, 0.08);
            color: var(--text-secondary);
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
        }

        .config-checkbox {
            display: flex;
            align-items: flex-start;
            gap: var(--space-sm);
            cursor: pointer;
        }

        .config-checkbox input {
            width: 16px;
            height: 16px;
            margin-top: 2px;
            padding: 0;
            accent-color: var(--accent);
            cursor: pointer;
        }

        .config-checkbox-text {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .form-label {
            font-size: var(--font-size-xs);
            font-weight: var(--font-weight-medium);
            color: var(--text-secondary);
            text-transform: uppercase;
            letter-spacing: 0.5px;
        }

        input,
        select,
        textarea {
            background: var(--bg-elevated);
            color: var(--text-primary);
            border: 1px solid var(--border);
            padding: 10px 12px;
            width: 100%;
            border-radius: var(--radius-sm);
            font-size: var(--font-size-sm);
            font-family: var(--font);
            transition:
                border-color var(--transition),
                box-shadow var(--transition);
        }

        input:hover:not(:focus),
        select:hover:not(:focus),
        textarea:hover:not(:focus) {
            border-color: var(--text-muted);
        }

        input:focus,
        select:focus,
        textarea:focus {
            outline: none;
            border-color: var(--accent);
            box-shadow: 0 0 0 1px var(--accent);
        }

        input::placeholder,
        textarea::placeholder {
            color: var(--text-muted);
        }

        input.error {
            border-color: var(--danger, #ef4444);
        }

        select {
            cursor: pointer;
            appearance: none;
            background-image: url("data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 20 20'%3e%3cpath stroke='%23999' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5' d='M6 8l4 4 4-4'/%3e%3c/svg%3e");
            background-position: right 8px center;
            background-repeat: no-repeat;
            background-size: 14px;
            padding-right: 28px;
        }

        textarea {
            resize: vertical;
            min-height: 80px;
            line-height: var(--line-height);
        }

        .form-hint {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .form-hint a,
        .form-hint span.link {
            color: var(--accent);
            text-decoration: none;
            cursor: pointer;
        }

        .form-hint span.link:hover {
            text-decoration: underline;
        }

        .whisper-label-row {
            display: flex;
            align-items: center;
            gap: 6px;
        }

        .whisper-spinner {
            width: 12px;
            height: 12px;
            border: 2px solid var(--border);
            border-top-color: var(--accent);
            border-radius: 50%;
            animation: whisper-spin 0.8s linear infinite;
        }

        @keyframes whisper-spin {
            to {
                transform: rotate(360deg);
            }
        }

        /* ── Start button ── */

        .start-button {
            position: relative;
            overflow: hidden;
            background: #e8e8e8;
            color: #111111;
            border: none;
            padding: 12px var(--space-md);
            border-radius: var(--radius-sm);
            font-size: var(--font-size-base);
            font-weight: var(--font-weight-semibold);
            cursor: pointer;
            width: 100%;
            display: flex;
            align-items: center;
            justify-content: center;
            gap: var(--space-sm);
        }

        .start-button canvas.btn-aurora {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            z-index: 0;
        }

        .start-button canvas.btn-dither {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            z-index: 1;
            opacity: 0.1;
            mix-blend-mode: overlay;
            pointer-events: none;
            image-rendering: pixelated;
        }

        .start-button .btn-label {
            position: relative;
            z-index: 2;
            display: flex;
            align-items: center;
            gap: var(--space-sm);
        }

        .start-button:hover {
            opacity: 0.9;
        }

        .start-button.disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }

        .start-button.disabled:hover {
            opacity: 0.5;
        }

        .download-progress-fill {
            position: absolute;
            inset: 0 auto 0 0;
            z-index: 2;
            width: 0;
            background: rgba(17, 17, 17, 0.16);
            transition: width 0.2s ease;
            pointer-events: none;
        }

        .download-progress-fill.indeterminate {
            width: 38%;
            animation: download-progress-slide 1.2s ease-in-out infinite;
        }

        .download-controls {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
            margin-top: var(--space-xs);
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .download-cancel {
            flex: none;
            padding: 0;
            border: none;
            background: none;
            color: var(--danger, #ef4444);
            font: inherit;
            cursor: pointer;
        }

        .download-cancel:hover {
            text-decoration: underline;
        }

        @keyframes download-progress-slide {
            from {
                transform: translateX(-105%);
            }
            to {
                transform: translateX(270%);
            }
        }

        .shortcut-hint {
            display: inline-flex;
            align-items: center;
            gap: 2px;
            opacity: 0.5;
            font-family: var(--font-mono);
        }

        /* ── Divider ── */

        .divider {
            display: flex;
            align-items: center;
            gap: var(--space-md);
            margin: var(--space-sm) 0;
        }

        .divider-line {
            flex: 1;
            height: 1px;
            background: var(--border);
        }

        .divider-text {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            text-transform: lowercase;
        }

        /* ── Mode switch links ── */

        .mode-links {
            flex-wrap: wrap;
            display: flex;
            justify-content: center;
            gap: var(--space-lg);
        }

        .mode-link {
            font-size: var(--font-size-sm);
            color: var(--text-secondary);
            cursor: pointer;
            background: none;
            border: none;
            padding: 0;
            transition: color var(--transition);
        }

        .mode-link:hover {
            color: var(--text-primary);
        }

        /* ── Mode option cards ── */

        .mode-cards {
            display: flex;
            gap: var(--space-sm);
        }

        .mode-card {
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: 4px;
            padding: 12px 14px;
            border-radius: var(--radius-md);
            border: 1px solid var(--border);
            background: var(--bg-elevated);
            cursor: pointer;
            transition:
                border-color 0.2s,
                background 0.2s;
        }

        .mode-card:hover {
            border-color: var(--text-muted);
            background: var(--bg-hover);
        }

        .mode-card-title {
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .mode-card-desc {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            line-height: var(--line-height);
        }

        /* ── Title row with help ── */

        .title-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            margin-bottom: var(--space-xs);
        }

        .title-row .page-title {
            margin-bottom: 0;
        }

        .help-btn {
            background: none;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
            padding: 4px;
            border-radius: var(--radius-sm);
            transition: color 0.2s;
            display: flex;
            align-items: center;
        }

        .help-btn:hover {
            color: var(--text-secondary);
        }

        .help-btn * {
            pointer-events: none;
        }

        .help-dialog-backdrop {
            position: fixed;
            inset: 0;
            z-index: 10000;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: var(--space-lg);
            background: rgba(0, 0, 0, 0.62);
        }

        .help-dialog {
            width: min(680px, 100%);
            max-height: calc(100vh - 48px);
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            padding: var(--space-lg);
            overflow: hidden;
            background: var(--bg-surface);
            border: 1px solid var(--border-strong);
            border-radius: var(--radius-lg);
            color: var(--text-primary);
        }

        .help-dialog-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-md);
        }

        .help-dialog-title {
            font-size: var(--font-size-lg);
            font-weight: var(--font-weight-semibold);
        }

        /* ── Help content ── */

        .help-content {
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
            overflow-y: auto;
        }

        .help-section {
            display: flex;
            flex-direction: column;
            gap: 4px;
        }

        .help-section-title {
            font-size: var(--font-size-xs);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .help-section-text {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            line-height: var(--line-height);
        }

        .help-code {
            font-family: var(--font-mono);
            font-size: 11px;
            background: var(--bg-hover);
            padding: 6px 8px;
            border-radius: var(--radius-sm);
            color: var(--text-primary);
            display: block;
        }

        .help-link {
            color: var(--accent);
            cursor: pointer;
            text-decoration: none;
        }

        .help-link:hover {
            text-decoration: underline;
        }

        .help-models {
            display: flex;
            flex-direction: column;
            gap: 2px;
        }

        .help-model {
            font-size: var(--font-size-xs);
            color: var(--text-secondary);
            display: flex;
            justify-content: space-between;
        }

        .help-model-name {
            font-family: var(--font-mono);
            font-size: 11px;
            color: var(--text-primary);
        }

        .help-divider {
            border: none;
            border-top: 1px solid var(--border);
            margin: 0;
        }

        .help-cloud-btn {
            background: #e8e8e8;
            color: #111111;
            border: none;
            padding: 10px var(--space-md);
            border-radius: var(--radius-sm);
            font-size: var(--font-size-sm);
            font-family: var(--font);
            font-weight: var(--font-weight-semibold);
            cursor: pointer;
            width: 100%;
            transition: opacity 0.15s;
        }

        .help-cloud-btn:hover {
            opacity: 0.9;
        }

        .help-warn {
            font-size: var(--font-size-xs);
            color: var(--warning);
            line-height: var(--line-height);
        }

        .start-error {
            padding: 10px 12px;
            border: 1px solid rgba(239, 68, 68, 0.4);
            border-radius: var(--radius-sm);
            background: rgba(239, 68, 68, 0.1);
            color: var(--text-primary);
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
            user-select: text;
            cursor: text;
        }

        .start-error-action {
            display: block;
            margin-top: 6px;
            padding: 0;
            border: none;
            background: none;
            color: var(--text-secondary);
            font: inherit;
            text-decoration: underline;
            cursor: pointer;
        }

        .provider-status span {
            overflow-wrap: anywhere;
            min-width: 0;
        }
        .provider-status {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: var(--space-sm);
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
            color: var(--text-secondary);
            user-select: text;
        }

        .provider-status.ok {
            color: var(--success, #22c55e);
        }

        .provider-status.error {
            color: var(--danger, #ef4444);
        }

        .provider-status button,
        .key-row button {
            flex: none;
            padding: 0;
            border: none;
            background: none;
            color: var(--text-secondary);
            font: inherit;
            font-size: var(--font-size-xs);
            text-decoration: underline;
            cursor: pointer;
        }

        .key-row {
            display: flex;
            align-items: center;
            gap: var(--space-sm);
        }

        .key-row input {
            flex: 1;
        }
    `;

    static properties = {
        onStart: { type: Function },
        onExternalLink: { type: Function },
        onCheckSetup: { type: Function },
        selectedProfile: { type: String },
        onProfileChange: { type: Function },
        isInitializing: { type: Boolean },
        whisperDownloading: { type: Boolean },
        downloadProgress: { type: Object },
        onCancelDownload: { type: Function },
        startError: { type: String },
        onClearStartError: { type: Function },
        // Internal state
        _mode: { state: true },
        _keyError: { state: true },
        // OpenCode state
        _ocModels: { state: true },
        _ocModelsLoading: { state: true },
        _ocModelsError: { state: true },
        _ocModel: { state: true },
        _ocVariant: { state: true },
        // Claude state
        _claudeModels: { state: true },
        _claudeModel: { state: true },
        _claudeEffort: { state: true },
        _codexBusy: { state: true },
        _accountError: { state: true },
        _codexInfo: { state: true },
        _codexModel: { state: true },
        _codexEffort: { state: true },
        _claudeAuth: { state: true },
        _claudeSigningIn: { state: true },
        _claudeLoginUrl: { state: true },
        // Local AI state
        _localLlmModel: { state: true },
        _useCustomLocalLlmModel: { state: true },
        _whisperModel: { state: true },
        _showLocalHelp: { state: true },
    };

    constructor() {
        super();
        this.onStart = () => {};
        this.onExternalLink = () => {};
        this.selectedProfile = 'interview';
        this.onProfileChange = () => {};
        this.isInitializing = false;
        this.whisperDownloading = false;
        this.downloadProgress = { active: false, label: '', percentage: null };
        this.onCancelDownload = () => {};
        this.startError = '';
        this.onClearStartError = () => {};

        this._mode = 'opencode';
        this._keyError = false;
        this._ocModels = null;
        this._ocModelsLoading = false;
        this._ocModelsError = '';
        this._ocModel = 'opencode/deepseek-v4.1-flash-free';
        this._ocVariant = '';
        this._claudeModels = null;
        this._claudeModel = 'claude-sonnet-5-5';
        this._claudeEffort = 'medium';
        this._claudeAuth = { state: 'idle' };
        this._claudeSigningIn = false;
        this._claudeLoginUrl = '';
        this._onClaudeLoginUrl = (_, url) => {
            this._claudeLoginUrl = typeof url === 'string' && url.startsWith('https://') ? url : '';
        };
        this._showLocalHelp = false;
        this._localLlmModel = 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M';
        this._useCustomLocalLlmModel = false;
        this._whisperModel = 'tiny.en';

        this._animId = null;
        this._time = 0;
        this._mouseX = -1;
        this._mouseY = -1;

        this.boundKeydownHandler = this._handleKeydown.bind(this);
        this._loadFromStorage();
    }

    async _loadFromStorage() {
        try {
            const prefs = await cheatingDaddy.storage.getPreferences();

            // The main process maps modes this version no longer has (Gemini, cloud) to OpenCode
            this._mode = ['opencode', 'claude', 'codex', 'local'].includes(prefs.providerMode) ? prefs.providerMode : 'opencode';

            this._ocModel = prefs.opencodeModel || 'opencode/deepseek-v4.1-flash-free';
            this._ocVariant = prefs.opencodeVariant || '';
            this._codexModel = prefs.codexModel || 'gpt-6.1-terra';
            this._codexEffort = prefs.codexEffort || 'medium';
            this._claudeModel = prefs.claudeModel || 'claude-sonnet-5-5';
            this._claudeEffort = prefs.claudeEffort || 'medium';

            // Load local AI settings
            this._localLlmModel = prefs.localLlmModel || 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M';
            this._useCustomLocalLlmModel = !LOCAL_LLM_PRESETS.some(preset => preset.value === this._localLlmModel);
            this._whisperModel = prefs.whisperModel || 'tiny.en';

            this.requestUpdate();
            this._loadModeDetails();
        } catch (e) {
            console.error('Error loading MainView storage:', e);
        }
    }

    // Fetches what the current mode's form shows: OpenCode's models, or the Claude sign-in state
    _loadModeDetails() {
        if (this._mode === 'opencode') {
            this._loadOpencodeModels();
        } else if (this._mode === 'claude') {
            this._loadClaude();
        } else if (this._mode === 'codex') {
            this._loadCodex();
        }
    }

    async _loadOpencodeModels(force = false) {
        if (this._ocModelsLoading || (this._ocModels && !force)) return;
        this._ocModelsLoading = true;
        this._ocModelsError = '';
        try {
            const result = await cheatingDaddy.listOpencodeModels();
            if (result?.success) {
                this._ocModels = result.models;
            } else {
                this._ocModelsError = result?.error || 'Could not list OpenCode models.';
            }
        } catch (error) {
            this._ocModelsError = error.message;
        } finally {
            this._ocModelsLoading = false;
        }
    }

    async _loadClaude() {
        await this._checkClaude();
        if (this._claudeAuth.state === 'signedIn') this._loadClaudeModels();
    }

    async _checkClaude(force = false) {
        this._claudeAuth = { state: 'checking' };
        try {
            const status = await cheatingDaddy.claude.status(force);
            if (status.loggedIn) {
                this._claudeAuth = { state: 'signedIn', email: status.email, plan: status.subscriptionType, method: status.authMethod };
            } else if (status.available === false) {
                this._claudeAuth = { state: 'error', message: status.error || 'Claude Code is not available.' };
            } else {
                this._claudeAuth = { state: 'signedOut' };
            }
        } catch (error) {
            this._claudeAuth = { state: 'error', message: error.message };
        }
    }

    async _loadClaudeModels() {
        try {
            const models = await cheatingDaddy.claude.models();
            if (!Array.isArray(models) || !models.length) return;
            this._claudeModels = models;

            // Older versions saved Claude Code's aliases ("sonnet", "default"): keep that choice, saved by model id
            const selected = findClaudeModel(models, this._claudeModel);
            if (selected && selected.value !== this._claudeModel) {
                await this._saveClaudeModel(selected.value);
            } else if (selected && selected.efforts.length && !selected.efforts.includes(this._claudeEffort)) {
                await this._saveClaudeEffort(selected.efforts.includes('medium') ? 'medium' : selected.efforts[0]);
            }
        } catch (error) {
            console.error('Could not list Claude models:', error);
        }
    }

    // Claude Code opens Anthropic's sign-in page; the account is stored by Claude Code, not by this app
    async _signInClaude() {
        if (this._claudeSigningIn) return;
        this._claudeSigningIn = true;
        this._claudeLoginUrl = '';
        try {
            const result = await cheatingDaddy.claude.login();
            if (result?.success) {
                await this._checkClaude();
                this._claudeModels = null;
                this._loadClaudeModels();
            } else {
                this._claudeAuth = { state: 'error', message: result?.error || 'Sign-in did not finish.' };
            }
        } finally {
            this._claudeSigningIn = false;
            this._claudeLoginUrl = '';
        }
    }

    async _signOutClaude() {
        const result = await cheatingDaddy.claude.logout();
        if (result.cancelled) return;
        if (!result.success) {
            this._claudeAuth = { state: 'error', message: result.error };
            return;
        }
        this._claudeModels = null;
        await this._checkClaude();
    }

    connectedCallback() {
        super.connectedCallback();
        document.addEventListener('keydown', this.boundKeydownHandler);
        window.require?.('electron').ipcRenderer.on('claude-login-url', this._onClaudeLoginUrl);
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        document.removeEventListener('keydown', this.boundKeydownHandler);
        window.require?.('electron').ipcRenderer.removeListener('claude-login-url', this._onClaudeLoginUrl);
        if (this._animId) cancelAnimationFrame(this._animId);
    }

    updated(changedProperties) {
        super.updated(changedProperties);
        if (changedProperties.has('_mode')) {
            // Stop old animation when switching modes
            if (this._animId) {
                cancelAnimationFrame(this._animId);
                this._animId = null;
            }
        }
    }

    _initButtonAurora() {
        const btn = this.shadowRoot.querySelector('.start-button');
        const aurora = this.shadowRoot.querySelector('canvas.btn-aurora');
        const dither = this.shadowRoot.querySelector('canvas.btn-dither');
        if (!aurora || !dither || !btn) return;

        // Mouse tracking
        this._mouseX = -1;
        this._mouseY = -1;
        btn.addEventListener('mousemove', e => {
            const rect = btn.getBoundingClientRect();
            this._mouseX = (e.clientX - rect.left) / rect.width;
            this._mouseY = (e.clientY - rect.top) / rect.height;
        });
        btn.addEventListener('mouseleave', () => {
            this._mouseX = -1;
            this._mouseY = -1;
        });

        // Dither
        const blockSize = 8;
        const cols = Math.ceil(aurora.offsetWidth / blockSize);
        const rows = Math.ceil(aurora.offsetHeight / blockSize);
        dither.width = cols;
        dither.height = rows;
        const dCtx = dither.getContext('2d');
        const img = dCtx.createImageData(cols, rows);
        for (let i = 0; i < img.data.length; i += 4) {
            const v = Math.random() > 0.5 ? 255 : 0;
            img.data[i] = v;
            img.data[i + 1] = v;
            img.data[i + 2] = v;
            img.data[i + 3] = 255;
        }
        dCtx.putImageData(img, 0, 0);

        // Aurora
        const ctx = aurora.getContext('2d');
        const scale = 0.4;
        aurora.width = Math.floor(aurora.offsetWidth * scale);
        aurora.height = Math.floor(aurora.offsetHeight * scale);

        const blobs = [
            { color: [120, 160, 230], x: 0.1, y: 0.3, vx: 0.25, vy: 0.2, phase: 0 },
            { color: [150, 120, 220], x: 0.8, y: 0.5, vx: -0.2, vy: 0.25, phase: 1.5 },
            { color: [200, 140, 210], x: 0.5, y: 0.6, vx: 0.18, vy: -0.22, phase: 3.0 },
            { color: [100, 190, 190], x: 0.3, y: 0.7, vx: 0.3, vy: 0.15, phase: 4.5 },
            { color: [220, 170, 130], x: 0.7, y: 0.4, vx: -0.22, vy: -0.25, phase: 6.0 },
        ];

        const draw = () => {
            this._time += 0.008;
            const w = aurora.width;
            const h = aurora.height;
            const maxDim = Math.max(w, h);

            ctx.fillStyle = '#f0f0f0';
            ctx.fillRect(0, 0, w, h);

            const hovering = this._mouseX >= 0;

            for (const blob of blobs) {
                const t = this._time;
                const cx = (blob.x + Math.sin(t * blob.vx + blob.phase) * 0.4) * w;
                const cy = (blob.y + Math.cos(t * blob.vy + blob.phase * 0.7) * 0.4) * h;
                const r = maxDim * 0.45;

                let boost = 1;
                if (hovering) {
                    const dx = cx / w - this._mouseX;
                    const dy = cy / h - this._mouseY;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    boost = 1 + 2.5 * Math.max(0, 1 - dist / 0.6);
                }

                const a0 = Math.min(1, 0.18 * boost);
                const a1 = Math.min(1, 0.08 * boost);
                const a2 = Math.min(1, 0.02 * boost);

                const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
                grad.addColorStop(0, `rgba(${blob.color[0]}, ${blob.color[1]}, ${blob.color[2]}, ${a0})`);
                grad.addColorStop(0.3, `rgba(${blob.color[0]}, ${blob.color[1]}, ${blob.color[2]}, ${a1})`);
                grad.addColorStop(0.6, `rgba(${blob.color[0]}, ${blob.color[1]}, ${blob.color[2]}, ${a2})`);
                grad.addColorStop(1, `rgba(${blob.color[0]}, ${blob.color[1]}, ${blob.color[2]}, 0)`);
                ctx.fillStyle = grad;
                ctx.fillRect(0, 0, w, h);
            }

            this._animId = requestAnimationFrame(draw);
        };

        draw();
    }

    _handleKeydown(e) {
        if (e.key === 'Escape' && this._showLocalHelp) {
            this._closeLocalHelp();
            return;
        }

        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
        if ((isMac ? e.metaKey : e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            this._handleStart();
        }
    }

    // ── Persistence ──

    async _saveMode(mode) {
        this._mode = mode;
        this._keyError = false;
        this.onClearStartError();
        await cheatingDaddy.storage.updatePreference('providerMode', mode);
        this.requestUpdate();
        this._loadModeDetails();
    }

    async _saveOpencodeModel(modelId) {
        this._ocModel = modelId;
        // Reasoning levels differ per model, so the choice goes back to the fastest
        this._ocVariant = '';
        this.onClearStartError();
        await cheatingDaddy.storage.updatePreference('opencodeModel', modelId);
        await cheatingDaddy.storage.updatePreference('opencodeVariant', '');
    }

    async _saveOpencodeVariant(variant) {
        this._ocVariant = variant;
        await cheatingDaddy.storage.updatePreference('opencodeVariant', variant);
    }

    _claudeModelList() {
        return this._claudeModels || CLAUDE_DEFAULT_MODELS;
    }

    async _saveClaudeModel(model) {
        this._claudeModel = model;
        this.onClearStartError();
        await cheatingDaddy.storage.updatePreference('claudeModel', model);
        // Keep the effort level if the new model has it, otherwise go back to medium
        const efforts = findClaudeModel(this._claudeModelList(), model)?.efforts || CLAUDE_EFFORTS;
        if (efforts.length && !efforts.includes(this._claudeEffort)) {
            await this._saveClaudeEffort(efforts.includes('medium') ? 'medium' : efforts[0]);
        }
    }

    async _saveClaudeEffort(effort) {
        this._claudeEffort = effort;
        await cheatingDaddy.storage.updatePreference('claudeEffort', effort);
    }

    async _saveLocalLlmModel(val) {
        this._localLlmModel = val;
        await cheatingDaddy.storage.updatePreference('localLlmModel', val);
        this.requestUpdate();
    }

    async _selectLocalLlmModel(value) {
        if (value === 'custom') {
            this._useCustomLocalLlmModel = true;
            this.requestUpdate();
            return;
        }

        this._useCustomLocalLlmModel = false;
        await this._saveLocalLlmModel(value);
    }

    async _saveWhisperModel(val) {
        this._whisperModel = val;
        await cheatingDaddy.storage.updatePreference('whisperModel', val);
        this.requestUpdate();
    }

    _handleProfileChange(e) {
        this.onProfileChange(e.target.value);
    }

    _openLocalHelp() {
        this._showLocalHelp = true;
    }

    _closeLocalHelp() {
        this._showLocalHelp = false;
    }

    _handleHelpDialogClick(e) {
        e.stopPropagation();
    }

    // ── Start ──

    // OpenCode and Claude are checked when the session starts; their problems come back as the start error
    _handleStart() {
        if (this.isInitializing || this.downloadProgress.active) return;
        if (this._mode === 'local' && !this._localLlmModel.trim()) return;

        this.onStart();
    }

    // ── Render helpers ──

    _renderStartButton() {
        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
        // Every mode prepares Whisper (and checks its service) before the session starts
        const isDownloading = this.downloadProgress.active;
        const percentage = this.downloadProgress.percentage;
        const hasPercentage = Number.isFinite(percentage);

        const cmdIcon = html`<svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
        >
            <path
                d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"
            />
        </svg>`;
        const ctrlIcon = html`<svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
        >
            <path d="M6 15l6-6 6 6" />
        </svg>`;
        const enterIcon = html`<svg
            xmlns="http://www.w3.org/2000/svg"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
            stroke-linecap="round"
            stroke-linejoin="round"
        >
            <path d="M9 10l-5 5 5 5" />
            <path d="M20 4v7a4 4 0 0 1-4 4H4" />
        </svg>`;

        return html`
            <button
                class="start-button ${this.isInitializing || isDownloading ? 'disabled' : ''}"
                ?disabled=${this.isInitializing || isDownloading}
                @click=${() => this._handleStart()}
            >
                <canvas class="btn-aurora"></canvas>
                <canvas class="btn-dither"></canvas>
                ${
                    isDownloading
                        ? html`<span
                              class="download-progress-fill ${hasPercentage ? '' : 'indeterminate'}"
                              style=${hasPercentage ? `width: ${percentage}%` : ''}
                          ></span>`
                        : ''
                }
                <span class="btn-label">
                    ${isDownloading ? (hasPercentage ? `${percentage}%` : 'Preparing...') : this.isInitializing ? 'Starting...' : 'Start Session'}
                    ${isDownloading || this.isInitializing ? '' : html`<span class="shortcut-hint">${isMac ? cmdIcon : ctrlIcon}${enterIcon}</span>`}
                </span>
            </button>
            ${
                isDownloading
                    ? html`
                          <div class="download-controls">
                              <span>${hasPercentage ? 'Downloading: ' : ''}${this.downloadProgress.label || 'Preparing local files'}</span>
                              <button class="download-cancel" @click=${() => this.onCancelDownload()}>Cancel</button>
                          </div>
                      `
                    : ''
            }
            ${
                this.startError
                    ? html`<div class="start-error" role="alert">
                          ${this.startError}
                          <button class="start-error-action" @click=${() => this.onCheckSetup?.()}>Check setup</button>
                      </div>`
                    : ''
            }
        `;
    }

    _renderDivider() {
        return html`
            <div class="divider">
                <div class="divider-line"></div>
                <span class="divider-text">or</span>
                <div class="divider-line"></div>
            </div>
        `;
    }

    _renderConfigChevron() {
        return html`
            <svg class="config-chevron" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="m5 7.5 5 5 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
        `;
    }

    _renderModeLinks() {
        const modes = [
            ['opencode', 'Use OpenCode'],
            ['claude', 'Use Claude'],
            ['codex', 'Use Codex'],
            ['local', 'Use local AI'],
        ];
        return html`
            <div class="mode-links">
                ${modes
                    .filter(([mode]) => mode !== this._mode)
                    .map(([mode, label]) => html`<button class="mode-link" @click=${() => this._saveMode(mode)}>${label}</button>`)}
                <button class="mode-link" @click=${() => this.onCheckSetup?.()}>Check setup</button>
            </div>
        `;
    }

    _renderTranscriptionSection() {
        return html`
            <details class="config-section">
                <summary class="config-summary">
                    <span class="config-summary-text">
                        <span class="config-summary-title">Transcription</span>
                        <span class="config-summary-description">Whisper speech-to-text, on this computer</span>
                    </span>
                    ${this._renderConfigChevron()}
                </summary>
                <div class="config-content">${this._renderWhisperSelect()}</div>
            </details>
        `;
    }

    // ── OpenCode mode ──

    _renderOpencodeModelSelect() {
        if (this._ocModelsLoading && !this._ocModels) {
            return html`<div class="provider-status">Loading the models in your OpenCode...</div>`;
        }
        if (this._ocModelsError && !this._ocModels) {
            return html`
                <div class="provider-status error">
                    <span>${this._ocModelsError}</span>
                    <button @click=${() => this._loadOpencodeModels(true)}>Try again</button>
                </div>
            `;
        }

        const models = this._ocModels || [];
        const savedIsListed = models.some(model => model.id === this._ocModel);
        const free = models.filter(model => model.free);
        const subscription = models.filter(model => !model.free);
        return html`
            <select @change=${e => this._saveOpencodeModel(e.target.value)}>
                ${savedIsListed ? '' : html`<option value=${this._ocModel} selected>${this._ocModel} (not offered by your OpenCode)</option>`}
                ${
                    free.length
                        ? html`<optgroup label="Free (limited use per OpenCode account)">
                              ${free.map(model => html`<option value=${model.id} ?selected=${model.id === this._ocModel}>${model.name}</option>`)}
                          </optgroup>`
                        : ''
                }
                ${
                    subscription.length
                        ? html`<optgroup label="OpenCode Go subscription">
                              ${subscription.map(model => html`<option value=${model.id} ?selected=${model.id === this._ocModel}>${model.name}</option>`)}
                          </optgroup>`
                        : ''
                }
            </select>
        `;
    }

    _renderOpencodeVariantSelect() {
        const model = (this._ocModels || []).find(entry => entry.id === this._ocModel);
        const variants = model?.variants || [];
        if (variants.length === 0) return '';

        return html`
            <div class="form-group">
                <label class="form-label">Reasoning</label>
                <select @change=${e => this._saveOpencodeVariant(e.target.value)}>
                    <option value="" ?selected=${!this._ocVariant}>Fastest (default)</option>
                    ${variants.map(variant => html`<option value=${variant} ?selected=${variant === this._ocVariant}>${variant}</option>`)}
                </select>
                <div class="form-hint">Higher levels think longer before answering.</div>
            </div>
        `;
    }

    _renderOpencodeMode() {
        return html`
            <div class="form-group">
                <label class="form-label">Model</label>
                ${this._renderOpencodeModelSelect()}
                <div class="form-hint">
                    Only models that can read screenshots are listed. Answers go through the OpenCode installed on this computer.
                    <span class="link" @click=${() => this.onExternalLink('https://opencode.ai/docs/')}>OpenCode docs</span>
                </div>
            </div>

            ${this._renderOpencodeVariantSelect()} ${this._renderTranscriptionSection()}

            <div class="config-note">
                With the OpenCode app installed, answers go through it on your OpenCode account; otherwise through the opencode command (sign in once
                with "opencode auth login"). Free models have a usage limit per account, and OpenCode says when it resets. Go models need an OpenCode
                Go subscription. Speech is transcribed in English.
            </div>

            ${this._renderStartButton()} ${this._renderDivider()} ${this._renderModeLinks()}
        `;
    }

    // ── Claude mode ──

    async _changeCodex(signIn) {
        if (this._codexBusy) return;
        this._codexBusy = true;
        this._accountError = '';
        try {
            const result = await (signIn ? cheatingDaddy.codexLogin() : cheatingDaddy.codexLogout());
            if (!result.cancelled) {
                if (!result.success) this._accountError = result.error;
                await this._loadCodex(true);
            }
        } catch {
            this._accountError = 'Account change failed. Try refreshing.';
        } finally {
            this._codexBusy = false;
        }
    }
    async _loadCodex(force = false) {
        if (!force) this._codexInfo = null;
        try {
            this._codexInfo = await cheatingDaddy.inspectCodex(force);
        } catch (e) {
            this._codexInfo = { error: e.message, models: [] };
        }
    }

    async _saveCodexModel(value) {
        const model = this._codexInfo.models.find(m => m.value === value);
        if (!model) return;
        this._codexModel = value;
        if (!model.efforts.includes(this._codexEffort)) {
            this._codexEffort = model.efforts.includes('medium') ? 'medium' : model.efforts[0];
            await cheatingDaddy.storage.updatePreference('codexEffort', this._codexEffort);
        }
        await cheatingDaddy.storage.updatePreference('codexModel', value);
    }

    _renderCodexMode() {
        const info = this._codexInfo;
        const selected = info?.models.find(m => m.value === this._codexModel);
        const valid = selected?.efforts.includes(this._codexEffort);
        return html` <div class="form-group">
                <label class="form-label">Codex workspace</label>
                <div class="provider-status">
                    <span
                        >${this._codexBusy ? 'Waiting for Codex…' : info ? (info.error ? (info.error.includes('codex login') ? 'Sign in with ChatGPT to use Codex.' : info.error) : [info.workspace, info.email].filter(Boolean).join(' · ')) : 'Checking Codex sign-in…'}</span
                    >
                    ${
                        info && !this._codexBusy
                            ? html`<button @click=${() => this._changeCodex(Boolean(info.error))}>
                                      ${info.error ? 'Sign in with ChatGPT' : 'Sign out'}
                                  </button>
                                  <button
                                      @click=${() => {
                                          this._accountError = '';
                                          this._loadCodex(true);
                                      }}
                                  >
                                      Refresh
                                  </button>`
                            : ''
                    }
                    ${this._accountError ? html`<span role="alert">${this._accountError}</span>` : ''}
                </div>
            </div>
            ${
                info && !info.error
                    ? html` <div class="form-group">
                              <label class="form-label">Model</label>
                              <select aria-label="Codex model" @change=${e => this._saveCodexModel(e.target.value)}>
                                  ${!selected ? html`<option disabled selected>Choose an available model</option>` : ''}
                                  ${info.models.map(m => html`<option value=${m.value} ?selected=${m === selected}>${m.label}</option>`)}
                              </select>
                          </div>
                          <div class="form-group">
                              <label class="form-label">Effort</label>
                              <select
                                  aria-label="Codex effort"
                                  ?disabled=${!selected}
                                  @change=${e => {
                                      this._codexEffort = e.target.value;
                                      cheatingDaddy.storage.updatePreference('codexEffort', this._codexEffort);
                                  }}
                              >
                                  ${!valid ? html`<option disabled selected>Choose effort</option>` : ''}
                                  ${selected?.efforts.map(v => html`<option value=${v} ?selected=${v === this._codexEffort}>${v === 'xhigh' ? 'Extra high' : v[0].toUpperCase() + v.slice(1)}</option>`)}
                              </select>
                          </div>`
                    : ''
            }
            ${this._renderTranscriptionSection()}
            <div class="config-note">
                Questions, transcripts and screenshots you send use your active Codex workspace and count toward its usage limits.
            </div>
            ${valid && !this._codexBusy ? this._renderStartButton() : ''} ${this._renderDivider()} ${this._renderModeLinks()}`;
    }

    _renderClaudeAccount() {
        const auth = this._claudeAuth || { state: 'idle' };

        if (this._claudeSigningIn) {
            return html`
                <div class="provider-status">
                    <span>Finish signing in on the Anthropic page in your browser...</span>
                    ${
                        this._claudeLoginUrl
                            ? html`<button @click=${() => this.onExternalLink(this._claudeLoginUrl)}>Open the page again</button>`
                            : ''
                    }
                </div>
            `;
        }
        if (auth.state === 'checking') {
            return html`<div class="provider-status">Checking your Claude sign-in...</div>`;
        }
        if (auth.state === 'signedIn') {
            // Claude Code reports the plan in lower case ("max", "pro")
            const plan = auth.plan ? ` (Claude ${auth.plan.charAt(0).toUpperCase()}${auth.plan.slice(1)})` : '';
            return html`
                <div class="provider-status ok">
                    <span>Signed in${auth.email ? ` as ${auth.email}` : ''}${plan}</span>
                    <button @click=${() => this._signOutClaude()}>Sign out</button>
                </div>
            `;
        }
        if (auth.state === 'error') {
            return html`
                <div class="provider-status error">
                    <span>${auth.message}</span>
                    <button @click=${() => this._checkClaude(true)}>Check again</button>
                </div>
            `;
        }
        return html`
            <div class="key-row">
                <span class="form-hint">Not signed in.</span>
                <button @click=${() => this._signInClaude()}>Sign in with Claude</button>
            </div>
        `;
    }

    _renderClaudeMode() {
        const models = this._claudeModelList();
        const selected = findClaudeModel(models, this._claudeModel);
        // A model Claude Code didn't describe gets every level; Claude Code checks the choice itself
        const efforts = selected ? selected.efforts : CLAUDE_EFFORTS;
        const unlistedNote = this._claudeModels ? ' (not listed by Claude Code)' : '';

        return html`
            <div class="form-group">
                <label class="form-label">Model</label>
                <select @change=${e => this._saveClaudeModel(e.target.value)}>
                    ${selected ? '' : html`<option value=${this._claudeModel} selected>${claudeModelName(this._claudeModel)}${unlistedNote}</option>`}
                    ${models.map(model => html`<option value=${model.value} ?selected=${model === selected}>${model.label}</option>`)}
                </select>
                ${selected?.description ? html`<div class="form-hint">${selected.description}</div>` : ''}
            </div>

            <div class="form-group">
                <label class="form-label">Effort</label>
                ${
                    efforts.length
                        ? html`<select @change=${e => this._saveClaudeEffort(e.target.value)}>
                                  ${efforts.map(
                                      effort =>
                                          html`<option value=${effort} ?selected=${effort === this._claudeEffort}>
                                              ${CLAUDE_EFFORT_LABELS[effort] || effort}
                                          </option>`
                                  )}
                              </select>
                              <div class="form-hint">How long Claude thinks before answering. Lower is faster.</div>`
                        : html`<div class="form-hint">This model has no effort setting.</div>`
                }
            </div>

            <div class="form-group">
                <label class="form-label">Claude account</label>
                ${this._renderClaudeAccount()}
                <div class="form-hint">
                    Uses your Claude subscription through Claude Code. You sign in on Anthropic's own page, and Claude Code keeps the login: this app
                    never sees it.
                </div>
            </div>

            ${this._renderTranscriptionSection()}

            <div class="config-note">Answers count toward your Claude plan's usage limits. Claude gets no tools: it only reads what you send it.</div>

            ${this._renderStartButton()} ${this._renderDivider()} ${this._renderModeLinks()}
        `;
    }

    _renderWhisperSelect() {
        return html`
            <div class="form-group">
                <div class="whisper-label-row">
                    <label class="form-label">Whisper Model</label>
                    ${this.whisperDownloading ? html`<div class="whisper-spinner"></div>` : ''}
                </div>
                <select .value=${this._whisperModel} @change=${e => this._saveWhisperModel(e.target.value)}>
                    <option value="tiny.en" ?selected=${this._whisperModel === 'tiny.en'}>Tiny English (75 MB, fastest)</option>
                    <option value="base.en" ?selected=${this._whisperModel === 'base.en'}>Base English (142 MB)</option>
                    <option value="small.en" ?selected=${this._whisperModel === 'small.en'}>Small English (466 MB, most accurate)</option>
                </select>
                <div class="form-hint">${this.whisperDownloading ? 'Downloading model...' : 'Downloaded automatically on first use'}</div>
            </div>
        `;
    }

    // ── Local AI mode ──

    _renderLocalMode() {
        return html`
            <details class="config-section">
                <summary class="config-summary">
                    <span class="config-summary-text">
                        <span class="config-summary-title">Language model</span>
                        <span class="config-summary-description">Local GGUF model</span>
                    </span>
                    ${this._renderConfigChevron()}
                </summary>
                <div class="config-content">
                    <div class="form-group">
                        <label class="form-label">Model</label>
                        <select
                            .value=${this._useCustomLocalLlmModel ? 'custom' : this._localLlmModel}
                            @change=${event => this._selectLocalLlmModel(event.target.value)}
                        >
                            ${LOCAL_LLM_PRESETS.map(preset => html`<option value=${preset.value}>${preset.label}</option>`)}
                            <option value="custom">Custom Hugging Face model or local GGUF…</option>
                        </select>
                        ${
                            this._useCustomLocalLlmModel
                                ? html`
                                      <input
                                          type="text"
                                          placeholder="owner/repository:quant or /absolute/model.gguf"
                                          .value=${this._localLlmModel}
                                          @input=${event => this._saveLocalLlmModel(event.target.value)}
                                      />
                                  `
                                : ''
                        }
                        <div class="form-hint">Sizes include the vision model. Q4 uses less memory; Q8 preserves more quality.</div>
                    </div>
                </div>
            </details>

            ${this._renderTranscriptionSection()} ${this._renderStartButton()} ${this._renderDivider()} ${this._renderModeLinks()}
        `;
    }

    // ── Main render ──

    render() {
        const helpIcon = html`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
            <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                <path d="M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0m9 5v.01" />
                <path d="M12 13.5a1.5 1.5 0 0 1 1-1.5a2.6 2.6 0 1 0-3-4" />
            </g>
        </svg>`;
        const closeIcon = html`<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
            <path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18 6L6 18M6 6l12 12" />
        </svg>`;

        return html`
            <div class="form-wrapper">
                ${
                    this._mode === 'local'
                        ? html`
                              <div class="title-row">
                                  <div class="page-title">Cheating Daddy <span class="mode-suffix">Local AI</span></div>
                                  <button class="help-btn" @click=${this._openLocalHelp} aria-label="Open Local AI help">${helpIcon}</button>
                              </div>
                          `
                        : html`
                              <div class="page-title">
                                  Cheating Daddy
                                  <span class="mode-suffix"
                                      >${this._mode === 'claude' ? 'Claude' : this._mode === 'codex' ? 'Codex' : 'OpenCode'}</span
                                  >
                              </div>
                          `
                }
                <div class="page-subtitle">
                    ${
                        {
                            opencode: 'Answers from OpenCode models, including free ones',
                            codex: 'Answers from your signed-in ChatGPT workspace',
                            claude: 'Answers from Claude with your Claude subscription',
                            local: 'Run models locally on your machine',
                        }[this._mode]
                    }
                </div>

                ${this._mode === 'opencode' ? this._renderOpencodeMode() : ''} ${this._mode === 'claude' ? this._renderClaudeMode() : ''}
                ${this._mode === 'codex' ? this._renderCodexMode() : ''} ${this._mode === 'local' ? this._renderLocalMode() : ''}
            </div>
            ${this._mode === 'local' && this._showLocalHelp ? this._renderLocalHelp(closeIcon) : ''}
        `;
    }

    _renderLocalHelp(closeIcon) {
        return html`
            <div class="help-dialog-backdrop" @click=${this._closeLocalHelp}>
                <section class="help-dialog" role="dialog" aria-modal="true" aria-labelledby="local-help-title" @click=${this._handleHelpDialogClick}>
                    <div class="help-dialog-header">
                        <div id="local-help-title" class="help-dialog-title">Local AI setup</div>
                        <button class="help-btn" @click=${this._closeLocalHelp} aria-label="Close Local AI help">${closeIcon}</button>
                    </div>

                    <div class="help-content">
                        <div class="help-section">
                            <div class="help-section-title">Native local AI</div>
                            <div class="help-section-text">
                                Cheating Daddy runs llama.cpp and whisper.cpp directly. Everything stays on your computer — no external AI service or
                                Ollama installation is required.
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Automatic setup</div>
                            <div class="help-section-text">
                                The correct native runners, selected Whisper model, and language model are downloaded and checksum-verified on first
                                use. They are stored in the Cheating Daddy config directory.
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Default model</div>
                            <div class="help-models">
                                <div class="help-model">
                                    <span class="help-model-name">Qwen3.5 4B Q4_K_M</span><span>About 2.7 GB — balanced local quality and speed</span>
                                </div>
                            </div>
                        </div>

                        <div class="help-section">
                            <div class="help-section-title">Whisper</div>
                            <div class="help-section-text">
                                The selected whisper.cpp model is downloaded automatically once and kept in the config directory.
                            </div>
                        </div>

                        <hr class="help-divider" />

                        <div class="help-section">
                            <div class="help-section-title">Computer hanging or slow?</div>
                            <div class="help-section-text">
                                Running models locally uses a lot of RAM and CPU. If your computer slows down or freezes, it's likely the LLM. Switch
                                to OpenCode or Claude to use a hosted model instead.
                            </div>
                        </div>

                        <button
                            class="help-cloud-btn"
                            @click=${() => {
                                this._closeLocalHelp();
                                this._saveMode('opencode');
                            }}
                        >
                            Switch to OpenCode
                        </button>
                    </div>
                </section>
            </div>
        `;
    }
}

customElements.define('main-view', MainView);
