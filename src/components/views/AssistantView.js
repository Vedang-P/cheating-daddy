import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';

export class AssistantView extends LitElement {
    static styles = css`
        :host {
            height: 100%;
            display: flex;
            flex-direction: column;
        }

        * {
            font-family: var(--font);
            cursor: default;
        }

        /* ── Live input strip ── */

        .live-strip {
            padding: var(--space-xs) var(--space-md);
            border-bottom: 1px solid var(--border);
            background: var(--bg-elevated);
            font-size: var(--font-size-xs);
            line-height: 1.4;
            display: flex;
            flex-direction: column;
            gap: 2px;
            max-height: 30%;
            overflow-y: auto;
            user-select: text;
        }

        .live-row {
            display: flex;
            gap: var(--space-sm);
            align-items: baseline;
        }

        .live-label {
            flex-shrink: 0;
            width: 74px;
            font-family: var(--font-mono);
            color: var(--text-muted);
            text-transform: uppercase;
            font-size: 10px;
        }

        .live-text {
            flex: 1;
            color: var(--text-primary);
            word-break: break-word;
            user-select: text;
        }

        .live-text.muted {
            color: var(--text-muted);
            font-style: italic;
        }

        .live-text.error {
            color: #f87171;
        }

        .live-dot {
            display: inline-block;
            width: 6px;
            height: 6px;
            border-radius: 50%;
            margin-right: 4px;
            background: var(--text-muted);
        }

        .live-dot.active {
            background: #4ade80;
            animation: live-pulse 1s ease-in-out infinite;
        }

        @keyframes live-pulse {
            50% {
                opacity: 0.25;
            }
        }

        /* ── Answer info bar ── */

        .answer-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: var(--space-sm);
            flex-wrap: wrap;
            padding: 5px var(--space-md);
            border-top: 1px solid var(--border);
            background: var(--bg-app);
            font-size: 11px;
            font-family: var(--font-mono);
            color: var(--text-muted);
        }

        .answer-meta.backup {
            color: #fbbf24;
        }

        .answer-actions button {
            background: none;
            border: 1px solid var(--border);
            color: var(--text-muted);
            border-radius: 100px;
            padding: 5px 14px;
            margin-left: 6px;
            font-size: 12.5px;
            font-weight: 500;
            color: var(--text-secondary);
            font-family: var(--font-mono);
            cursor: pointer;
        }

        .answer-actions button:hover {
            color: var(--text-primary);
            border-color: var(--accent);
        }

        /* ── Response area ── */

        .response-container {
            flex: 1;
            overflow-y: auto;
            font-size: var(--response-font-size, 15px);
            line-height: var(--line-height);
            background: var(--bg-app);
            padding: var(--space-sm) var(--space-md);
            scroll-behavior: smooth;
            user-select: text;
            cursor: text;
            color: var(--text-primary);
        }

        .response-container * {
            user-select: text;
            cursor: text;
        }

        .response-container a {
            cursor: pointer;
        }

        .response-container [data-word] {
            display: inline-block;
        }

        /* ── Markdown ── */

        .response-container h1,
        .response-container h2,
        .response-container h3,
        .response-container h4,
        .response-container h5,
        .response-container h6 {
            margin: 1em 0 0.5em 0;
            color: var(--text-primary);
            font-weight: var(--font-weight-semibold);
        }

        .response-container h1 {
            font-size: 1.5em;
        }
        .response-container h2 {
            font-size: 1.3em;
        }
        .response-container h3 {
            font-size: 1.15em;
        }
        .response-container h4 {
            font-size: 1.05em;
        }
        .response-container h5,
        .response-container h6 {
            font-size: 1em;
        }

        .response-container p {
            margin: 0.6em 0;
            color: var(--text-primary);
        }

        .response-container ul,
        .response-container ol {
            margin: 0.6em 0;
            padding-left: 1.5em;
            color: var(--text-primary);
        }

        .response-container li {
            margin: 0.3em 0;
        }

        .response-container blockquote {
            margin: 0.8em 0;
            padding: 0.5em 1em;
            border-left: 2px solid var(--border-strong);
            background: var(--bg-surface);
            border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
        }

        .response-container code {
            background: var(--bg-elevated);
            padding: 0.15em 0.4em;
            border-radius: var(--radius-sm);
            font-family: var(--font-mono);
            font-size: 0.85em;
        }

        .response-container pre {
            background: var(--bg-surface);
            border: 1px solid var(--border);
            border-radius: var(--radius-md);
            padding: var(--space-md);
            overflow-x: auto;
            margin: 0.8em 0;
        }

        .response-container pre code {
            background: none;
            padding: 0;
        }

        .response-container a {
            color: var(--accent);
            text-decoration: underline;
            text-underline-offset: 2px;
        }

        .response-container strong,
        .response-container b {
            font-weight: var(--font-weight-semibold);
        }

        .response-container hr {
            border: none;
            border-top: 1px solid var(--border);
            margin: 1.5em 0;
        }

        .response-container table {
            border-collapse: collapse;
            width: 100%;
            margin: 0.8em 0;
        }

        .response-container th,
        .response-container td {
            border: 1px solid var(--border);
            padding: var(--space-sm);
            text-align: left;
        }

        .response-container th {
            background: var(--bg-surface);
            font-weight: var(--font-weight-semibold);
        }

        .response-container::-webkit-scrollbar {
            width: 6px;
        }

        .response-container::-webkit-scrollbar-track {
            background: transparent;
        }

        .response-container::-webkit-scrollbar-thumb {
            background: var(--border-strong);
            border-radius: 3px;
        }

        .response-container::-webkit-scrollbar-thumb:hover {
            background: #444444;
        }

        /* ── Editable question text (looks like text until hovered or focused) ── */

        .live-edit {
            flex: 1;
            min-width: 0;
            resize: none;
            overflow: hidden;
            border: 1px solid transparent;
            border-radius: var(--radius-sm);
            background: transparent;
            color: inherit;
            font: inherit;
            line-height: 1.4;
            padding: 1px 4px;
            margin: -2px 0;
            outline: none;
            display: block;
            -webkit-line-clamp: unset;
        }

        .live-edit:hover:not([readonly]) {
            border-color: var(--border);
        }

        .live-edit:focus {
            border-color: var(--accent);
            background: var(--bg-elevated);
            color: var(--text-primary);
            overflow: auto;
        }

        .live-edit::placeholder {
            color: var(--text-muted);
        }

        /* ── System design diagrams ── */

        .diagram-btn {
            display: flex;
            align-items: center;
            justify-content: center;
            background: none;
            border: none;
            padding: 0 6px 0 0;
            margin-right: 4px;
            color: var(--text-muted);
            cursor: pointer;
            border-right: 1px solid var(--border);
            height: 18px;
        }

        .diagram-btn:hover:not(:disabled) {
            color: var(--text-primary);
        }

        .diagram-btn:disabled {
            cursor: default;
        }

        .diagram-btn.busy {
            color: var(--accent);
            animation: diagram-pulse 1.2s ease-in-out infinite;
        }

        @keyframes diagram-pulse {
            50% {
                opacity: 0.35;
            }
        }

        .diagram-btn svg {
            width: 15px;
            height: 15px;
        }

        /* a diagram fills the answer area; its own viewport scrolls, so its scrollbars are always on screen */
        .response-container.diagram-mode {
            display: flex;
            flex-direction: column;
            overflow: hidden;
            padding: var(--space-xs) var(--space-sm);
        }

        .diagram-toolbar {
            display: flex;
            align-items: center;
            gap: 4px;
            padding: 0 0 var(--space-xs);
            font-size: var(--font-size-xs);
            color: var(--text-muted);
        }

        .response-container .diagram-toolbar button {
            cursor: pointer;
            background: var(--bg-elevated);
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            color: var(--text-secondary);
            font-size: var(--font-size-xs);
            min-width: 24px;
            height: 22px;
            padding: 0 6px;
        }

        .response-container .diagram-toolbar button:hover {
            color: var(--text-primary);
            border-color: var(--text-muted);
        }

        .diagram-zoom-label {
            min-width: 42px;
            text-align: center;
            font-family: var(--font-mono);
        }

        .diagram-help {
            margin-left: auto;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }

        .diagram-viewer {
            position: relative;
            flex: 1;
            min-height: 0;
            overflow: auto;
            border-radius: var(--radius-sm);
            background: var(--bg-surface);
            overscroll-behavior: contain;
        }

        .response-container .diagram-viewer,
        .response-container .diagram-viewer * {
            cursor: zoom-in;
            user-select: none;
        }

        .response-container .diagram-viewer.zoomed,
        .response-container .diagram-viewer.zoomed * {
            cursor: grab;
        }

        .response-container .diagram-viewer.panning,
        .response-container .diagram-viewer.panning * {
            cursor: grabbing;
        }

        .diagram-viewer::-webkit-scrollbar {
            width: 12px;
            height: 12px;
        }

        .diagram-viewer::-webkit-scrollbar-track {
            background: var(--bg-elevated);
        }

        .diagram-viewer::-webkit-scrollbar-thumb {
            background: #6b7280;
            border-radius: 6px;
            border: 2px solid var(--bg-elevated);
        }

        .diagram-viewer::-webkit-scrollbar-thumb:hover {
            background: #9ca3af;
        }

        .diagram-viewer::-webkit-scrollbar-corner {
            background: var(--bg-elevated);
        }

        .diagram-img {
            display: block;
            max-width: none;
            height: auto;
            margin: 0 auto;
            background: #ffffff;
            border-radius: var(--radius-sm);
            -webkit-user-drag: none;
        }

        .diagram-status {
            color: var(--text-secondary);
            font-size: var(--font-size-sm);
            line-height: 1.6;
        }

        .diagram-hint {
            color: var(--text-muted);
            font-size: var(--font-size-xs);
        }

        .diagram-error {
            color: #ff6b6b;
        }

        /* ── The question of an older answer, when going back through the conversation ── */

        .answer-question {
            display: flex;
            align-items: baseline;
            gap: var(--space-sm);
            padding: var(--space-xs) var(--space-md);
            border-bottom: 1px solid var(--border);
            background: var(--bg-surface);
            font-size: var(--font-size-xs);
        }

        .aq-label {
            flex-shrink: 0;
            color: var(--accent);
            font-family: var(--font-mono);
            white-space: nowrap;
        }

        .aq-text {
            flex: 1;
            min-width: 0;
            color: var(--text-secondary);
        }

        .aq-latest {
            flex-shrink: 0;
            background: none;
            border: 1px solid var(--border);
            border-radius: var(--radius-sm);
            color: var(--text-muted);
            cursor: pointer;
            font-size: var(--font-size-xs);
            padding: 1px 6px;
        }

        .aq-latest:hover {
            color: var(--text-primary);
            border-color: var(--text-muted);
        }

        /* ── Response navigation strip ── */

        .response-nav {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: var(--space-sm);
            padding: var(--space-xs) var(--space-md);
            border-top: 1px solid var(--border);
            background: var(--bg-app);
        }

        .nav-btn {
            background: none;
            border: none;
            color: var(--text-muted);
            cursor: pointer;
            padding: var(--space-xs);
            border-radius: var(--radius-sm);
            display: flex;
            align-items: center;
            justify-content: center;
            transition: color var(--transition);
        }

        .nav-btn:hover:not(:disabled) {
            color: var(--text-primary);
        }

        .nav-btn:disabled {
            opacity: 0.25;
            cursor: default;
        }

        .nav-btn svg {
            width: 14px;
            height: 14px;
        }

        .response-counter {
            font-size: var(--font-size-xs);
            color: var(--text-muted);
            font-family: var(--font-mono);
            min-width: 40px;
            text-align: center;
        }

        /* ── Bottom input bar ── */

        .input-bar {
            display: flex;
            align-items: center;
            gap: var(--space-sm);
            padding: var(--space-md);
            background: var(--bg-app);
        }

        .input-bar-inner {
            display: flex;
            align-items: center;
            flex: 1;
            background: var(--bg-elevated);
            border: 1px solid var(--border);
            border-radius: 100px;
            padding: 0 var(--space-md);
            height: 32px;
            transition: border-color var(--transition);
        }

        .input-bar-inner:focus-within {
            border-color: var(--accent);
        }

        .input-bar-inner input {
            flex: 1;
            background: none;
            color: var(--text-primary);
            border: none;
            padding: 0;
            font-size: var(--font-size-sm);
            font-family: var(--font);
            height: 100%;
            outline: none;
        }

        .input-bar-inner input::placeholder {
            color: var(--text-muted);
        }

        .analyze-btn {
            position: relative;
            background: var(--bg-elevated);
            border: 1px solid var(--border);
            color: var(--text-primary);
            cursor: pointer;
            font-size: var(--font-size-xs);
            font-family: var(--font-mono);
            white-space: nowrap;
            padding: var(--space-xs) var(--space-md);
            border-radius: 100px;
            height: 32px;
            display: flex;
            align-items: center;
            gap: 4px;
            transition:
                border-color 0.4s ease,
                background var(--transition);
            flex-shrink: 0;
            overflow: hidden;
        }

        .analyze-btn:hover:not(.analyzing) {
            border-color: var(--accent);
            background: var(--bg-surface);
        }

        .analyze-btn.analyzing {
            cursor: default;
            border-color: transparent;
        }

        .analyze-btn-content {
            display: flex;
            align-items: center;
            gap: 4px;
            transition: opacity 0.4s ease;
            z-index: 1;
            position: relative;
        }

        .analyze-btn.analyzing .analyze-btn-content {
            opacity: 0;
        }

        .analyze-canvas {
            position: absolute;
            inset: -1px;
            width: calc(100% + 2px);
            height: calc(100% + 2px);
            pointer-events: none;
        }
    `;

