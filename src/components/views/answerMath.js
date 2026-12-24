import katex from '../../../node_modules/katex/dist/katex.mjs';
import { html, css } from '../../assets/lit-core-2.7.4.min.js';

// Fonts are declared in index.html. Each shadow root also needs the layout rules.
export const mathSheet = html`<link rel="stylesheet" href="../node_modules/katex/dist/katex.min.css" />`;
export const mathStyles = css`
    /* Override the app's universal UI font without overriding KaTeX font classes. */
    :where(.katex) span {
        font-family: inherit;
    }
    .answer-display {
        display: block;
        max-width: 100%;
        overflow-x: auto;
        padding: 0.55em 0.25em;
        margin: 0.35em 0;
        box-sizing: border-box;
    }
    .answer-display .katex-display {
        margin: 0;
    }
    /* Break wide equations between complete terms. Keep fractions and powers intact. */
    .answer-display .katex-display > .katex {
        white-space: normal;
        text-align: center;
    }
    .answer-inline,
    .answer-display {
        font-weight: normal;
        word-break: normal;
        overflow-wrap: normal;
    }
    .answer-inline .katex {
        font-size: 1.09em;
    }
    .answer-display .katex {
        font-size: 1.16em;
    }
`;

// Tokenize before Markdown interprets TeX backslashes, underscores and line breaks.
// Code spans and fenced code are consumed by Marked's own tokenizers.
const delimiters = [
    [/^\\\[([\s\S]+?)\\\]/, true],
    [/^\\\((.+?)\\\)/, false],
    [/^\$\$([\s\S]+?)\$\$/, true],
    [/^\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)/, false],
    // Some earlier responses have the slashes on the inside of the brackets.
    [/^\[\\?[ \t]*\n([\s\S]+?)\\?\s*\n[ \t]*\](?!\()/, true],
];

export function installMath(marked) {
    marked.use({
        extensions: [
            {
                name: 'answerMath',
                level: 'inline',
                start(src) {
                    return src.search(/\\[[(]|\$|\[\\?[ \t]*\n/);
                },
                tokenizer(src) {
                    for (const [pattern, display] of delimiters) {
                        const match = pattern.exec(src);
                        if (!match) continue;
                        const tex = match[1].trim();
                        if (!tex || (src.startsWith('[') && !/[=^_\\]/.test(tex))) return;
                        return { type: 'answerMath', raw: match[0], tex, display };
                    }
                },
                renderer(token) {
                    const text = token.tex.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
                    return '<span class="answer-' + (token.display ? 'display' : 'inline') + '">' + text + '</span>';
                },
            },
        ],
    });
}

// Typeset only after cleaning model HTML. Never grant TeX access to URLs or HTML.
const mathSources = new WeakMap();

export function matchesBlock(previous, incoming) {
    return incoming?.isEqualNode(mathSources.get(previous) || previous);
}

export function typeset(root) {
    for (const node of root.querySelectorAll('span.answer-inline,span.answer-display')) {
        if (node.closest('pre,code') || node.childElementCount) continue;
        const tex = node.textContent;
        if (tex.length > 8192) continue;
        // Keep the original cleaned block for comparison during streaming so
        // appending a paragraph does not re-typeset earlier equations.
        let block = node;
        while (block.parentNode && block.parentNode !== root) block = block.parentNode;
        if (!mathSources.has(block)) mathSources.set(block, block.cloneNode(true));
        try {
            katex.render(tex, node, {
                displayMode: node.classList.contains('answer-display'),
                trust: false,
                throwOnError: true,
                maxExpand: 500,
                maxSize: 12,
            });
        } catch {
            // Leave incomplete or unsupported expressions readable until the next streaming update.
            node.textContent = tex;
        }
    }
}
