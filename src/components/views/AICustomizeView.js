import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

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
                color: white;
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
            this._context = prefs.customPrompt || '';
            this._resume = prefs.resumeText || '';
            this.requestUpdate();
        } catch (error) {
            console.error('Error loading AI customize storage:', error);
        }
    }

    _handleProfileChange(e) {
        this.onProfileChange(e.target.value);
    }

    async _saveContext(val) {
        this._context = val;
        const result = await cheatingDaddy.storage.updatePreference('customPrompt', val);
        if (!result.success) this._error = 'Could not save custom instructions.';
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
                                  : 'PDF, DOCX, RTF, TXT or Markdown up to 10 MB. Text is extracted on this Mac.'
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
                        <div class="page-title">AI Context</div>
                    </div>

                    <section class="surface">
                        <div class="form-grid">
                            <div class="form-group">
                                <label class="form-label">Profile</label>
                                <select class="control" .value=${this.selectedProfile} @change=${this._handleProfileChange}>
                                    ${profiles.map(profile => html`<option value=${profile.value}>${profile.label}</option>`)}
                                </select>
                            </div>
                            ${this._renderResume()}
                            <div class="form-group vertical">
                                <label class="form-label">Custom Instructions</label>
                                <textarea
                                    class="control"
                                    maxlength="20000"
                                    placeholder="Role requirements, preferred tone, constraints…"
                                    .value=${this._context}
                                    @input=${e => this._saveContext(e.target.value)}
                                ></textarea>
                                <div class="form-help">Sent as context at session start. Keep it short.</div>
                            </div>
                        </div>
                    </section>
                </div>
            </div>
        `;
    }
}

customElements.define('ai-customize-view', AICustomizeView);
