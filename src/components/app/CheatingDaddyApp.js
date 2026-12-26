import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { MainView } from '../views/MainView.js';
import { CustomizeView } from '../views/CustomizeView.js';
import { HelpView } from '../views/HelpView.js';
import '../views/LimitsView.js';
import { HistoryView } from '../views/HistoryView.js';
import { AssistantView } from '../views/AssistantView.js';
import { OnboardingView } from '../views/OnboardingView.js';
import { AICustomizeView } from '../views/AICustomizeView.js';
import { FeedbackView } from '../views/FeedbackView.js';
import { SetupView } from '../views/SetupView.js';

export class CheatingDaddyApp extends LitElement {
    static styles = css`
        * {
            box-sizing: border-box;
            font-family: var(--font);
            margin: 0;
            padding: 0;
            cursor: default;
            user-select: none;
        }

        :host {
            display: block;
            width: 100%;
            height: 100%;
            overflow: hidden;
            color: var(--text-primary);
        }

        .app-shell,
        .fullscreen {
            position: relative;
            display: flex;
            height: 100%;
            overflow: hidden;
            border: 1px solid var(--frame-border);
            border-radius: 12px;
            isolation: isolate;
            background: var(--bg-app);
        }
        .app-shell.maximized {
            border-radius: 0;
            border: 0;
        }
        .fullscreen > * {
            flex: 1;
        }
        .top-drag-bar {
            position: absolute;
            inset: 0 0 auto;
            z-index: 10;
            display: flex;
            align-items: center;
            height: 38px;
            background: var(--title-bg);
            border-bottom: 1px solid var(--border);
            -webkit-app-region: drag;
        }
        .top-drag-bar:not(.hidden) ~ .content {
            padding-top: 38px;
        }
        .top-drag-bar.hidden {
            display: none;
        }
        .drag-region {
            flex: 1;
            height: 100%;
            padding-left: 16px;
            display: flex;
            align-items: center;
            gap: 9px;
            font-size: 12px;
            font-weight: 600;
        }
        .window-action {
            -webkit-app-region: no-drag;
            display: grid;
            place-items: center;
            background: transparent;
            color: var(--text-primary);
            width: 46px;
            height: 100%;
            border: 0;
            cursor: pointer;
        }
        .window-action:hover {
            background: var(--bg-hover);
        }
        .window-action.close:hover {
            background: #c42b1c;
            color: white;
        }
        button:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: -3px;
        }
        .live-bar {
            height: 50px;
            flex-shrink: 0;
            background: var(--title-bg);
            border-bottom: 1px solid var(--border);
        }

        .sidebar {
            width: var(--sidebar-width);
            min-width: var(--sidebar-width);
            background: var(--bg-surface);
            border-right: 1px solid var(--border);
            display: flex;
            flex-direction: column;
            padding: 54px 0 8px;
        }
        .sidebar.hidden {
            display: none;
        }
        @media (max-width: 900px) {
            .sidebar {
                width: 182px;
                min-width: 182px;
            }
            .sidebar-nav .nav-item {
                padding-inline: 8px;
            }
        }

        .sidebar-nav {
            min-height: 0;
            overflow-y: auto;
            flex: 1;
            display: flex;
            flex-direction: column;
            gap: var(--space-xs);
            padding: 0 var(--space-sm);
            -webkit-app-region: no-drag;
        }

        .nav-item {
            display: flex;
            align-items: center;
            gap: var(--space-sm);
            padding: var(--space-sm) var(--space-md);
            border-radius: var(--radius-md);
            color: var(--text-secondary);
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-medium);
            cursor: pointer;
            transition:
                color var(--transition),
                background var(--transition);
            border: none;
            background: none;
            width: 100%;
            text-align: left;
        }

        .nav-item:hover {
            color: var(--text-primary);
            background: var(--bg-hover);
        }

        .nav-item.active {
            color: var(--text-primary);
            background: var(--bg-elevated);
        }

        .nav-item svg {
            width: 20px;
            height: 20px;
            flex-shrink: 0;
        }

        .sidebar-footer {
            padding: var(--space-sm);
            margin-top: var(--space-sm);
            -webkit-app-region: no-drag;
        }

        .update-btn {
            display: flex;
            align-items: center;
            gap: var(--space-sm);
            width: 100%;
            padding: var(--space-sm) var(--space-md);
            border-radius: var(--radius-md);
            border: 1px solid rgba(239, 68, 68, 0.2);
            background: rgba(239, 68, 68, 0.08);
            color: var(--danger);
            font-size: var(--font-size-sm);
            font-weight: var(--font-weight-medium);
            cursor: pointer;
            text-align: left;
            transition:
                background var(--transition),
                border-color var(--transition);
            animation: update-wobble 5s ease-in-out infinite;
        }

        .update-btn:hover {
            background: rgba(239, 68, 68, 0.14);
            border-color: rgba(239, 68, 68, 0.35);
        }

        @keyframes update-wobble {
            0%,
            90%,
            100% {
                transform: rotate(0deg);
            }
            92% {
                transform: rotate(-2deg);
            }
            94% {
                transform: rotate(2deg);
            }
            96% {
                transform: rotate(-1.5deg);
            }
            98% {
                transform: rotate(1.5deg);
            }
        }

        .update-btn svg {
            width: 20px;
            height: 20px;
            flex-shrink: 0;
        }

        .version-text {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            padding: var(--space-xs) var(--space-md);
        }

        /* ── Main content area ── */

        .content {
            flex: 1;
            overflow: hidden;
            display: flex;
            flex-direction: column;
            background: var(--bg-app);
        }

        .capture-problems {
            display: flex;
            flex-direction: column;
            gap: var(--space-xs);
            padding: var(--space-sm) var(--space-md);
            background: rgba(212, 160, 23, 0.12);
            border-bottom: 1px solid rgba(212, 160, 23, 0.4);
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
            color: var(--text-primary);
        }

        .capture-problem {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: var(--space-sm);
        }

        .capture-problem span {
            user-select: text;
            cursor: text;
        }

        .capture-problem button {
            background: none;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
        }

        /* Live mode top bar */
        .live-bar {
            position: relative;
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 0 var(--space-md);
            gap: var(--space-md);
            -webkit-app-region: drag;
        }

        .live-bar button,
        .live-bar-text.clickable {
            -webkit-app-region: no-drag;
            cursor: pointer;
        }

        .live-switch {
            color: var(--text-primary);
            border: 1px solid var(--control-border);
            border-radius: 7px;
            background: var(--control-bg);
            padding: 6px 10px;
            font-size: 12px;
            white-space: nowrap;
        }

        .live-switch[aria-pressed='true'] {
            background: #193656;
            border-color: #4677ac;
            color: #d2e8ff;
        }

        .live-switch.auto[aria-pressed='true'] {
            background: #542b21;
            border-color: #d58262;
            color: #ffe1cf;
        }

        .live-switch:hover {
            filter: brightness(1.25);
        }

        .end-session {
            display: grid;
            place-items: center;
            width: 28px;
            height: 28px;
            border: 1px solid #713e40;
            border-radius: 7px;
            background: #392427;
        }

        .end-session::before {
            content: '';
            width: 10px;
            height: 10px;
            border-radius: 2px;
            background: #ff8585;
        }

        .answer-nav {
            display: flex;
            align-items: center;
            gap: 5px;
            flex-shrink: 0;
            white-space: nowrap;
            font-size: 12px;
        }

        .answer-nav button {
            height: 30px;
            padding: 0 9px;
            background: var(--control-bg);
            color: var(--text-primary);
            font-size: inherit;
            border-radius: 7px;
            border: 1px solid var(--control-border);
        }

        .answer-nav button:disabled {
            opacity: 0.46;
            cursor: default;
        }

        .answer-nav button:hover:not(:disabled),
        .end-session:hover {
            filter: brightness(1.25);
        }

        .answer-nav .jump-latest {
            background: #21426b;
            border-color: #5087c3;
            color: #e0efff;
            font-weight: 600;
        }

        .answer-nav .jump-latest.behind {
            background: #2563eb;
            color: white;
            border-color: #77a8ff;
        }

        .answer-count {
            color: var(--text-primary);
            font-variant-numeric: tabular-nums;
            text-align: center;
            min-width: 44px;
        }

        .live-bar-center {
            font-size: 13px;
            color: var(--text-primary);
            font-weight: var(--font-weight-medium);
            white-space: nowrap;
        }

        .live-bar-right {
            display: flex;
            flex: 1;
            min-width: 0;
            align-items: center;
            justify-content: flex-end;
            gap: 12px;
        }

        .live-status {
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .live-bar-text {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            font-family: var(--font-mono);
            white-space: nowrap;
        }

        .live-bar-text.clickable {
            cursor: pointer;
            transition: color var(--transition);
        }

        .live-bar-text.clickable:hover {
            color: var(--text-primary);
        }

        @media (max-width: 970px) {
            .live-bar-center {
                display: none;
            }
            .live-bar,
            .live-bar-right {
                gap: 7px;
            }
            .live-bar {
                padding: 0 9px;
            }
        }

        @media (max-width: 800px) {
            .answer-nav button,
            .live-switch {
                padding-inline: 6px;
            }
            .answer-nav .step-text {
                display: none;
            }
            .answer-nav .step {
                width: 29px;
                font-size: 16px;
            }
        }

        .live-bar-text {
            color: var(--text-secondary);
        }
        .live-bar-right > :not(.live-status),
        .end-session {
            flex-shrink: 0;
        }
        .live-bar-text.clickable {
            background: transparent;
            border: none;
            padding: 6px;
            font: inherit;
            font-size: 12px;
        }
        .capture-problems {
            max-height: 32%;
            overflow-y: auto;
            overflow-wrap: anywhere;
        }
        .compact-label {
            display: none;
        }
        @media (max-width: 900px) {
            .full-label {
                display: none;
            }
            .compact-label {
                display: inline;
            }
            .live-bar-right {
                gap: 5px;
            }
        }
        /* Content inner */
        .content-inner {
            flex: 1;
            overflow-y: auto;
            overflow-x: hidden;
        }

        .content-inner > main-view {
            padding: var(--space-lg);
        }
        .content-inner.live {
            overflow: hidden;
            display: flex;
            flex-direction: column;
        }

        /* Onboarding fills everything */
        .fullscreen {
            position: fixed;
            inset: 0;
            z-index: 100;
            background: var(--bg-app);
        }

        ::-webkit-scrollbar {
            width: 6px;
            height: 6px;
        }

        ::-webkit-scrollbar-track {
            background: transparent;
        }

        ::-webkit-scrollbar-thumb {
            background: var(--scroll-thumb);
            border-radius: 3px;
        }

        ::-webkit-scrollbar-thumb:hover {
            background: var(--text-secondary);
        }
    `;

