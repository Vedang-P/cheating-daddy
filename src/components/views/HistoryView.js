import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

import { renderAnswer } from './answerContent.js';
import { mathSheet, mathStyles } from './answerMath.js';

class SavedAnswer extends HTMLElement {
    set answer(value) {
        if (this._answer === value) return;
        this._answer = value;
        renderAnswer(value, this);
    }
}
customElements.define('saved-answer', SavedAnswer);

const { timeline, aggregate, breakdown } = window.require('./utils/activity');
const date = t => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const time = t => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const num = n => n.toLocaleString();
const requests = n => num(n) + (n === 1 ? ' request' : ' requests');
const shared = css`
    .unified-wrap {
        color: var(--text-primary);
        font-size: 13px;
        line-height: 1.55;
        gap: 14px;
        font-variant-numeric: tabular-nums;
    }
    .row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
    }
    small,
    .muted {
        font-size: 12px;
        color: var(--text-secondary);
    }
    .label {
        font-size: 11px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.07em;
        color: var(--text-secondary);
    }
    button {
        color: var(--text-secondary);
        background: none;
        border: 0;
        border-radius: 6px;
        padding: 6px 9px;
        font-size: 12px;
        cursor: pointer;
    }
    button * {
        cursor: pointer;
    }
    button:hover,
    button[aria-pressed='true'] {
        background: var(--bg-elevated);
        color: var(--text-primary);
    }
    button:focus-visible {
        outline: 2px solid var(--accent);
    }
    button[aria-pressed='true'],
    .link {
        color: var(--link);
    }
    .control {
        width: auto;
        max-width: 100%;
        font-size: 12px;
        padding-top: 7px;
        padding-bottom: 7px;
    }
    input.control {
        flex: 1;
        min-width: 130px;
        cursor: text;
        user-select: text;
    }
    .heading {
        font-size: 15px;
        font-weight: 550;
        letter-spacing: -0.02em;
    }
    .tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 3px;
    }
    .empty {
        margin: auto;
        padding: 24px 8px;
        text-align: center;
        color: var(--text-secondary);
    }
    .line {
        border-bottom: 1px solid var(--border);
        padding: 11px 0;
    }
    .danger {
        color: var(--danger);
    }
    .growing {
        flex: 1;
        min-width: 0;
    }
    .ellip {
        display: block;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
    }
`;
export class HistoryView extends LitElement {
    static properties = {
        sessions: { state: true },
        selected: { state: true },
        query: { state: true },
        filter: { state: true },
        within: { state: true },
        limit: { state: true },
        error: { state: true },
        rename: { state: true },
        confirm: { state: true },
        showUnanswered: { state: true },
        copied: { state: true },
        firstId: { type: String },
    };
    static styles = [
        unifiedPageStyles,
        shared,
        mathStyles,
        css`
            .item {
                display: flex;
                align-items: center;
                border-bottom: 1px solid var(--border);
                gap: 4px;
            }
            .item:hover {
                background: var(--bg-surface);
            }
            .open {
                flex: 1;
                min-width: 0;
                display: block;
                text-align: left;
                padding: 13px 8px;
            }
            .open .title {
                font-size: 14px;
                font-weight: 500;
                color: var(--text-primary);
                margin-bottom: 6px;
            }
            .star {
                font-size: 18px;
                line-height: 1;
            }
            .star.on {
                color: #e9bc6c;
            }
            .day {
                margin: 14px 8px 3px;
            }
            .day:first-child {
                margin-top: 0;
            }
            .question {
                font-weight: 550;
                white-space: pre-wrap;
                overflow-wrap: anywhere;
                margin: 9px 0;
                user-select: text;
            }
            .answer {
                padding: 12px 15px;
                border-radius: 9px;
                background: var(--bg-surface);
                border: 1px solid var(--border);
            }
            saved-answer {
                display: block;
                overflow-wrap: anywhere;
                font-size: 14px;
                line-height: 1.65;
            }
            saved-answer,
            saved-answer *,
            details p {
                user-select: text;
                cursor: text;
            }
            saved-answer p {
                margin: 0.45em 0;
            }
            saved-answer pre,
            saved-answer table {
                display: block;
                overflow-x: auto;
            }
            saved-answer pre {
                padding: 9px;
                background: var(--bg-app);
            }
            saved-answer code {
                font-family: var(--font-mono);
            }
            .meta {
                display: flex;
                gap: 5px;
                align-items: center;
                flex-wrap: wrap;
            }
            .meta small {
                margin-right: auto;
            }
            details p {
                white-space: pre-wrap;
                overflow-wrap: anywhere;
            }
            summary {
                cursor: pointer;
                color: var(--text-secondary);
            }
        `,
    ];
    constructor() {
        super();
        this.query = '';
        this.filter = 'All';
        this.within = '';
        this.limit = 30;
        this.requestId = 0;
        this.openId = 0;
    }
    connectedCallback() {
        super.connectedCallback();
        this.load();
        if (this.firstId) this.open(this.firstId);
    }
    disconnectedCallback() {
        super.disconnectedCallback();
        this.openId++;
        this.requestId++;
        clearTimeout(this.delay);
        clearTimeout(this.copyTimer);
    }
    async load() {
        const id = ++this.requestId;
        try {
            const list = await cheatingDaddy.storage.getAllSessions(this.query);
            if (id === this.requestId) this.sessions = list;
        } catch {
            if (id === this.requestId) this.error = 'Could not load History.';
        }
    }
    async open(id) {
        this.error = '';
        const ticket = ++this.openId;
        const s = await cheatingDaddy.storage.getSession(id).catch(() => null);
        if (ticket !== this.openId || !this.isConnected) return;
        if (!s) {
            this.error = 'Session unavailable.';
            return;
        }
        this.listLimit = this.limit;
        this.scroll = this.shadowRoot.querySelector('.unified-page')?.scrollTop || 0;
        this.selected = s;
        this.items = timeline(s);
        this.showUnanswered = false;
        this.within = '';
        this.limit = 20;
        this.rename = false;
        this.confirm = false;
        await this.updateComplete;
        this.shadowRoot.querySelector('.unified-page').scrollTop = 0;
    }
    async back() {
        this.openId++;
        this.selected = null;
        this.limit = this.listLimit || 30;
        this.error = '';
        await this.updateComplete;
        this.shadowRoot.querySelector('.unified-page').scrollTop = this.scroll;
    }
    async edit(id, patch) {
        const r = await cheatingDaddy.storage.editSession(id, patch);
        if (!r.success) {
            this.error = 'Could not save this change.';
            return;
        }
        if (this.selected?.sessionId === id) this.selected = { ...this.selected, ...patch };
        this.rename = false;
        await this.load();
    }
    async deleteConfirmedSession() {
        if (!this.confirm || !this.selected) return;
        this.confirm = false;
        const r = await cheatingDaddy.storage.deleteSession(this.selected.sessionId);
        if (!r.success) {
            this.error = 'Could not delete session.';
            return;
        }
        await this.load();
        this.back();
    }
    async copy(text, id) {
        try {
            await navigator.clipboard.writeText(text);
            this.copied = id;
            clearTimeout(this.copyTimer);
            this.copyTimer = setTimeout(() => (this.copied = null), 1600);
        } catch {
            this.error = 'Could not copy to clipboard.';
        }
    }
    star(s) {
        return html`<button
            class="star ${s.pinned ? 'on' : ''}"
            aria-label=${s.pinned ? 'Unpin session' : 'Pin session'}
            title=${s.pinned ? 'Unpin' : 'Pin'}
            @click=${() => this.edit(s.sessionId, { pinned: !s.pinned })}
        >
            ${s.pinned ? '★' : '☆'}
        </button>`;
    }
    more(total) {
        return this.limit < total ? html`<button @click=${() => (this.limit += 30)}>Show more · ${total - this.limit} left</button>` : '';
    }
    list() {
        const rows = (this.sessions || [])
            .filter(s =>
                this.filter === 'Empty'
                    ? !s.usage.length
                    : this.filter === 'Pinned'
                      ? s.pinned
                      : this.filter === 'Screenshots'
                        ? s.screenAnalysisCount
                        : this.filter === 'Conversation'
                          ? s.messageCount
                          : s.usage.length || s.pinned
            )
            .sort((a, b) => Number(b.pinned) - Number(a.pinned));
        let group;
        return html`<div class="row">
                <div class="page-title">History</div>
                <small>${rows.length} sessions</small>
            </div>
            <div class="row">
                <input
                    type="search"
                    class="control"
                    placeholder="Search questions, answers or models"
                    aria-label="Search history"
                    .value=${this.query}
                    @input=${e => {
                        this.query = e.target.value;
                        this.limit = 30;
                        this.requestId++;
                        clearTimeout(this.delay);
                        this.delay = setTimeout(() => this.load(), 130);
                    }}
                />
                <select
                    class="control"
                    aria-label="Filter sessions"
                    @change=${e => {
                        this.filter = e.target.value;
                        this.limit = 30;
                    }}
                >
                    ${['All', 'Pinned', 'Conversation', 'Screenshots', 'Empty'].map(x => html`<option value=${x} ?selected=${x === this.filter}>${x === 'All' ? 'All activity' : x}</option>`)}
                </select>
            </div>
            <div>
                ${rows.slice(0, this.limit).map(s => {
                    const day = s.pinned ? 'Pinned' : date(s.createdAt);
                    const heading = day !== group;
                    group = day;
                    const details = [
                        s.profile,
                        s.messageCount ? s.messageCount + (s.messageCount === 1 ? ' reply' : ' replies') : '',
                        s.screenAnalysisCount ? s.screenAnalysisCount + (s.screenAnalysisCount === 1 ? ' screenshot' : ' screenshots') : '',
                        s.usage[0]?.provider !== 'Unrecorded' ? s.usage[0]?.provider : '',
                    ].filter(Boolean);
                    return html`${heading ? html`<div class="label day">${day}</div>` : ''}
                        <div class="item">
                            <button class="open" @click=${() => this.open(s.sessionId)}>
                                <span class="ellip title">${s.title || s.preview || (s.usage.length ? 'No visible answers' : 'Empty session')}</span>
                                <div class="row">
                                    <small class="ellip growing">${details.join(' · ')}</small
                                    ><small>${s.pinned ? date(s.createdAt) + ' · ' : ''}${time(s.createdAt)}</small>
                                </div></button
                            >${this.star(s)}
                        </div>`;
                })}
            </div>
            ${!rows.length ? html`<div class="empty">${!this.sessions ? 'Loading…' : this.query || this.filter !== 'All' ? 'No matching sessions.' : 'Your saved answers will appear here.'}</div>` : this.more(rows.length)}`;
    }
    detail() {
        const s = this.selected;
        const skipped = this.items.filter(i => i.unanswered).length;
        const items = this.items.filter(
            i =>
                (!i.unanswered || this.showUnanswered || this.within) &&
                [i.question, i.answer, i.model, i.source].join(' ').toLowerCase().includes(this.within.toLowerCase())
        );
        return html`<div class="row">
                <button class="link" @click=${this.back}>← History</button><small>${date(s.createdAt)} · ${time(s.createdAt)}</small>
            </div>
            <div class="row">
                ${
                    this.rename
                        ? html`<form
                              class="row growing"
                              @submit=${e => {
                                  e.preventDefault();
                                  this.edit(s.sessionId, { title: e.target.elements.title.value.trim() });
                              }}
                          >
                              <input class="control" name="title" aria-label="Session name" maxlength="120" .value=${s.title || ''} /><button>
                                  Save</button
                              ><button type="button" @click=${() => (this.rename = false)}>Cancel</button>
                          </form>`
                        : html` <div class="heading growing ellip">${s.title || s.profile || 'Session'}</div>
                              ${this.star(s)}<button @click=${() => (this.rename = true)}>Rename</button>
                              <button
                                  @click=${() =>
                                      this.copy(
                                          this.items
                                              .filter(i => !i.unanswered || this.showUnanswered)
                                              .map(i => [time(i.timestamp), i.question, i.answer].join('\n'))
                                              .join('\n\n'),
                                          'all'
                                      )}
                              >
                                  ${this.copied === 'all' ? 'Copied' : 'Copy all'}
                              </button>
                              <button class="danger" @click=${() => (this.confirm = true)}>Delete</button>`
                }
            </div>
            ${this.confirm ? html`<div class="row surface"><span>Delete this session and its usage records?</span><button @click=${() => (this.confirm = false)}>Cancel</button><button class="danger" @click=${this.deleteConfirmedSession}>Delete permanently</button></div>` : ''}
            ${
                s.customPrompt
                    ? html`<details>
                          <summary>Session instructions</summary>
                          <p>${s.customPrompt}</p>
                      </details>`
                    : ''
            }
            <div class="row">
                <input
                    class="control"
                    type="search"
                    placeholder="Find in session"
                    aria-label="Find in session"
                    .value=${this.within}
                    @input=${e => {
                        this.within = e.target.value;
                        this.limit = 20;
                    }}
                /><small>${items.filter(i => !i.unanswered).length} answers</small>
                ${skipped && !this.within ? html`<button @click=${() => (this.showUnanswered = !this.showUnanswered)}>${this.showUnanswered ? 'Hide' : 'Show'} ${skipped} unanswered</button>` : ''}
            </div>
            ${items.slice(0, this.limit).map(
                i =>
                    html`<article>
                        <div class="meta">
                            <small>${time(i.timestamp)} · ${i.source} ${i.model ? ' · ' + i.model : ''}</small
                            ><button @click=${() => this.copy(i.answer, i)}>${this.copied === i ? 'Copied' : 'Copy answer'}</button>
                        </div>
                        ${
                            i.transcription
                                ? html`<div class="question">${i.question}</div>`
                                : html`<details>
                                      <summary>Screen prompt</summary>
                                      <p>${i.question}</p>
                                  </details>`
                        }
                        <div class="answer"><saved-answer .answer=${i.answer || ''}></saved-answer></div>
                    </article>`
            )}
            ${!items.length ? html`<div class="empty">${this.within ? 'No matches.' : 'No answers saved.'}</div>` : this.more(items.length)}`;
    }
    render() {
        return html`${mathSheet}
            <section class="unified-page">
                <div class="unified-wrap">
                    ${this.error ? html`<div role="alert">${this.error}</div>` : ''}${this.selected ? this.detail() : this.list()}
                </div>
            </section>`;
    }
}
customElements.define('history-view', HistoryView);

