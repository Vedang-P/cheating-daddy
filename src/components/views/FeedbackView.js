import { html, css, LitElement } from '../../assets/lit-core-2.7.4.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

const FEEDBACK_FORM_URL = 'https://forms.gle/1JPoh81mUPkJMvje7';

export class FeedbackView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            button.control {
                cursor: pointer;
                width: auto;
            }
        `,
    ];

    render() {
        return html`<div class="unified-page">
            <div class="unified-wrap">
                <div class="page-title">Feedback</div>
                <section class="surface">
                    <div class="surface-title">Send feedback</div>
                    <p class="form-help">
                        The project's Google Form opens in your browser. Leave out private meeting details and account information.
                    </p>
                    <button class="control" @click=${() => window.require('electron').ipcRenderer.invoke('open-external', FEEDBACK_FORM_URL)}>
                        Open feedback form ↗
                    </button>
                </section>
            </div>
        </div>`;
    }
}

customElements.define('feedback-view', FeedbackView);