    static properties = {
        currentView: { type: String },
        statusText: { type: String },
        startTime: { type: Number },
        isRecording: { type: Boolean },
        sessionActive: { type: Boolean },
        selectedProfile: { type: String },
        responses: { type: Array },
        responseQuestions: { type: Array },
        currentResponseIndex: { type: Number },
        selectedImageQuality: { type: String },
        layoutMode: { type: String },
        _viewInstances: { type: Object, state: true },
        _isClickThrough: { state: true },
        _autoScreenshots: { state: true },
        _awaitingNewResponse: { state: true },
        shouldAnimateResponse: { type: Boolean },
        _storageLoaded: { state: true },
        _whisperDownloading: { state: true },
        _localAiDownloadProgress: { state: true },
        _maximized: { state: true },
        _starting: { state: true },
        _startError: { state: true },
        _captureProblems: { state: true },
    };

    constructor() {
        super();
        this.currentView = 'main';
        this.statusText = '';
        this.startTime = null;
        this.isRecording = false;
        this.sessionActive = false;
        this.selectedProfile = 'interview';
        this.selectedImageQuality = 'medium';
        this.layoutMode = 'normal';
        this.responses = [];
        this.responseQuestions = []; // per answer, what it responds to ("Heard: ..."), or ''
        this.currentResponseIndex = -1;
        this._viewInstances = new Map();
        this._isClickThrough = false;
        this._autoScreenshots = false;
        this._awaitingNewResponse = false;
        this._currentResponseIsComplete = true;
        this.shouldAnimateResponse = false;
        this._storageLoaded = false;
        this._timerInterval = null;
        this._whisperDownloading = false;
        this._localAiDownloadProgress = { active: false, label: '', percentage: null };
        this._starting = false;
        this._startError = '';
        this._captureProblems = {};
        this._localVersion = '';

        this._loadFromStorage();
        this._loadVersion();
    }

