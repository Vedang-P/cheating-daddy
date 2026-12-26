import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

const go = window.require('./utils/go-estimates.json');
const { minutes } = window.require('./utils/limits');
const requestScale = n => (100 * Math.log10(n / 10)) / Math.log10(200000 / 10);
const providers = { codex: 'Codex', claude: 'Claude', opencode: 'OpenCode', local: 'Local' };
function duration(n) {
    if (n < 1) return '<1m';
    return [n >= 60 ? Math.floor(n / 60) + 'h' : '', n % 60 ? (n % 60) + 'm' : ''].filter(Boolean).join(' ');
}
function bar(percent, gold = false) {
    return html`<div class="rail" aria-hidden="true">
        <div class=${gold ? 'gold' : 'blue'} style=${'width:' + Math.max(0, Math.min(100, percent)) + '%'}></div>
    </div>`;
}
class LimitsView extends LitElement {
    static properties = { provider: { state: true }, data: { state: true }, pace: { state: true }, search: { state: true }, stamp: { state: true } };
    static styles = [
        unifiedPageStyles,
        css`
            .unified-wrap {
                font-size: 13px;
                color: var(--text-primary);
                font-variant-numeric: tabular-nums;
                gap: 14px;
                line-height: 1.45;
            }
            .row,
            nav {
                display: flex;
                align-items: center;
                gap: 10px;
                justify-content: space-between;
                flex-wrap: wrap;
            }
            nav {
                justify-content: flex-start;
                gap: 4px;
                border-bottom: 1px solid var(--border);
            }
            button {
                border: 0;
                background: transparent;
                color: var(--text-secondary);
                padding: 7px 9px;
                font-size: 13px;
                cursor: pointer;
                border-radius: 6px;
            }
            button:hover,
            button[aria-pressed='true'] {
                background: var(--bg-elevated);
                color: var(--text-primary);
            }
            nav button {
                border-bottom: 2px solid transparent;
                border-radius: 5px 5px 0 0;
            }
            nav button[aria-pressed='true'] {
                border-color: #78b7fa;
            }
            .sub,
            small {
                color: var(--text-secondary);
                font-size: 12px;
            }
            .rail {
                height: 7px;
                background: var(--border);
                border-radius: 4px;
                overflow: hidden;
                margin: 7px 0;
            }
            .blue,
            .gold {
                height: 100%;
                background: linear-gradient(90deg, #427ec2, #8ecbff);
                border-radius: 4px;
            }
            .gold {
                background: linear-gradient(90deg, #a17d46, #f1d294);
            }
            .windows {
                display: grid;
                grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
                gap: 10px;
            }
            .percent {
                font-size: 21px;
                letter-spacing: -0.5px;
            }
            .control {
                width: 155px;
                max-width: 100%;
                padding: 6px 9px;
                font-size: 12px;
            }
            .line {
                border-bottom: 1px solid var(--border);
                padding: 10px 0;
            }
            .plan {
                display: grid;
                grid-template-columns: 52px minmax(35px, 1fr) 72px 75px;
                gap: 8px;
                align-items: center;
                font-size: 12px;
            }
            .axis {
                position: relative;
                height: 18px;
            }
            .axis span {
                position: absolute;
                transform: translateX(-50%);
                color: var(--text-secondary);
                font-size: 11px;
            }
            .num {
                text-align: right;
            }
            strong {
                font-weight: 550;
            }
            .link {
                color: var(--link);
                padding: 0;
            }
            .selected {
                color: var(--link);
                font-size: 11px;
                margin-left: 6px;
            }
            .pace {
                font-weight: 500;
            }
            .models {
                padding-bottom: 18px;
            }
            .eta {
                color: var(--text-primary);
            }
        `,
    ];
    constructor() {
        super();
        this.pace = 5;
        this.search = '';
        this.generation = 0;
    }
    async connectedCallback() {
        super.connectedCallback();
        const prefs = await cheatingDaddy.storage.getPreferences();
        if (this.isConnected) this.load(prefs.providerMode || 'codex');
    }
    disconnectedCallback() {
        this.generation++;
        clearTimeout(this.timer);
        super.disconnectedCallback();
    }
    async load(provider, force = false) {
        clearTimeout(this.timer);
        const id = ++this.generation;
        this.provider = provider;
        if (!force) this.data = null;
        this.search = '';
        if (!['claude', 'codex'].includes(provider)) return;
        try {
            const result = await cheatingDaddy.readLimits(provider, force);
            if (id !== this.generation) return;
            this.data = result;
            this.stamp = new Date(result.checkedAt || Date.now());
            const ends = result.windows?.map(w => w.end).filter(Boolean) || [];
            if (ends.length)
                this.timer = setTimeout(() => this.load(provider, true), Math.min(2147483647, Math.max(5000, Math.min(...ends) - Date.now() + 1000)));
        } catch {
            if (id === this.generation) this.data = { error: 'Could not check usage. Try refreshing.' };
        }
    }
    pacePicker() {
        return html`<div class="row">
            <label class="pace" for="pace">Call pace <small>· ${60 / this.pace} requests/min</small></label>
            <select id="pace" class="control" @change=${e => (this.pace = Number(e.target.value))}>
                ${[5, 10, 15, 30, 60, 120].map(s => html`<option value=${s} ?selected=${s === this.pace}>One every ${s < 60 ? s + ' sec' : s / 60 + ' min'}</option>`)}
            </select>
        </div>`;
    }
    subscriptions() {
        const d = this.data;
        if (!d) return html`<div class="sub">Checking your account…</div>`;
        if (d.error) return html`<div class="surface">${d.error}</div>`;
        return html` <div class="row">
                <strong>Shared allowance</strong><small>Checked ${this.stamp.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</small>
            </div>
            ${
                d.windows?.length
                    ? html`<div class="windows">
                          ${d.windows.map(w => {
                              const left = Number((100 - w.used).toFixed(1));
                              return html`<div class="surface">
                                  <div class="row"><strong>${w.label}</strong><span class="percent">${left}%</span></div>
                                  ${bar(left)}<small
                                      >Remaining${w.end ? ' · resets ' + new Date(w.end).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''}</small
                                  >
                              </div>`;
                          })}
                      </div>`
                    : html`<div class="surface">No current usage windows reported by ${providers[this.provider]}.</div>`
            }
            ${this.pacePicker()}
            <div class="sub">
                A dash means there is too little usage data for this model and effort. A 5-second pace assumes every screenshot check sends a request.
            </div>
            <div class="models">
                <div class="row"><strong>Model · ${d.effort} effort</strong><small>Estimated call time</small></div>
                ${[...(d.models || [])]
                    .sort((a, b) => Number(b.value === d.selected) - Number(a.value === d.selected))
                    .map(
                        m =>
                            html`<div class="row line">
                                <span>${m.label}${m.value === d.selected ? html`<span class="selected">Selected</span>` : ''}</span>
                                <span class="sub"
                                    >${m.budget == null ? '—' : m.budget === 0 ? 'No full request left' : html`<small>${m.count} replies sampled · </small><strong class="eta">~${duration(minutes(m.budget, this.pace))}</strong>`}</span
                                >
                            </div>`
                    )}
            </div>
            <div class="sub">
                Estimates need at least 3 replies and a 2 percentage point change within one window. Samples stay in memory until quit. Other
                workspace activity, images, answer length and resets can change the estimate.
            </div>`;
    }
    openCode() {
        const rows = go.filter(([name]) => name.toLowerCase().includes(this.search.trim().toLowerCase()));
        return html`<div class="row">
                <strong>Go & Go Plus</strong
                ><button class="link" @click=${() => this.onExternalLink('https://opencode.ai/console/go')}>OpenCode estimates ↗</button>
            </div>
            <div class="sub">
                Full 5-hour window · Dec 26, 2026 snapshot. Models share the plan allowance. Free models have no verified request count here.
            </div>
            ${this.pacePicker()}
            <div class="sub">
                Bars compare estimated requests on a log scale. 5h+ covers the full window at this pace. Prior usage, images and other caps can
                shorten it.
            </div>
            <div class="models">
                <div class="row">
                    <input
                        class="control"
                        type="search"
                        aria-label="Find model"
                        placeholder="Find model"
                        .value=${this.search}
                        @input=${e => (this.search = e.target.value)}
                    /><small>Requests / 5h　 Call time</small>
                </div>
                <div class="plan">
                    <span></span>
                    <div class="axis">
                        ${[100, 1000, 10000, 100000].map(n => html`<span style=${'left:' + requestScale(n) + '%'}>${n < 1000 ? n : n / 1000 + 'k'}</span>`)}
                    </div>
                </div>
                ${
                    rows.length
                        ? rows.map(
                              ([name, a, b]) =>
                                  html`<div class="line">
                                      <strong>${name}</strong> ${[a, b].map((n, i) => {
                                          const t = minutes(n, this.pace);
                                          return html`<div class="plan">
                                              <small>${i ? 'Go Plus' : 'Go'}</small>${bar(requestScale(n), i === 1)}<span class="num"
                                                  >${n.toLocaleString()}</span
                                              ><strong class="num">${t >= 300 ? '5h+' : '~' + duration(t)}</strong>
                                          </div>`;
                                      })}
                                  </div>`
                          )
                        : html`<div class="line">No matching estimate.</div>`
                }
            </div>`;
    }
    render() {
        return html`<section class="unified-page">
            <div class="unified-wrap">
                <div class="row">
                    <div class="page-title">Limits</div>
                    ${['codex', 'claude'].includes(this.provider) ? html`<button ?disabled=${!this.data} @click=${() => this.load(this.provider, true)}>↻ Refresh</button>` : ''}
                </div>
                <nav>
                    ${Object.entries(providers).map(([id, name]) => html`<button aria-pressed=${id === this.provider} @click=${() => this.load(id)}>${name}</button>`)}
                </nav>
                ${this.provider === 'opencode' ? this.openCode() : this.provider === 'local' ? html`<div class="surface">Local models run on your computer without a provider quota. Call time depends on power and available system resources.</div>` : this.subscriptions()}
            </div>
        </section>`;
    }
}
customElements.define('limits-view', LimitsView);
