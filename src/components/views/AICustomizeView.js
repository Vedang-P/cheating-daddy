import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

const styleOptions = {
    answerLength: { label: 'Answer length', choices: { concise: 'Concise', normal: 'Normal', detailed: 'Detailed' }, fallback: 'normal' },
    answerFormat: { label: 'Answer format', choices: { auto: 'Auto', bullets: 'More bullets', paragraphs: 'Paragraphs' }, fallback: 'auto' },
};

export class AICustomizeView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .unified-page {
                height: 100%;
            }
            .unified-wrap {
                height: 100%;
            }
            section.surface {
                flex: 1;
                display: flex;
                flex-direction: column;
            }
            .form-grid {
                flex: 1;
                display: flex;
                flex-direction: column;
            }
            .form-group.vertical {
                flex: 1;
                display: flex;
                flex-direction: column;
            }
            textarea.control {
                flex: 1;
                resize: none;
                overflow-y: auto;
                min-height: 125px;
                user-select: text;
                cursor: text;
            }
            .answer-style {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr));
                gap: var(--space-md);
            }
            .style-options {
                display: flex;
                margin-top: 7px;
                padding: 3px;
                border-radius: 9px;
                background: var(--bg-app);
                border: 1px solid var(--border);
            }
            .style-options button {
                flex: 1;
                border: 1px solid transparent;
                background: transparent;
                color: var(--text-secondary);
                padding: 7px 4px;
            }
            .style-options button:hover {
                background: var(--bg-hover);
                color: var(--text-primary);
            }
            .style-options button[aria-pressed='true'] {
                color: var(--btn-primary-text);
                background: var(--accent);
            }
            .style-help {
                padding-bottom: var(--space-sm);
                border-bottom: 1px solid var(--border);
            }
            .resume-actions {
                display: flex;
                align-items: center;
                gap: 8px;
                flex-wrap: wrap;
            }
            button {
                border: 1px solid var(--border-strong);
                border-radius: var(--radius-sm);
                color: var(--text-primary);
                background: var(--bg-elevated);
                font-size: var(--font-size-sm);
                padding: 8px 12px;
                cursor: pointer;
            }
            button:hover {
                background: var(--bg-hover);
            }
            button.primary {
                background: var(--accent);
                color: var(--btn-primary-text);
            }
            button.primary:hover {
                background: var(--accent-hover);
            }
            button:disabled {
                opacity: 0.55;
                cursor: default;
            }
            .resume-row {
                flex-wrap: wrap;
            }
            .resume-row .form-help {
                margin-top: 4px;
                max-width: 54ch;
            }
            textarea.preview {
                min-height: 190px;
                resize: vertical;
            }
        `,
    ];

    static properties = {
        selectedProfile: { type: String },
        onProfileChange: { type: Function },
        _styleChoices: { state: true },
        _styleError: { state: true },
        _context: { state: true },
        _resume: { state: true },
        _draft: { state: true },
        _busy: { state: true },
        _error: { state: true },
    };

    constructor() {
        super();
        this.selectedProfile = 'interview';
        this.onProfileChange = () => {};
        this._styleChoices = null;
        this._styleError = '';
        this._context = '';
        this._resume = '';
        this._draft = null;
        this._busy = false;
        this._error = '';
        this._loadFromStorage();
    }

    async _loadFromStorage() {
        try {
            const prefs = await cheatingDaddy.storage.getPreferences();
            this._styleChoices = {};
            for (const [key, option] of Object.entries(styleOptions)) {
                this._styleChoices[key] = Object.hasOwn(option.choices, prefs[key]) ? prefs[key] : option.fallback;
            }
            this._context = prefs.customPrompt || '';
            this._resume = prefs.resumeText || '';
            this.requestUpdate();
        } catch (error) {
            this._styleError = 'Unable to load your answer preferences. Reopen AI Customization to retry.';
            console.error('Error loading AI customize storage:', error);
        }
    }

    async _saveStyle(key, choice) {
        if (!this._styleChoices || this._styleChoices[key] === choice) return;
        this._styleError = '';
        const previous = this._styleChoices[key];
        this._styleChoices = { ...this._styleChoices, [key]: choice };
        try {
            const result = await cheatingDaddy.storage.updatePreference(key, choice);
            if (!result.success) throw new Error();
        } catch {
            if (this._styleChoices[key] === choice) {
                this._styleChoices = { ...this._styleChoices, [key]: previous };
                this._styleError = 'Could not save that preference. Please try again.';
            }
        }
    }

    _renderStyle() {
        return html`
            <div class="answer-style">
                ${Object.entries(styleOptions).map(
                    ([key, option]) => html`
                        <div>
                            <div class="form-label" id=${key}>${option.label}</div>
                            <div role="group" aria-labelledby=${key} class="style-options">
                                ${Object.entries(option.choices).map(
                                    ([choice, label]) => html`
                                        <button
                                            type="button"
                                            ?disabled=${!this._styleChoices}
                                            aria-pressed=${String((this._styleChoices?.[key] ?? option.fallback) === choice)}
                                            @click=${() => this._saveStyle(key, choice)}
                                        >
                                            ${label}
                                        </button>
                                    `
                                )}
                            </div>
                        </div>
                    `
                )}
            </div>
            <div class="form-help style-help">
                Applies to all profiles starting with your next session. Ask for a different style in any question to override it once.
            </div>
            ${this._styleError ? html`<div role="alert" class="danger form-help">${this._styleError}</div>` : ''}
        `;
    }

    _handleProfileChange(e) {
        this.onProfileChange(e.target.value);
    }

    _saveContext(val) {
        this._context = val;
        clearTimeout(this.contextTimer);
        this.contextTimer = setTimeout(() => this._flushContext(), 180);
    }

    _flushContext() {
        if (!this.contextTimer) return;
        clearTimeout(this.contextTimer);
        this.contextTimer = null;
        const failed = () => {
            this._error = 'Could not save custom instructions.';
        };
        cheatingDaddy.storage.updatePreference('customPrompt', this._context).then(r => {
            if (!r.success) failed();
        }, failed);
    }

    connectedCallback() {
        super.connectedCallback();
        this.flushOnExit = () => this._flushContext();
        window.addEventListener('beforeunload', this.flushOnExit);
    }
    disconnectedCallback() {
        window.removeEventListener('beforeunload', this.flushOnExit);
        this._flushContext();
        super.disconnectedCallback();
    }

    async _importResume() {
        this._busy = true;
        this._error = '';
        try {
            const result = await cheatingDaddy.selectResume();
            if (result.error) this._error = result.error;
            if (result.text) this._draft = result.text;
        } catch {
            this._error = 'Could not open this resume. Try again.';
        } finally {
            this._busy = false;
        }
    }

    async _saveResume(value) {
        this._busy = true;
        this._error = '';
        try {
            const result = await cheatingDaddy.storage.updatePreference('resumeText', value);
            if (!result.success) throw new Error();
            this._resume = value;
            this._draft = null;
        } catch {
            this._error = 'Could not save changes. Your previous resume is still in use.';
        } finally {
            this._busy = false;
        }
    }

    _renderResume() {
        const editing = this._draft !== null;
        const length = this._draft?.length || 0;
        return html`
            <div class="form-group resume-row">
                <div>
                    <div class="form-label">Resume ${this._resume ? html`<span class="chip">In use</span>` : ''}</div>
                    <div class="form-help">
                        ${
                            editing
                                ? 'Review the extracted text and remove private details. The app saves this text locally and shares it with the selected model in every new session.'
                                : this._resume
                                  ? 'New sessions use your saved experience, skills and projects across all profiles.'
                                  : 'PDF, DOCX, RTF, TXT or Markdown up to 10 MB. Text is extracted on this computer.'
                        }
                    </div>
                </div>
                <div class="resume-actions">
                    ${
                        this._resume && !editing
                            ? html`<button
                                  ?disabled=${this._busy}
                                  @click=${() => {
                                      this._draft = this._resume;
                                      this._error = '';
                                  }}
                              >
                                  Review
                              </button>`
                            : ''
                    }
                    <button class=${this._resume || editing ? '' : 'primary'} ?disabled=${this._busy} @click=${this._importResume}>
                        ${this._busy ? 'Working…' : this._resume || editing ? 'Replace file' : 'Upload resume'}
                    </button>
                </div>
            </div>
            ${
                editing
                    ? html` <textarea
                              class="control preview"
                              aria-label="Review resume text"
                              .value=${this._draft}
                              @input=${e => (this._draft = e.target.value)}
                              ?disabled=${this._busy}
                          ></textarea>
                          <div class="form-help">
                              The model will use relevant examples, preserve dates and results, and avoid inventing experience.
                          </div>
                          <div class="resume-actions">
                              <button
                                  class="primary"
                                  ?disabled=${this._busy || length > 20000 || !this._draft.trim()}
                                  @click=${() => this._saveResume(this._draft.trim())}
                              >
                                  Use resume
                              </button>
                              <button
                                  ?disabled=${this._busy}
                                  @click=${() => {
                                      this._draft = null;
                                      this._error = '';
                                  }}
                              >
                                  Cancel
                              </button>
                              ${this._resume ? html`<button class="danger" ?disabled=${this._busy} @click=${() => this._saveResume('')}>Remove resume</button>` : ''}
                              <span class=${length > 20000 ? 'danger form-help' : 'form-help'}>${length.toLocaleString()} / 20,000 characters</span>
                          </div>`
                    : ''
            }
            ${this._error ? html`<div class="form-help danger" role="alert">${this._error}</div>` : ''}
        `;
    }

    render() {
        const profiles = [
            { value: 'interview', label: 'Job Interview' },
            { value: 'sales', label: 'Sales Call' },
            { value: 'meeting', label: 'Business Meeting' },
            { value: 'presentation', label: 'Presentation' },
            { value: 'negotiation', label: 'Negotiation' },
            { value: 'exam', label: 'Exam Assistant' },
        ];

        return html`
            <div class="unified-page">
                <div class="unified-wrap">
                    <div>
                        <div class="page-title">AI Customization</div>
                    </div>

                    <section class="surface">
                        <div class="form-grid">
                            <div class="form-group">
                                <label class="form-label">Profile</label>
                                <select class="control" .value=${this.selectedProfile} @change=${this._handleProfileChange}>
                                    ${profiles.map(profile => html`<option value=${profile.value}>${profile.label}</option>`)}
                                </select>
                            </div>
                            ${this._renderStyle()} ${this._renderResume()}
                            <div class="form-group vertical">
                                <label class="form-label">Custom Instructions</label>
                                <textarea
                                    class="control"
                                    maxlength="20000"
                                    placeholder="Role requirements, preferred tone, constraints…"
                                    .value=${this._context}
                                    @input=${e => this._saveContext(e.target.value)}
                                    @blur=${this._flushContext}
                                ></textarea>
                                <div class="form-help">Add preferences such as “Include a worked example” or “Use numbered steps.”</div>
                            </div>
                        </div>
                    </section>
                </div>
            </div>
        `;
    }
}

customElements.define('ai-customize-view', AICustomizeView);