    // This build is maintained separately from the original project, so it does not check that project for updates
    async _loadVersion() {
        try {
            this._localVersion = await cheatingDaddy.getVersion();
            this.requestUpdate();
        } catch (e) {
            // The version label is cosmetic
        }
    }

    async _loadFromStorage() {
        try {
            const [config, prefs] = await Promise.all([cheatingDaddy.storage.getConfig(), cheatingDaddy.storage.getPreferences()]);

            this.currentView = config.onboarded ? 'main' : 'onboarding';
            this.selectedProfile = prefs.selectedProfile || 'interview';
            this.selectedImageQuality = prefs.selectedImageQuality || 'medium';
            this.layoutMode = config.layout || 'normal';

            this._storageLoaded = true;
            this.requestUpdate();
        } catch (error) {
            console.error('Error loading from storage:', error);
            this._storageLoaded = true;
            this.requestUpdate();
        }
    }

    connectedCallback() {
        super.connectedCallback();

        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            ipcRenderer.on('window-maximized', (_, value) => {
                this._maximized = value;
            });
            ipcRenderer.on('new-response', (_, response) => this.addNewResponse(response));
            ipcRenderer.on('update-response', (_, response) => this.updateCurrentResponse(response));
            ipcRenderer.on('update-status', (_, status) => this.setStatus(status));
            ipcRenderer.on('window-bar-click', (_, x, y) => {
                const control = this.shadowRoot.elementFromPoint(x, y)?.closest('.top-drag-bar button, .live-bar button, .live-bar .clickable');
                control?.click();
            });
            ipcRenderer.on('click-through-toggled', (_, isEnabled) => {
                this._isClickThrough = isEnabled;
            });
            ipcRenderer.on('reconnect-failed', (_, data) => this.addNewResponse(data.message));
            ipcRenderer.on('whisper-downloading', (_, downloading) => {
                this._whisperDownloading = downloading;
            });
            ipcRenderer.on('local-ai-download-progress', (_, progress) => {
                this._localAiDownloadProgress = progress;
            });
            ipcRenderer.on('session-start-error', (_, message) => {
                this._startError = message;
            });
            ipcRenderer.on('capture-problem', (_, { source, message }) => this.setCaptureProblem(source, message));
            ipcRenderer.on('capture-problem-cleared', (_, { source }) => this.setCaptureProblem(source, ''));
        }
    }

    setCaptureProblem(source, message) {
        this._captureProblems = { ...this._captureProblems, [source]: message };
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        if (this._autoScreenshots) this.toggleAutoScreenshots();
        this._stopTimer();
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            ipcRenderer.removeAllListeners('window-maximized');
            ipcRenderer.removeAllListeners('new-response');
            ipcRenderer.removeAllListeners('update-response');
            ipcRenderer.removeAllListeners('update-status');
            ipcRenderer.removeAllListeners('window-bar-click');
            ipcRenderer.removeAllListeners('click-through-toggled');
            ipcRenderer.removeAllListeners('reconnect-failed');
            ipcRenderer.removeAllListeners('whisper-downloading');
            ipcRenderer.removeAllListeners('local-ai-download-progress');
            ipcRenderer.removeAllListeners('session-start-error');
            ipcRenderer.removeAllListeners('capture-problem');
            ipcRenderer.removeAllListeners('capture-problem-cleared');
        }
    }

    // ── Timer ──

    _startTimer() {
        this._stopTimer();
        if (this.startTime) {
            this._timerInterval = setInterval(() => {
                const elapsed = this.shadowRoot.querySelector('.live-elapsed');
                if (elapsed) elapsed.textContent = this.getElapsedTime();
            }, 1000);
        }
    }

    _stopTimer() {
        if (this._timerInterval) {
            clearInterval(this._timerInterval);
            this._timerInterval = null;
        }
    }

    getElapsedTime() {
        if (!this.startTime) return '0:00';
        const elapsed = Math.floor((Date.now() - this.startTime) / 1000);
        const h = Math.floor(elapsed / 3600);
        const m = Math.floor((elapsed % 3600) / 60);
        const s = elapsed % 60;
        const pad = n => String(n).padStart(2, '0');
        if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
        return `${m}:${pad(s)}`;
    }

    // ── Status & Responses ──

    setStatus(text) {
        this.statusText = text;
        if (text.includes('Ready') || text.includes('Listening') || text.includes('Error')) {
            this._currentResponseIsComplete = true;
        }
    }

    // response: the answer's text, or { text, question } when the main process says what it responds to
    addNewResponse(response) {
        const isObject = response !== null && typeof response === 'object';
        const text = isObject ? String(response.text ?? '') : response;
        const question = isObject && typeof response.question === 'string' ? response.question : '';
        const wasOnLatest = this.currentResponseIndex === this.responses.length - 1;
        this.responses = [...this.responses, text];
        this.responseQuestions = [...this.responseQuestions, question];
        if (wasOnLatest || this.currentResponseIndex === -1) {
            this.currentResponseIndex = this.responses.length - 1;
        }
        this._awaitingNewResponse = false;
        this.requestUpdate();
    }

    updateCurrentResponse(response) {
        if (this.responses.length > 0) {
            if (this.responses.at(-1) === response) return;
            this.responses = this.responses.with(-1, response);
        } else {
            this.addNewResponse(response);
        }
        this.requestUpdate();
    }

    // ── Navigation ──

    navigate(view, sessionId = null) {
        if (this._starting || this.sessionActive) return;
        this._historyId = sessionId;
        this.currentView = view;
        this.requestUpdate();
    }

    async handleClose() {
        if (this.currentView === 'assistant') {
            if (this._closing) return;
            this._closing = true;
            this._autoScreenshots = false;
            cheatingDaddy.stopCapture();
            try {
                const result = await window.require('electron').ipcRenderer.invoke('close-session');
                if (!result.success) throw Error(result.error);
            } catch (error) {
                this._startError = 'Unable to close the session cleanly. Restart the app. ' + error.message;
            } finally {
                this._closing = false;
                this._captureProblems = {};
                this.sessionActive = false;
                this.statusText = '';
                this._stopTimer();
                this.currentView = 'main';
            }
        } else {
            if (window.require) {
                const { ipcRenderer } = window.require('electron');
                await ipcRenderer.invoke('quit-application');
            }
        }
    }

    async _toggleMaximize() {
        await window.require('electron').ipcRenderer.invoke('window-toggle-maximize');
    }

    async _handleMinimize() {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('window-minimize');
        }
    }

    async handleHideToggle() {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('toggle-window-visibility');
        }
    }

    // ── Session start ──

    async handleStart() {
        // The button and Cmd+Enter can both fire while a session is still starting
        if (this._starting || this.sessionActive || this.currentView !== 'main') return;
        this._starting = true;
        this._startError = '';
        this._captureProblems = {};

        try {
            await this._startSession();
        } catch (error) {
            this._startError = error.message || 'Could not start the session.';
        } finally {
            this._starting = false;
        }
    }

    async _startSession() {
        const prefs = await cheatingDaddy.storage.getPreferences();

        // The reason for a failure arrives as 'session-start-error' and is shown on the main view
        const initializers = {
            local: () => cheatingDaddy.initializeLocal(this.selectedProfile, prefs),
            codex: () => cheatingDaddy.initializeCodex(this.selectedProfile, prefs),
            claude: () => cheatingDaddy.initializeClaude(this.selectedProfile, prefs),
            opencode: () => cheatingDaddy.initializeOpencode(this.selectedProfile, prefs),
        };
        const started = await (initializers[prefs.providerMode] || initializers.opencode)();
        if (!started) return;

        cheatingDaddy.startCapture(this.selectedImageQuality, prefs.audioMode);
        this.responses = [];
        this.responseQuestions = [];
        this.currentResponseIndex = -1;
        this.startTime = Date.now();
        this.sessionActive = true;
        this.currentView = 'assistant';
        this._startTimer();
    }

    async handleCancelLocalDownload() {
        await cheatingDaddy.cancelLocalInitialization();
    }

    // ── Settings handlers ──

    async handleProfileChange(profile) {
        this.selectedProfile = profile;
        await cheatingDaddy.storage.updatePreference('selectedProfile', profile);
    }

    async handleImageQualityChange(quality) {
        this.selectedImageQuality = quality;
        await cheatingDaddy.storage.updatePreference('selectedImageQuality', quality);
    }

    async handleLayoutModeChange(layoutMode) {
        this.layoutMode = layoutMode;
        await cheatingDaddy.storage.updateConfig('layout', layoutMode);
        this.requestUpdate();
    }

    async handleExternalLinkClick(url) {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('open-external', url);
        }
    }

    async handleSendText(message) {
        this.setCaptureProblem('message', '');
        const result = await window.cheatingDaddy.sendTextMessage(message);
        if (!result.success && this.sessionActive) this.setCaptureProblem('message', 'Could not send message: ' + result.error);
        return result.success;
    }

    handleResponseIndexChanged(e) {
        this.currentResponseIndex = e.detail.index;
        this.shouldAnimateResponse = false;
        this.requestUpdate();
    }

    handleOnboardingComplete() {
        this.currentView = 'main';
    }

    updated(changedProperties) {
        super.updated(changedProperties);

        if (changedProperties.has('currentView') && window.require) {
            const { ipcRenderer } = window.require('electron');
            if (!this._isLiveMode() && this._autoScreenshots) this.toggleAutoScreenshots();
            this.shadowRoot.querySelector('.content-inner')?.scrollTo({ top: 0, behavior: 'instant' });
            ipcRenderer.send('view-changed', this.currentView);
        }
    }

    // ── Helpers ──

    _isLiveMode() {
        return this.currentView === 'assistant';
    }

    // ── Render ──

    renderCurrentView() {
        switch (this.currentView) {
            case 'onboarding':
                return html`
                    <onboarding-view .onComplete=${() => this.handleOnboardingComplete()} .onClose=${() => this.handleClose()}></onboarding-view>
                `;

            case 'main':
                return html`
                    <main-view
                        .selectedProfile=${this.selectedProfile}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onStart=${() => this.handleStart()}
                        .onExternalLink=${url => this.handleExternalLinkClick(url)}
                        .whisperDownloading=${this._whisperDownloading}
                        .downloadProgress=${this._localAiDownloadProgress}
                        .onCancelDownload=${() => this.handleCancelLocalDownload()}
                        .isInitializing=${this._starting}
                        .startError=${this._startError}
                        .onCheckSetup=${() => this.navigate('setup')}
                        .onClearStartError=${() => {
                            this._startError = '';
                        }}
                    ></main-view>
                `;

            case 'ai-customize':
                return html`
                    <ai-customize-view
                        .selectedProfile=${this.selectedProfile}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                    ></ai-customize-view>
                `;

            case 'customize':
                return html`
                    <customize-view
                        .selectedProfile=${this.selectedProfile}
                        .selectedImageQuality=${this.selectedImageQuality}
                        .layoutMode=${this.layoutMode}
                        .onProfileChange=${p => this.handleProfileChange(p)}
                        .onImageQualityChange=${q => this.handleImageQualityChange(q)}
                        .onLayoutModeChange=${lm => this.handleLayoutModeChange(lm)}
                    ></customize-view>
                `;

            case 'feedback':
                return html`<feedback-view></feedback-view>`;

            case 'help':
                return html`<help-view .onExternalLinkClick=${url => this.handleExternalLinkClick(url)}></help-view>`;

            case 'limits':
                return html`<limits-view .onExternalLink=${url => this.handleExternalLinkClick(url)}></limits-view>`;
            case 'usage':
                return html`<usage-view .onOpen=${id => this.navigate('history', id)}></usage-view>`;
            case 'history':
                return html`<history-view .firstId=${this._historyId}></history-view>`;

            case 'setup':
                return html`
                    <setup-view .onExternalLink=${url => this.handleExternalLinkClick(url)} .onGoHome=${() => this.navigate('main')}></setup-view>
                `;

            case 'assistant':
                return html`
                    <assistant-view
                        .responses=${this.responses}
                        .responseQuestions=${this.responseQuestions}
                        .currentResponseIndex=${this.currentResponseIndex}
                        .selectedProfile=${this.selectedProfile}
                        .onSendText=${msg => this.handleSendText(msg)}
                        .shouldAnimateResponse=${this.shouldAnimateResponse}
                        @response-index-changed=${this.handleResponseIndexChanged}
                        @response-animation-complete=${() => {
                            this.shouldAnimateResponse = false;
                            this._currentResponseIsComplete = true;
                            this.requestUpdate();
                        }}
                    ></assistant-view>
                `;

            default:
                return html`<div>Unknown view: ${this.currentView}</div>`;
        }
    }

    renderSidebar() {
        if (this._isLiveMode()) return '';
        const items = [
            {
                id: 'main',
                label: 'Home',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="m19 8.71l-5.333-4.148a2.666 2.666 0 0 0-3.274 0L5.059 8.71a2.67 2.67 0 0 0-1.029 2.105v7.2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7.2c0-.823-.38-1.6-1.03-2.105"
                        />
                        <path d="M16 15c-2.21 1.333-5.792 1.333-8 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'ai-customize',
                label: 'AI Customization',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <path
                        fill="none"
                        stroke="currentColor"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M13 3v7h6l-8 11v-7H5z"
                    />
                </svg>`,
            },
            {
                id: 'limits',
                label: 'Limits',
                icon: html`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M4 19V12M10 19V5M16 19V9M22 19V3" />
                </svg>`,
            },
            {
                id: 'usage',
                label: 'Usage',
                icon: html`<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">
                    <path d="M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8z" />
                </svg>`,
            },
            {
                id: 'history',
                label: 'History',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="M10 20.777a9 9 0 0 1-2.48-.969M14 3.223a9.003 9.003 0 0 1 0 17.554m-9.421-3.684a9 9 0 0 1-1.227-2.592M3.124 10.5c.16-.95.468-1.85.9-2.675l.169-.305m2.714-2.941A9 9 0 0 1 10 3.223"
                        />
                        <path d="M12 8v4l3 3" />
                    </g>
                </svg>`,
            },
            {
                id: 'customize',
                label: 'Settings',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path
                            d="M19.875 6.27A2.23 2.23 0 0 1 21 8.218v7.284c0 .809-.443 1.555-1.158 1.948l-6.75 4.27a2.27 2.27 0 0 1-2.184 0l-6.75-4.27A2.23 2.23 0 0 1 3 15.502V8.217c0-.809.443-1.554 1.158-1.947l6.75-3.98a2.33 2.33 0 0 1 2.25 0l6.75 3.98z"
                        />
                        <path d="M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'setup',
                label: 'Check setup',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path d="M12 3c7.2 0 9 1.8 9 9s-1.8 9-9 9s-9-1.8-9-9s1.8-9 9-9" />
                        <path d="m9 12l2 2l4-4" />
                    </g>
                </svg>`,
            },
            {
                id: 'feedback',
                label: 'Feedback',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path d="M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-5l-5 3v-3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3zM9.5 9h.01m4.99 0h.01" />
                        <path d="M9.5 13a3.5 3.5 0 0 0 5 0" />
                    </g>
                </svg>`,
            },
            {
                id: 'help',
                label: 'Help',
                icon: html`<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2">
                        <path d="M12 3c7.2 0 9 1.8 9 9s-1.8 9-9 9s-9-1.8-9-9s1.8-9 9-9m0 13v.01" />
                        <path d="M12 13a2 2 0 0 0 .914-3.782a1.98 1.98 0 0 0-2.414.483" />
                    </g>
                </svg>`,
            },
        ];

        return html`
            <div class="sidebar ${this._isLiveMode() ? 'hidden' : ''}">
                <nav class="sidebar-nav">
                    ${items.map(
                        item => html`
                            <button
                                ?disabled=${this._starting}
                                class="nav-item ${this.currentView === item.id ? 'active' : ''}"
                                @click=${() => this.navigate(item.id)}
                                title=${item.label}
                            >
                                ${item.icon} ${item.label}
                            </button>
                        `
                    )}
                </nav>
                <div class="sidebar-footer">
                    <div class="version-text">v${this._localVersion}</div>
                </div>
            </div>
        `;
    }

    toggleAutoScreenshots() {
        this._autoScreenshots = this._isLiveMode() && !this._autoScreenshots;
        this.setCaptureProblem('auto', '');
        if (this._autoScreenshots) cheatingDaddy.autoScreenshots.start();
        else cheatingDaddy.autoScreenshots.stop();
    }

    autoScreenshotsStopped(message) {
        this._autoScreenshots = false;
        this.setCaptureProblem('auto', 'Auto screenshots stopped. ' + message);
    }

    renderLiveBar() {
        if (!this._isLiveMode()) return '';

        const profileLabels = {
            interview: 'Interview',
            sales: 'Sales Call',
            meeting: 'Meeting',
            presentation: 'Presentation',
            negotiation: 'Negotiation',
            exam: 'Exam',
        };

        return html`
            <div class="live-bar">
                <button class="end-session" @click=${this.handleClose} title="End session" aria-label="End session"></button>
                <div class="live-bar-center">${profileLabels[this.selectedProfile] || 'Session'}</div>
                <nav class="answer-nav" aria-label="Interview answers">
                    <button
                        class="step previous-answer"
                        title="Previous answer"
                        aria-label="Previous answer"
                        ?disabled=${this.currentResponseIndex <= 0}
                        @click=${() => this.shadowRoot.querySelector('assistant-view')?.navigateToPreviousResponse()}
                    >
                        ←<span class="step-text"> Previous</span>
                    </button>
                    <span class="answer-count" aria-live="polite">${this.currentResponseIndex + 1} / ${this.responses.length}</span>
                    <button
                        class="step next-answer"
                        title="Next answer"
                        aria-label="Next answer"
                        ?disabled=${this.currentResponseIndex >= this.responses.length - 1}
                        @click=${() => this.shadowRoot.querySelector('assistant-view')?.navigateToNextResponse()}
                    >
                        <span class="step-text">Next </span>→
                    </button>
                    <button
                        class="jump-latest ${this.currentResponseIndex < this.responses.length - 1 ? 'behind' : ''}"
                        ?disabled=${!this.responses.length}
                        @click=${() => this.shadowRoot.querySelector('assistant-view')?.jumpToLatest()}
                    >
                        <span class="full-label">Jump to latest ↓</span><span class="compact-label">Latest ↓</span>
                    </button>
                </nav>
                <div class="live-bar-right">
                    ${this.statusText ? html`<span class="live-bar-text live-status" title=${this.statusText}>${this.statusText}</span>` : ''}
                    <span class="live-bar-text live-elapsed" .textContent=${this.getElapsedTime()}></span>
                    <button
                        class="live-switch"
                        aria-pressed=${String(this._isClickThrough)}
                        title="Pass clicks below this bar to the window behind"
                        @click=${() => window.require('electron').ipcRenderer.send('toggle-click-through')}
                    >
                        Click-through ${this._isClickThrough ? 'on' : 'off'}
                    </button>
                    <button
                        class="live-switch auto"
                        aria-pressed=${String(this._autoScreenshots)}
                        title="Check every 5 seconds and send changed screens to the selected model when idle"
                        @click=${this.toggleAutoScreenshots}
                    >
                        <span class="full-label">${this._autoScreenshots ? '● Auto screen · 5s' : 'Auto screenshots · Off'}</span
                        ><span class="compact-label">${this._autoScreenshots ? 'Auto · 5s' : 'Auto · Off'}</span>
                    </button>
                    <button class="live-bar-text clickable" @click=${this.handleHideToggle}>Hide</button>
                </div>
            </div>
        `;
    }

    renderCaptureProblems() {
        const problems = Object.entries(this._captureProblems).filter(([, message]) => message);
        if (!this._isLiveMode() || problems.length === 0) return '';

        return html`
            <div class="capture-problems" role="alert">
                ${problems.map(
                    ([source, message]) => html`
                        <div class="capture-problem">
                            <span>${message}</span>
                            <button @click=${() => this.setCaptureProblem(source, '')} title="Dismiss">✕</button>
                        </div>
                    `
                )}
            </div>
        `;
    }

    render() {
        if (!this._storageLoaded) return html`<div class="fullscreen"></div>`;
        // Onboarding is fullscreen, no sidebar
        if (this.currentView === 'onboarding') {
            return html`<div class="fullscreen">
                ${this.renderCurrentView()}
                <div class="top-drag-bar">
                    <div class="drag-region">Cheating Daddy</div>
                    <button class="window-action close" title="Close" aria-label="Close" @click=${this.handleClose}>✕</button>
                </div>
            </div>`;
        }

        const isLive = this._isLiveMode();

        return html`
            <div class="app-shell ${this._maximized ? 'maximized' : ''}">
                <div class="top-drag-bar ${isLive ? 'hidden' : ''}">
                    <div class="drag-region">Cheating Daddy</div>
                    <button class="window-action" @click=${this._handleMinimize} title="Minimize to tray" aria-label="Minimize to tray">
                        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1 6.5h10" stroke="currentColor" /></svg>
                    </button>
                    <button
                        class="window-action"
                        @click=${this._toggleMaximize}
                        title=${this._maximized ? 'Restore' : 'Maximize'}
                        aria-label=${this._maximized ? 'Restore' : 'Maximize'}
                    >
                        <svg width="12" height="12" viewBox="0 0 12 12">
                            <path
                                d=${this._maximized ? 'M3.5 3.5v-2h7v7h-2 M1.5 3.5h7v7h-7Z' : 'M1.5 1.5h9v9h-9Z'}
                                fill="none"
                                stroke="currentColor"
                            />
                        </svg>
                    </button>
                    <button class="window-action close" @click=${this.handleClose} title="Close" aria-label="Close">
                        <svg width="12" height="12" viewBox="0 0 12 12"><path d="M1 1l10 10M1 11L11 1" stroke="currentColor" /></svg>
                    </button>
                </div>
                ${this.renderSidebar()}
                <div class="content">
                    ${isLive ? this.renderLiveBar() : ''} ${this.renderCaptureProblems()}
                    <div class="content-inner ${isLive ? 'live' : ''}">${this.renderCurrentView()}</div>
                </div>
            </div>
        `;
    }
}

customElements.define('cheating-daddy-app', CheatingDaddyApp);