    static properties = {
        responses: { type: Array },
        currentResponseIndex: { type: Number },
        selectedProfile: { type: String },
        onSendText: { type: Function },
        shouldAnimateResponse: { type: Boolean },
        isAnalyzing: { type: Boolean, state: true },
        liveInput: { type: Object },
        answerMetas: { type: Object },
        answerQuestions: { type: Object },
        onEditQuestion: { type: Function },
        onReanswer: { type: Function },
        canReanswer: { type: Boolean },
        onEditLive: { type: Function },
        diagrams: { type: Object },
        onDrawDiagram: { type: Function },
    };

    // ── System design diagrams (drawn by Claude, see diagram.js) ──

    _drawDiagramClicked() {
        const input = this.shadowRoot.querySelector('#textInput');
        const focus = input ? input.value.trim() : '';
        if (input) input.value = '';
        this.onDrawDiagram?.(focus);
    }

    _diagramHtml(diagram) {
        const escape = text => String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
        if (diagram.status === 'drawing') {
            const kb = diagram.chars ? ` · ${Math.max(1, Math.round(diagram.chars / 1024))} KB so far` : '';
            return `<div class="diagram-status">Claude is drawing the system design diagram${kb}…<br><span class="diagram-hint">Usually 30–60 seconds. The answers keep working meanwhile.</span></div>`;
        }
        if (diagram.status === 'error') {
            return `<div class="diagram-status diagram-error">Could not draw the diagram: ${escape(diagram.error)}</div>`;
        }
        // shown as an image: nothing inside the SVG can run, and it stays inside this (screen-share hidden) window
        const src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(diagram.svg)));
        return `<div class="diagram-toolbar">
                <button data-zoom="out" title="Zoom out">−</button>
                <span class="diagram-zoom-label" id="diagramZoom">Fit</span>
                <button data-zoom="in" title="Zoom in">+</button>
                <button data-zoom="fit" title="Show the whole diagram">Fit</button>
                <span class="diagram-help">Click a spot to zoom in there, click again to zoom out · drag to move · Ctrl+wheel to zoom</span>
            </div>
            <div class="diagram-viewer" id="diagramViewer"><img class="diagram-img" id="diagramImg" alt="System design diagram" draggable="false" src="${src}"></div>`;
    }

    // Going back through the conversation: shows what was asked for the answer on screen, and a way back to the newest
    _renderQuestion() {
        const total = this.responses.length;
        const index = this.currentResponseIndex;
        if (!total || index < 0 || index >= total - 1) return '';
        const q = this.answerQuestions?.[index];
        return html`
            <div class="answer-question" id="answerQuestion">
                <span class="aq-label">${q?.diagram ? 'Diagram' : 'Answer'} ${index + 1} of ${total}</span>
                ${q?.image ? html`<span class="aq-label">[screenshot]</span>` : ''}
                <textarea
                    class="aq-text live-edit"
                    id="questionEdit"
                    rows="1"
                    spellcheck="false"
                    placeholder="(question not recorded)"
                    title="Correct the question and press Enter to ask it again (Esc cancels)"
                    data-kind="question"
                    ?readonly=${!!q?.diagram}
                    @keydown=${this._editKeydown}
                    @input=${this._autosize}
                ></textarea>
                <button class="aq-latest" @click=${() => this._goToAnswer(total - 1)} title="Back to the newest answer">Latest ›</button>
            </div>
        `;
    }

    _isDrawingDiagram() {
        return Object.values(this.diagrams || {}).some(d => d.status === 'drawing');
    }

    // ── Editable questions ──
    // The boxes show the latest text, except while the user is typing in one (so their edits and undo history stay).
    // Enter sends the correction, Shift+Enter adds a line, Esc puts the original back.

    _editTexts() {
        const l = this.liveInput || {};
        const q = this.answerQuestions?.[this.currentResponseIndex];
        return { liveHeard: l.heard || '', questionEdit: q?.text || '' };
    }

    _syncEditBoxes() {
        const texts = this._editTexts();
        const focused = this.shadowRoot.activeElement;
        for (const [id, text] of Object.entries(texts)) {
            const box = this.shadowRoot.querySelector('#' + id);
            if (!box) continue;
            // a different answer is shown: the question box belongs to it now
            const owner = id === 'questionEdit' ? String(this.currentResponseIndex) : '';
            if (box === focused && box.dataset.owner === owner) continue;
            // just corrected: keep showing the correction until the app has it (no flash of the old text), at most 30 s
            if (box.dataset.pending && box.dataset.owner === owner) {
                if (text !== box.dataset.pending && Date.now() - Number(box.dataset.pendingAt) < 30000) continue;
                delete box.dataset.pending;
            }
            if (box.dataset.text !== text || box.dataset.owner !== owner) {
                box.value = text;
                box.dataset.text = text;
                box.dataset.owner = owner;
                this._autosize({ target: box });
            }
        }
    }

    _autosize(e) {
        const box = e.target;
        box.style.height = 'auto';
        box.style.height = `${Math.min(box.scrollHeight, 160)}px`;
    }

    _editKeydown(e) {
        const box = e.target;
        if (e.key === 'Escape') {
            e.preventDefault();
            box.value = box.dataset.text || '';
            this._autosize(e);
            box.blur();
            return;
        }
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
        e.preventDefault();
        const text = box.value.trim();
        if (!text || text === (box.dataset.text || '').trim() || box.readOnly) {
            box.blur();
            return;
        }
        box.dataset.text = text;
        box.dataset.pending = text; // shows the corrected text until the app reports it
        box.dataset.pendingAt = String(Date.now());
        box.blur();
        const kind = box.dataset.kind;
        if (kind === 'question') this.onEditQuestion?.(this.currentResponseIndex, text);
        else this.onEditLive?.(kind, text);
    }

    _goToAnswer(index) {
        if (index < 0 || index >= this.responses.length || index === this.currentResponseIndex) return;
        this.currentResponseIndex = index;
        this.dispatchEvent(new CustomEvent('response-index-changed', { detail: { index } }));
        this.requestUpdate();
    }

    _fmtSeconds(ms) {
        return ms == null ? '-' : `${(ms / 1000).toFixed(1)}s`;
    }

    // One small line about the answer on screen (model, speed, tokens) plus the answer-again buttons
    _renderAnswerBar() {
        const meta = this.answerMetas?.[this.currentResponseIndex] || null;
        // shown under every answer that has a question (not under a diagram), also while it is still being written
        if (!meta && !this.canReanswer) return '';
        const parts = meta
            ? [
                  meta.model,
                  meta.backup ? 'backup model' : '',
                  `first words ${this._fmtSeconds(meta.ttfbMs)}`,
                  `total ${this._fmtSeconds(meta.totalMs)}`,
                  meta.tokensOut != null ? `${meta.tokensOut} tokens${meta.tokensIn != null ? ` (${meta.tokensIn} in)` : ''}` : '',
                  typeof meta.cost === 'number' && meta.cost > 0 ? `$${meta.cost < 0.01 ? meta.cost.toFixed(5) : meta.cost.toFixed(3)}` : '',
              ].filter(Boolean)
            : [];
        // the buttons answer the question of the answer on screen again, in its place
        const again = mode => this.onReanswer?.(mode);
        return html`
            <div class="answer-bar">
                <span class="answer-meta ${meta?.backup ? 'backup' : ''}">${parts.join(' · ')}</span>
                <span class="answer-actions" ?hidden=${!this.canReanswer}>
                    <button title="Answer again (Ctrl+Alt+R)" @click=${() => again('regenerate')}>Regenerate</button>
                    <button title="More detail (Ctrl+Alt+L)" @click=${() => again('longer')}>Longer</button>
                    <button title="Shorter (Ctrl+Alt+S)" @click=${() => again('shorter')}>Shorter</button>
                    <button title="Answer with the backup model (Ctrl+Alt+B)" @click=${() => again('backup')}>Backup model</button>
                </span>
            </div>
        `;
    }

    _renderLive() {
        const l = this.liveInput;
        if (!l || l.stage === 'idle') return '';
        const hearing = l.stage === 'hearing' || l.stage === 'transcribing';
        const stageText =
            l.stage === 'heard' && l.queued
                ? 'Next (after this answer)'
                : { hearing: 'Hearing...', transcribing: 'Transcribing...', heard: 'Heard', sent: 'Answering...', done: 'Done', error: 'Error' }[
                      l.stage
                  ] || '';
        const heard = l.heard || (hearing ? '...' : '');
        return html`
            <div class="live-strip" id="liveStrip">
                <div class="live-row">
                    <span class="live-label"><span class="live-dot ${hearing || l.stage === 'sent' ? 'active' : ''}"></span>${stageText}</span>
                    <textarea
                        class="live-text live-edit ${l.heard ? '' : 'muted'}"
                        id="liveHeard"
                        rows="1"
                        spellcheck="false"
                        placeholder=${hearing ? '...' : l.stage === 'sent' ? '(typed / screenshot)' : ''}
                        title="Fix what was heard and press Enter to send it instead (Esc cancels)"
                        data-kind="heard"
                        @keydown=${this._editKeydown}
                        @input=${this._autosize}
                    ></textarea>
                </div>
                ${
                    l.sent
                        ? html`<div class="live-row">
                              <span class="live-label">To ${l.backend || 'model'}</span>
                              <span class="live-text" id="liveSent">${l.image ? '[screenshot] ' : ''}${l.sent}</span>
                          </div>`
                        : ''
                }
                ${l.notice ? html`<div class="live-row"><span class="live-label">Notice</span><span class="live-text">${l.notice}</span></div>` : ''}
                ${l.error ? html`<div class="live-row"><span class="live-label">Error</span><span class="live-text error">${l.error}</span></div>` : ''}
            </div>
        `;
    }

    constructor() {
        super();
        this.responses = [];
        this.currentResponseIndex = -1;
        this.selectedProfile = 'interview';
        this.onSendText = () => {};
        this.isAnalyzing = false;
        this._animFrame = null;
    }

    getProfileNames() {
        return {
            interview: 'Job Interview',
            sales: 'Sales Call',
            meeting: 'Business Meeting',
            presentation: 'Presentation',
            negotiation: 'Negotiation',
            exam: 'Exam Assistant',
        };
    }

    getCurrentResponse() {
        const profileNames = this.getProfileNames();
        return this.responses.length > 0 && this.currentResponseIndex >= 0
            ? this.responses[this.currentResponseIndex]
            : `Listening to your ${profileNames[this.selectedProfile] || 'session'}...`;
    }

    renderMarkdown(content) {
        if (typeof window !== 'undefined' && window.marked) {
            try {
                window.marked.setOptions({
                    breaks: true,
                    gfm: true,
                    sanitize: false,
                });
                let rendered = window.marked.parse(content);
                rendered = this.wrapWordsInSpans(rendered);
                return rendered;
            } catch (error) {
                console.warn('Error parsing markdown:', error);
                return content;
            }
        }
        return content;
    }

    wrapWordsInSpans(html) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const tagsToSkip = ['PRE'];

        function wrap(node) {
            if (node.nodeType === Node.TEXT_NODE && node.textContent.trim() && !tagsToSkip.includes(node.parentNode.tagName)) {
                const words = node.textContent.split(/(\s+)/);
                const frag = document.createDocumentFragment();
                words.forEach(word => {
                    if (word.trim()) {
                        const span = document.createElement('span');
                        span.setAttribute('data-word', '');
                        span.textContent = word;
                        frag.appendChild(span);
                    } else {
                        frag.appendChild(document.createTextNode(word));
                    }
                });
                node.parentNode.replaceChild(frag, node);
            } else if (node.nodeType === Node.ELEMENT_NODE && !tagsToSkip.includes(node.tagName)) {
                Array.from(node.childNodes).forEach(wrap);
            }
        }
        Array.from(doc.body.childNodes).forEach(wrap);
        return doc.body.innerHTML;
    }

    navigateToPreviousResponse() {
        if (this.currentResponseIndex > 0) {
            this.currentResponseIndex--;
            this.dispatchEvent(
                new CustomEvent('response-index-changed', {
                    detail: { index: this.currentResponseIndex },
                })
            );
            this.requestUpdate();
        }
    }

    navigateToNextResponse() {
        if (this.currentResponseIndex < this.responses.length - 1) {
            this.currentResponseIndex++;
            this.dispatchEvent(
                new CustomEvent('response-index-changed', {
                    detail: { index: this.currentResponseIndex },
                })
            );
            this.requestUpdate();
        }
    }

    scrollResponseUp() {
        const container = this.shadowRoot.querySelector('.response-container');
        if (container) {
            const scrollAmount = container.clientHeight * 0.3;
            container.scrollTop = Math.max(0, container.scrollTop - scrollAmount);
        }
    }

    scrollResponseDown() {
        const container = this.shadowRoot.querySelector('.response-container');
        if (container) {
            const scrollAmount = container.clientHeight * 0.3;
            container.scrollTop = Math.min(container.scrollHeight - container.clientHeight, container.scrollTop + scrollAmount);
        }
    }

    connectedCallback() {
        super.connectedCallback();

        if (window.require) {
            const { ipcRenderer } = window.require('electron');

            this.handlePreviousResponse = () => this.navigateToPreviousResponse();
            this.handleNextResponse = () => this.navigateToNextResponse();
            this.handleScrollUp = () => this.scrollResponseUp();
            this.handleScrollDown = () => this.scrollResponseDown();

            ipcRenderer.on('navigate-previous-response', this.handlePreviousResponse);
            ipcRenderer.on('navigate-next-response', this.handleNextResponse);
            ipcRenderer.on('scroll-response-up', this.handleScrollUp);
            ipcRenderer.on('scroll-response-down', this.handleScrollDown);
        }
    }

    disconnectedCallback() {
        super.disconnectedCallback();
        this._stopWaveformAnimation();

        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            if (this.handlePreviousResponse) ipcRenderer.removeListener('navigate-previous-response', this.handlePreviousResponse);
            if (this.handleNextResponse) ipcRenderer.removeListener('navigate-next-response', this.handleNextResponse);
            if (this.handleScrollUp) ipcRenderer.removeListener('scroll-response-up', this.handleScrollUp);
            if (this.handleScrollDown) ipcRenderer.removeListener('scroll-response-down', this.handleScrollDown);
        }
    }

    async handleSendText() {
        const textInput = this.shadowRoot.querySelector('#textInput');
        if (textInput && textInput.value.trim()) {
            const message = textInput.value.trim();
            textInput.value = '';
            await this.onSendText(message);
        }
    }

    handleTextKeydown(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            this.handleSendText();
        }
    }

    async handleScreenAnswer() {
        if (this.isAnalyzing) return;
        if (window.captureManualScreenshot) {
            this.isAnalyzing = true;
            this._responseCountWhenStarted = this.responses.length;
            // never stuck: a screenshot that could not be taken produces no answer at all
            clearTimeout(this._analyzeTimer);
            this._analyzeTimer = setTimeout(() => (this.isAnalyzing = false), 90000);
            window.captureManualScreenshot();
        }
    }

    _startWaveformAnimation() {
        const canvas = this.shadowRoot.querySelector('.analyze-canvas');
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        const dpr = window.devicePixelRatio || 1;

        const rect = canvas.getBoundingClientRect();
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        ctx.scale(dpr, dpr);

        const dangerColor = getComputedStyle(this).getPropertyValue('--danger').trim() || '#EF4444';
        const startTime = performance.now();
        const FADE_IN = 0.5; // seconds
        const PARTICLE_SPREAD = 4; // px inward from border
        const PARTICLE_COUNT = 250;

        // Pill perimeter helpers
        const w = rect.width;
        const h = rect.height;
        const r = h / 2; // pill radius = half height
        const straightLen = w - 2 * r;
        const arcLen = Math.PI * r;
        const perimeter = 2 * straightLen + 2 * arcLen;

        // Given a distance along the perimeter, return {x, y, nx, ny} (position + inward normal)
        const pointOnPerimeter = d => {
            d = ((d % perimeter) + perimeter) % perimeter;
            // Top straight: left to right
            if (d < straightLen) {
                return { x: r + d, y: 0, nx: 0, ny: 1 };
            }
            d -= straightLen;
            // Right arc
            if (d < arcLen) {
                const angle = -Math.PI / 2 + (d / arcLen) * Math.PI;
                return {
                    x: w - r + Math.cos(angle) * r,
                    y: r + Math.sin(angle) * r,
                    nx: -Math.cos(angle),
                    ny: -Math.sin(angle),
                };
            }
            d -= arcLen;
            // Bottom straight: right to left
            if (d < straightLen) {
                return { x: w - r - d, y: h, nx: 0, ny: -1 };
            }
            d -= straightLen;
            // Left arc
            const angle = Math.PI / 2 + (d / arcLen) * Math.PI;
            return {
                x: r + Math.cos(angle) * r,
                y: r + Math.sin(angle) * r,
                nx: -Math.cos(angle),
                ny: -Math.sin(angle),
            };
        };

        // Pre-seed random offsets for stable particles
        const seeds = [];
        for (let i = 0; i < PARTICLE_COUNT; i++) {
            seeds.push({ pos: Math.random(), drift: Math.random(), depthSeed: Math.random() });
        }

        const draw = now => {
            const elapsed = (now - startTime) / 1000;
            const fade = Math.min(1, elapsed / FADE_IN);

            ctx.clearRect(0, 0, w, h);

            // ── Particle border ──
            ctx.fillStyle = dangerColor;
            for (let i = 0; i < PARTICLE_COUNT; i++) {
                const s = seeds[i];
                const along = (s.pos + s.drift * elapsed * 0.03) * perimeter;
                const depth = s.depthSeed * PARTICLE_SPREAD;
                const density = 1 - depth / PARTICLE_SPREAD;

                if (Math.random() > density) continue;

                const p = pointOnPerimeter(along);
                const px = p.x + p.nx * depth;
                const py = p.y + p.ny * depth;
                const size = 0.8 + density * 0.6;

                ctx.globalAlpha = fade * density * 0.85;
                ctx.beginPath();
                ctx.arc(px, py, size, 0, Math.PI * 2);
                ctx.fill();
            }

            // ── Waveform ──
            const midY = h / 2;
            const waves = [
                { freq: 3, amp: 0.35, speed: 2.5, opacity: 0.9, width: 1.8 },
                { freq: 5, amp: 0.2, speed: 3.5, opacity: 0.5, width: 1.2 },
                { freq: 7, amp: 0.12, speed: 5, opacity: 0.3, width: 0.8 },
            ];

            for (const wave of waves) {
                ctx.beginPath();
                ctx.strokeStyle = dangerColor;
                ctx.globalAlpha = wave.opacity * fade;
                ctx.lineWidth = wave.width;
                ctx.lineCap = 'round';
                ctx.lineJoin = 'round';

                for (let x = 0; x <= w; x++) {
                    const norm = x / w;
                    const envelope = Math.sin(norm * Math.PI);
                    const y = midY + Math.sin(norm * Math.PI * 2 * wave.freq + elapsed * wave.speed) * (midY * wave.amp) * envelope;
                    if (x === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.stroke();
            }

            ctx.globalAlpha = 1;
            this._animFrame = requestAnimationFrame(draw);
        };

        this._animFrame = requestAnimationFrame(draw);
    }

    _stopWaveformAnimation() {
        if (this._animFrame) {
            cancelAnimationFrame(this._animFrame);
            this._animFrame = null;
        }
        const canvas = this.shadowRoot.querySelector('.analyze-canvas');
        if (canvas) {
            const ctx = canvas.getContext('2d');
            ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
    }

    scrollToBottom() {
        setTimeout(() => {
            const container = this.shadowRoot.querySelector('.response-container');
            if (container) {
                container.scrollTop = container.scrollHeight;
            }
        }, 0);
    }

    firstUpdated() {
        super.firstUpdated();
        this.shadowRoot.querySelector('#responseContainer')?.addEventListener('scroll', e => {
            if (e.target.scrollTop !== this._ourScrollTop) this._wantedScrollTop = e.target.scrollTop;
        });
        this._setUpDiagramViewer(this.shadowRoot.querySelector('#responseContainer'));
        this.updateResponseContent();
    }

    // ── Diagram viewer: whole diagram fitted on screen; click a spot to zoom in there (click again to zoom out),
    // drag to move, Ctrl+wheel to zoom at the cursor; its scrollbars stay on screen while zoomed ──

    _diagramParts() {
        const viewer = this.shadowRoot.querySelector('#diagramViewer');
        const img = viewer?.querySelector('#diagramImg');
        return viewer && img ? { viewer, img } : null;
    }

    _diagramView() {
        this._diagramViews = this._diagramViews || {};
        const key = this.currentResponseIndex;
        if (!this._diagramViews[key]) this._diagramViews[key] = { scale: 1 }; // 1 = the whole diagram fits
        return this._diagramViews[key];
    }

    // width at which the whole diagram fits the viewer, both ways
    _diagramFitWidth(viewer, img) {
        const ratio = (img.naturalWidth || 1600) / (img.naturalHeight || 1000);
        return Math.max(60, Math.min(viewer.clientWidth, viewer.clientHeight * ratio) - 2);
    }

    // anchor: {x, y} in screen coordinates; that point of the diagram stays under it
    _zoomDiagram(scale, anchor) {
        const parts = this._diagramParts();
        if (!parts) return;
        const { viewer, img } = parts;
        const view = this._diagramView();
        const rect = viewer.getBoundingClientRect();
        const ax = anchor ? anchor.x - rect.left : viewer.clientWidth / 2;
        const ay = anchor ? anchor.y - rect.top : viewer.clientHeight / 2;
        const fx = img.offsetWidth ? (viewer.scrollLeft + ax - img.offsetLeft) / img.offsetWidth : 0.5;
        const fy = img.offsetHeight ? (viewer.scrollTop + ay - img.offsetTop) / img.offsetHeight : 0.5;
        view.scale = Math.min(8, Math.max(1, scale));
        img.style.width = `${Math.round(this._diagramFitWidth(viewer, img) * view.scale)}px`;
        // vertically centred while it fits, top-aligned once it is larger than the viewer
        img.style.marginTop = view.scale === 1 ? `${Math.max(0, (viewer.clientHeight - img.offsetHeight) / 2)}px` : '0';
        viewer.classList.toggle('zoomed', view.scale > 1);
        viewer.scrollLeft = Math.max(0, fx * img.offsetWidth + img.offsetLeft - ax);
        viewer.scrollTop = Math.max(0, fy * img.offsetHeight + img.offsetTop - ay);
        const label = this.shadowRoot.querySelector('#diagramZoom');
        if (label) label.textContent = view.scale === 1 ? 'Fit' : `${Math.round(view.scale * 100)}%`;
    }

    // one click zooms far enough to read the small text comfortably
    _clickZoomScale() {
        const parts = this._diagramParts();
        if (!parts) return 2.5;
        const fit = this._diagramFitWidth(parts.viewer, parts.img);
        return Math.max(2.5, ((parts.img.naturalWidth || 1600) * 1.25) / fit);
    }

    _setUpDiagramViewer(container) {
        if (!container) return;
        // toolbar buttons
        container.addEventListener('click', e => {
            const button = e.target.closest?.('[data-zoom]');
            if (!button) return;
            const scale = this._diagramView().scale;
            if (button.dataset.zoom === 'in') this._zoomDiagram(scale * 1.5);
            else if (button.dataset.zoom === 'out') this._zoomDiagram(scale / 1.5);
            else this._zoomDiagram(1);
        });
        // click = zoom at that spot / back to fit; drag = move around
        container.addEventListener('pointerdown', e => {
            const viewer = e.target.closest?.('#diagramViewer');
            if (!viewer || e.button !== 0) return;
            // a press on a scrollbar is not a click on the diagram
            const box = viewer.getBoundingClientRect();
            if (e.clientX - box.left > viewer.clientWidth || e.clientY - box.top > viewer.clientHeight) return;
            this._pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: viewer.scrollLeft, top: viewer.scrollTop, moved: false };
            viewer.setPointerCapture(e.pointerId);
            e.preventDefault();
        });
        container.addEventListener('pointermove', e => {
            const pan = this._pan;
            const viewer = this.shadowRoot.querySelector('#diagramViewer');
            if (!pan || pan.id !== e.pointerId || !viewer) return;
            const dx = e.clientX - pan.x;
            const dy = e.clientY - pan.y;
            if (!pan.moved && Math.hypot(dx, dy) > 4) {
                pan.moved = true;
                viewer.classList.add('panning');
            }
            if (pan.moved) {
                viewer.scrollLeft = pan.left - dx;
                viewer.scrollTop = pan.top - dy;
            }
        });
        const endPan = e => {
            const pan = this._pan;
            if (!pan || pan.id !== e.pointerId) return;
            this._pan = null;
            this.shadowRoot.querySelector('#diagramViewer')?.classList.remove('panning');
            if (!pan.moved && e.type === 'pointerup') {
                if (this._diagramView().scale > 1) this._zoomDiagram(1);
                else this._zoomDiagram(this._clickZoomScale(), { x: e.clientX, y: e.clientY });
            }
        };
        container.addEventListener('pointerup', endPan);
        container.addEventListener('pointercancel', endPan);
        container.addEventListener(
            'wheel',
            e => {
                if (!e.ctrlKey || !e.target.closest?.('#diagramViewer')) return;
                e.preventDefault(); // zoom the diagram, not the whole window
                this._zoomDiagram(this._diagramView().scale * (e.deltaY < 0 ? 1.2 : 1 / 1.2), { x: e.clientX, y: e.clientY });
            },
            { passive: false }
        );
        // The viewer changed size (window resized, a header appeared above it): the fitted view is fitted again; a zoomed
        // view stays exactly where it is, only the zoom % is recalculated
        this._diagramResize = new ResizeObserver(() => {
            const parts = this._diagramParts();
            if (!parts) return;
            const view = this._diagramView();
            if (view.scale === 1) {
                this._zoomDiagram(1);
                return;
            }
            view.scale = Math.max(1, parts.img.offsetWidth / this._diagramFitWidth(parts.viewer, parts.img));
            const label = this.shadowRoot.querySelector('#diagramZoom');
            if (label) label.textContent = view.scale === 1 ? 'Fit' : `${Math.round(view.scale * 100)}%`;
        });
        this._diagramResize.observe(container);
    }

    updated(changedProperties) {
        super.updated(changedProperties);
        this._syncEditBoxes();
        // A different answer (previous/next, or a brand new one) starts at its top; only streaming into the same one keeps the position
        const shown = `${this.currentResponseIndex}/${this.responses.length}`;
        if (this._shownAnswer !== shown) {
            this._shownAnswer = shown;
            this._wantedScrollTop = 0;
        }
        if (changedProperties.has('responses') || changedProperties.has('currentResponseIndex') || changedProperties.has('diagrams')) {
            this.updateResponseContent();
        }

        if (changedProperties.has('isAnalyzing')) {
            if (this.isAnalyzing) {
                this._startWaveformAnimation();
            } else {
                this._stopWaveformAnimation();
            }
        }

        // The button stops "analyzing" when the screenshot's own answer (or an error) shows up; an answer to the
        // interviewer arriving in the meantime does not count
        if ((changedProperties.has('responses') || changedProperties.has('answerQuestions')) && this.isAnalyzing) {
            for (let i = this._responseCountWhenStarted; i < this.responses.length; i++) {
                const q = this.answerQuestions?.[i];
                const text = typeof this.responses[i] === 'string' ? this.responses[i] : '';
                if (q?.image || !q?.text || text.startsWith('Error')) {
                    this.isAnalyzing = false;
                    break;
                }
            }
        }
    }

    updateResponseContent() {
        const container = this.shadowRoot.querySelector('#responseContainer');
        if (container) {
            const diagram = this.diagrams?.[this.currentResponseIndex];
            const currentResponse = this.getCurrentResponse();
            const renderedResponse = diagram ? this._diagramHtml(diagram) : this.renderMarkdown(currentResponse);
            // A diagram on screen is not redrawn while other answers stream in (no flicker, zoom is kept)
            if (diagram && container.dataset.shown === `${this.currentResponseIndex}:${diagram.status}:${diagram.chars || 0}`) return;
            container.dataset.shown = diagram ? `${this.currentResponseIndex}:${diagram.status}:${diagram.chars || 0}` : '';

            // The whole answer is re-rendered on every streamed chunk. Put the reader back exactly where they were:
            // if the new text is momentarily shorter the browser clamps the position, so remember where the reader
            // really scrolled to (not where the clamp left them) and return there once the text is long enough again.
            if (this._wantedScrollTop === undefined) this._wantedScrollTop = container.scrollTop;
            container.style.scrollBehavior = 'auto'; // a smooth restore would visibly slide the text
            container.classList.toggle('diagram-mode', diagram?.status === 'done');
            container.innerHTML = renderedResponse;
            const img = container.querySelector('#diagramImg');
            if (img) {
                // lay the diagram out once its size is known (fitted, or the zoom it had before)
                const layout = () => this._zoomDiagram(this._diagramView().scale);
                if (img.complete && img.naturalWidth) requestAnimationFrame(layout);
                else img.addEventListener('load', layout, { once: true });
            }
            container.scrollTop = this._wantedScrollTop;
            container.style.scrollBehavior = '';
            // The scroll event this causes reports exactly this position; the scroll handler skips it (a real scroll never lands on it)
            this._ourScrollTop = container.scrollTop;
            if (this.shouldAnimateResponse) {
                this.dispatchEvent(new CustomEvent('response-animation-complete', { bubbles: true, composed: true }));
            }
        }
    }

    render() {
        // the arrows for moving between answers are in the top bar (CheatingDaddyApp.renderLiveBar)
        return html`
            ${this._renderLive()} ${this._renderQuestion()}
            <div class="response-container" id="responseContainer"></div>
            ${this._renderAnswerBar()}

            <div class="input-bar">
                <div class="input-bar-inner">
                    <button
                        class="diagram-btn ${this._isDrawingDiagram() ? 'busy' : ''}"
                        id="diagramBtn"
                        ?disabled=${this._isDrawingDiagram()}
                        @click=${this._drawDiagramClicked}
                        title='Draw a system design diagram of this conversation (Claude). Type a focus first if you like, e.g. "the write path".'
                    >
                        <svg
                            xmlns="http://www.w3.org/2000/svg"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            stroke-width="1.8"
                            stroke-linecap="round"
                            stroke-linejoin="round"
                        >
                            <rect x="3" y="3" width="7" height="5" rx="1.2" />
                            <rect x="14" y="3" width="7" height="5" rx="1.2" />
                            <rect x="8.5" y="16" width="7" height="5" rx="1.2" />
                            <path d="M6.5 8v3.5h11V8M12 11.5V16" />
                        </svg>
                    </button>
                    <input type="text" id="textInput" placeholder="Type a message..." @keydown=${this.handleTextKeydown} />
                </div>
                <button class="analyze-btn ${this.isAnalyzing ? 'analyzing' : ''}" @click=${this.handleScreenAnswer}>
                    <canvas class="analyze-canvas"></canvas>
                    <span class="analyze-btn-content">
                        <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24">
                            <path
                                fill="none"
                                stroke="currentColor"
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                stroke-width="2"
                                d="M13 3v7h6l-8 11v-7H5z"
                            />
                        </svg>
                        Analyze Screen
                    </span>
                </button>
            </div>
        `;
    }
}

customElements.define('assistant-view', AssistantView);