class UsageView extends LitElement {
    static properties = {
        data: { state: true },
        days: { state: true },
        provider: { state: true },
        group: { state: true },
        failed: { state: true },
        limit: { state: true },
    };
    static styles = [
        shared,
        unifiedPageStyles,
        css`
            .stats {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(95px, 1fr));
                padding: 14px 0;
                gap: 12px;
                border-block: 1px solid var(--border);
            }
            .stats strong {
                display: block;
                font-size: 22px;
                letter-spacing: -0.03em;
                font-weight: 520;
            }
            .bar {
                height: 7px;
                border-radius: 5px;
                background: var(--border);
                margin: 7px 0 12px;
            }
            .bar div {
                height: 100%;
                background: linear-gradient(90deg, #497ac8, #86cbff);
                border-radius: inherit;
            }
            .control {
                width: auto;
            }
            .session {
                text-align: left;
                display: block;
                width: 100%;
                padding: 10px 6px;
                color: var(--text-primary);
                border-radius: 0;
            }
            .sessions {
                padding-bottom: 20px;
            }
            .tabs {
                border-bottom: 1px solid var(--border);
                padding-bottom: 6px;
            }
        `,
    ];
    constructor() {
        super();
        this.days = 7;
        this.provider = 'All';
        this.group = 'model';
        this.limit = 12;
    }
    async connectedCallback() {
        super.connectedCallback();
        try {
            this.data = await cheatingDaddy.storage.getAllSessions();
        } catch {
            this.failed = true;
        }
    }
    render() {
        const start = new Date();
        start.setHours(0, 0, 0, 0);
        start.setDate(start.getDate() - this.days + 1);
        const a = aggregate(this.data || [], this.days ? +start : 0, this.provider);
        const groups = breakdown(a.rows, this.group);
        const counts = new Map();
        for (const r of a.rows) counts.set(r.sessionId, (counts.get(r.sessionId) || 0) + 1);
        const sessions = this.data?.filter(s => counts.has(s.sessionId)) || [];
        return html`<div class="unified-page">
            <div class="unified-wrap">
                <div class="row">
                    <div class="page-title growing">Usage</div>
                    <select aria-label="Provider" class="control" @change=${e => (this.provider = e.target.value)}>
                        ${['All', ...new Set((this.data || []).flatMap(s => s.usage.map(x => x.provider)))].map(p => html`<option value=${p}>${p === 'All' ? 'All providers' : p}</option>`)}
                    </select>
                    <select aria-label="Period" class="control" @change=${e => (this.days = Number(e.target.value))}>
                        ${[
                            [1, 'Today'],
                            [7, 'Last 7 days'],
                            [30, 'Last 30 days'],
                            [0, 'All time'],
                        ].map(([days, label]) => html`<option value=${days} ?selected=${days === this.days}>${label}</option>`)}
                    </select>
                </div>
                ${
                    !this.data || !a.rows.length
                        ? html`<div class="empty">
                              ${this.failed ? 'Could not read usage.' : !this.data ? 'Loading usage…' : 'No activity in this period. Try a longer date range.'}
                          </div>`
                        : html` <div class="stats">
                                  ${[
                                      ['Requests', num(a.rows.length)],
                                      ['Sessions', num(a.sessions)],
                                      ['Reported tokens', a.tokenCount ? num(a.tokens) : '—'],
                                      ['Avg. response', a.average === null ? '—' : (a.average / 1000).toFixed(1) + 's'],
                                  ].map(([name, value]) => html`<div><small>${name}</small><strong>${value}</strong></div>`)}
                              </div>
                              <small
                                  >${a.legacy ? 'Includes older replies with incomplete tracking. ' : ''}Token counts available for ${a.tokenCount} of
                                  ${a.rows.length} requests. Counts reflect this app, not billing.</small
                              >
                              <div class="tabs">
                                  ${Object.entries({ model: 'Model', provider: 'Provider', source: 'Input', status: 'Outcome', profile: 'Profile', day: 'Date' }).map(([key, title]) => html`<button aria-pressed=${this.group === key} @click=${() => (this.group = key)}>${title}</button>`)}
                              </div>
                              <div>
                                  ${groups.map(
                                      g =>
                                          html`<div class="row">
                                                  <span class="growing ellip" title=${g.label}>${g.label}</span
                                                  ><small>${g.reported ? num(g.tokens) + ' tokens · ' : ''}${requests(g.count)}</small>
                                              </div>
                                              <div class="bar"><div style=${'width:' + (100 * g.count) / a.rows.length + '%'}></div></div>`
                                  )}
                              </div>
                              <div class="sessions">
                                  <div class="heading">Sessions</div>
                                  ${sessions.slice(0, this.limit).map(
                                      s =>
                                          html`<button class="line session" @click=${() => this.onOpen(s.sessionId)}>
                                              <div class="row">
                                                  <span class="ellip growing">${s.title || s.preview || s.profile}</span
                                                  ><small>${requests(counts.get(s.sessionId))} ↗</small>
                                              </div>
                                              <small>${date(s.createdAt)} · ${time(s.createdAt)} · ${s.profile}</small>
                                          </button>`
                                  )}
                                  ${sessions.length > this.limit ? html`<button @click=${() => (this.limit += 12)}>Show more</button>` : ''}
                              </div>`
                }
            </div>
        </div>`;
    }
}
customElements.define('usage-view', UsageView);
