import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';

const STATUS_LABELS = { ok: 'OK', warning: 'Check', error: 'Fix', info: 'Info' };

// Checks what a session needs (permissions, speech to text, the service that answers) and offers a fix for each
// problem. The checks themselves run in the main process: see utils/setup-check.js.
export class SetupView extends LitElement {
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
            padding: var(--space-xl) var(--space-lg);
            overflow-y: auto;
        }

        /* Centred in the window like Home; auto margins (not justify-content) keep the top reachable when it scrolls */
        .wrapper {
            width: 100%;
            max-width: 480px;
            margin: auto 0;
            display: flex;
            flex-direction: column;
            gap: var(--space-md);
        }

        .header {
            text-align: center;
        }

        .page-title {
            font-size: var(--font-size-xl);
            font-weight: var(--font-weight-semibold);
            color: var(--text-primary);
        }

        .page-subtitle {
            font-size: var(--font-size-sm);
            color: var(--text-muted);
            line-height: var(--line-height);
        }

        .checks {
            display: flex;
            flex-direction: column;
            gap: var(--space-sm);
        }

        .check {
            display: flex;
            align-items: flex-start;
            gap: var(--space-sm);
            padding: 10px 12px;
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            background: var(--bg-surface);
        }

        .badge {
            flex: none;
            min-width: 44px;
            padding: 2px 6px;
            border-radius: var(--radius-sm);
            font-size: var(--font-size-xs);
            font-weight: var(--font-weight-semibold);
            text-align: center;
            color: var(--text-secondary);
            background: rgba(128, 128, 128, 0.14);
        }

        .ok .badge {
            color: var(--success, #22c55e);
            background: rgba(34, 197, 94, 0.14);
        }

        .warning .badge {
            color: var(--warning, #f59e0b);
            background: rgba(245, 158, 11, 0.14);
        }

        .error .badge {
            color: var(--danger, #ef4444);
            background: rgba(239, 68, 68, 0.14);
        }

        .check-text {
            flex: 1;
            min-width: 0;
        }

        .check-title {
            font-size: var(--font-size-sm);
            color: var(--text-primary);
        }

        .check-detail {
            margin-top: 2px;
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
            color: var(--text-secondary);
            user-select: text;
            cursor: text;
        }

        button {
            flex: none;
            padding: 5px 10px;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            background: none;
            color: var(--text-primary);
            font-size: var(--font-size-xs);
            cursor: pointer;
            transition: background var(--transition);
        }

        button:hover:not(:disabled) {
            background: rgba(128, 128, 128, 0.14);
        }

        button:disabled {
            opacity: 0.6;
            cursor: default;
        }

        .check button {
            align-self: center;
        }

        .run-again {
            align-self: center;
        }

        .note {
            text-align: center;
            font-size: var(--font-size-xs);
            line-height: var(--line-height);
            color: var(--text-secondary);
        }
    `;

    static properties = {
        onExternalLink: { type: Function },
        onGoHome: { type: Function },
        _basics: { state: true },
        _answers: { state: true },
        _running: { state: true },
        _signingIn: { state: true },
    };

    constructor() {
        super();
        this.onExternalLink = () => {};
        this.onGoHome = () => {};
        this._basics = null;
        this._answers = null;
        this._running = false;
        this._signingIn = false;
    }

    connectedCallback() {
        super.connectedCallback();
        this._run();
    }

    disconnectedCallback() {
        this._probe?.abort();
        super.disconnectedCallback();
    }
    async _run() {
        if (this._running) return;
        this._running = true;
        this._probe = new AbortController();
        this._basics = null;
        this._answers = null;
        const failed = error => [{ id: 'failed', title: 'Check failed', status: 'error', detail: error?.message || String(error) }];
        // Permissions and speech come back at once; the answering service can take a few seconds
        await Promise.all([
            cheatingDaddy.setup.check('basics', this._probe.signal).then(
                rows => (this._basics = rows),
                error => (this._basics = failed(error))
            ),
            cheatingDaddy.setup.check('answers').then(
                rows => (this._answers = rows),
                error => (this._answers = failed(error))
            ),
        ]);
        this._running = false;
    }

    async _act(action) {
        switch (action.type) {
            case 'open-settings':
                await cheatingDaddy.setup.openSettings(action.value);
                break;
            case 'ask-microphone':
                await cheatingDaddy.setup.askMicrophone();
                this._run();
                break;
            case 'claude-login':
                if (this._signingIn) return;
                this._signingIn = true;
                try {
                    await cheatingDaddy.claude.login();
                } finally {
                    this._signingIn = false;
                    this._run();
                }
                break;
            case 'link':
                this.onExternalLink(action.value);
                break;
            case 'home':
                this.onGoHome();
                break;
        }
    }

    _renderAction(action) {
        if (!action) return '';
        const signingIn = action.type === 'claude-login' && this._signingIn;
        return html`<button ?disabled=${signingIn} @click=${() => this._act(action)}>${signingIn ? 'Signing in...' : action.label}</button>`;
    }

    _renderRow(row) {
        return html`
            <div class="check ${row.status}">
                <span class="badge">${STATUS_LABELS[row.status] || row.status}</span>
                <div class="check-text">
                    <div class="check-title">${row.title}</div>
                    <div class="check-detail">${row.detail}</div>
                </div>
                ${this._renderAction(row.action)}
            </div>
        `;
    }

    _renderPending(title, detail) {
        return html`
            <div class="check">
                <span class="badge">...</span>
                <div class="check-text">
                    <div class="check-title">${title}</div>
                    <div class="check-detail">${detail}</div>
                </div>
            </div>
        `;
    }

    render() {
        return html`
            <div class="wrapper">
                <div class="header">
                    <div class="page-title">Check setup</div>
                    <div class="page-subtitle">
                        Windows briefly tests screen capture and the selected audio inputs locally. No test recording is saved. OpenCode sends one
                        test question if selected.
                    </div>
                </div>

                <div class="checks">
                    ${this._basics ? this._basics.map(row => this._renderRow(row)) : this._renderPending('Permissions, system audio and speech to text', 'Checking local settings…')}
                    ${
                        this._answers
                            ? this._answers.map(row => this._renderRow(row))
                            : this._renderPending('The service that answers', 'Checking your selected provider…')
                    }
                </div>

                ${this._signingIn ? html`<div class="note">Finish signing in on the Anthropic page in your browser.</div>` : ''}

                <button class="run-again" ?disabled=${this._running} @click=${() => this._run()}>
                    ${this._running ? 'Checking...' : 'Check again'}
                </button>
            </div>
        `;
    }
}

customElements.define('setup-view', SetupView);
