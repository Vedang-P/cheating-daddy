import { installMath, matchesBlock, typeset } from './answerMath.js';

if (window.marked) installMath(window.marked);

// Answers are shown as HTML, by design: markdown plus any HTML the model writes (formatting, tables,
// colours, layout). This window can run Node code and the model reads screen content, so the few parts of
// HTML that can run code or reach the network are removed first: scripts, event handlers, frames, forms,
// non-web links and remote images. The page's content security policy blocks inline scripts as well.
const ALLOWED_TAGS = new Set([
    'P',
    'BR',
    'HR',
    'H1',
    'H2',
    'H3',
    'H4',
    'H5',
    'H6',
    'STRONG',
    'B',
    'EM',
    'I',
    'U',
    'S',
    'STRIKE',
    'DEL',
    'INS',
    'MARK',
    'SMALL',
    'BIG',
    'SUB',
    'SUP',
    'CODE',
    'PRE',
    'KBD',
    'SAMP',
    'VAR',
    'TT',
    'Q',
    'CITE',
    'ABBR',
    'DFN',
    'TIME',
    'BLOCKQUOTE',
    'UL',
    'OL',
    'LI',
    'DL',
    'DT',
    'DD',
    'TABLE',
    'THEAD',
    'TBODY',
    'TFOOT',
    'TR',
    'TH',
    'TD',
    'CAPTION',
    'COLGROUP',
    'COL',
    'A',
    'SPAN',
    'DIV',
    'FONT',
    'CENTER',
    'SECTION',
    'ARTICLE',
    'HEADER',
    'FOOTER',
    'ASIDE',
    'NAV',
    'MAIN',
    'FIGURE',
    'FIGCAPTION',
    'DETAILS',
    'SUMMARY',
    'WBR',
    'BDI',
    'BDO',
    'RUBY',
    'RT',
    'RP',
    'IMG',
]);
// Elements removed together with their content
const DROPPED_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'IFRAME',
    'FRAME',
    'FRAMESET',
    'OBJECT',
    'EMBED',
    'APPLET',
    'TEMPLATE',
    'NOSCRIPT',
    'SVG',
    'MATH',
    'TITLE',
    'TEXTAREA',
    'SELECT',
    'BUTTON',
    'INPUT',
    'FORM',
    'LINK',
    'META',
    'BASE',
    'VIDEO',
    'AUDIO',
    'SOURCE',
    'TRACK',
    'PICTURE',
    'CANVAS',
    'PORTAL',
]);
const GLOBAL_ATTRIBUTES = ['style', 'class', 'title', 'lang', 'dir', 'align', 'width', 'height'];
const TAG_ATTRIBUTES = {
    A: ['href'],
    IMG: ['src', 'alt'],
    OL: ['start', 'type', 'reversed'],
    TH: ['colspan', 'rowspan', 'scope'],
    TD: ['colspan', 'rowspan'],
    COL: ['span'],
    COLGROUP: ['span'],
    FONT: ['color', 'face', 'size'],
    DETAILS: ['open'],
    TIME: ['datetime'],
};
// Event handler attributes are stripped from opening tags before the text is parsed, so the parser never
// even creates them; the element pass below removes anything this misses. Text outside tags is untouched.
const OPENING_TAG_PATTERN = /<[a-z][^>]*>/gi;
const EVENT_HANDLER_PATTERN = /\s+on[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;

function stripEventHandlers(html) {
    return html.replace(OPENING_TAG_PATTERN, tag => tag.replace(EVENT_HANDLER_PATTERN, ''));
}

function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isSafeImageSource(src) {
    // Pictures embedded in the answer itself; a remote address could carry the conversation to another site
    return /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(src.trim());
}

function sanitizeAnswerHtml(html, container) {
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${stripEventHandlers(html)}</body>`, 'text/html');

    const clean = parent => {
        for (const node of Array.from(parent.childNodes)) {
            if (node.nodeType === Node.TEXT_NODE) continue;
            if (node.nodeType !== Node.ELEMENT_NODE) {
                node.remove();
                continue;
            }

            const tag = node.tagName.toUpperCase();
            if (DROPPED_TAGS.has(tag)) {
                node.remove();
                continue;
            }
            clean(node);
            if (!ALLOWED_TAGS.has(tag)) {
                // Unknown wrappers keep their (already cleaned) text
                node.replaceWith(...node.childNodes);
                continue;
            }

            const allowed = TAG_ATTRIBUTES[tag] || [];
            for (const attribute of Array.from(node.attributes)) {
                if (!GLOBAL_ATTRIBUTES.includes(attribute.name) && !allowed.includes(attribute.name)) node.removeAttribute(attribute.name);
            }
            if (tag === 'A' && !/^(https?:|mailto:|#)/i.test((node.getAttribute('href') || '').trim())) {
                node.removeAttribute('href');
            }
            if (tag === 'IMG' && !isSafeImageSource(node.getAttribute('src') || '')) {
                // Keep what the picture was, as text
                node.replaceWith(doc.createTextNode(node.getAttribute('alt') || ''));
                continue;
            }
            // Styles may format the answer but not load anything
            if (/url\s*\(|expression\s*\(|@import/i.test(node.getAttribute('style') || '')) {
                node.removeAttribute('style');
            }
        }
    };

    // Preserve the already sanitized prefix. Only newly cleaned nodes enter
    // the live document. Parse the complete markdown so a closing fence or
    // reference can still change earlier blocks.
    let current = container.firstChild;
    while (current && matchesBlock(current, doc.body.firstChild)) {
        current = current.nextSibling;
        doc.body.firstChild.remove();
    }
    clean(doc.body);
    typeset(doc.body);
    while (current) {
        const next = current.nextSibling;
        current.remove();
        current = next;
    }
    const fragment = document.createDocumentFragment();
    while (doc.body.firstChild) fragment.append(doc.body.firstChild);
    container.append(fragment);
}

export function renderAnswer(content, container) {
    // Markdown treats a number followed by punctuation as an empty ordered list.
    if (/^\s*\d+[.)]\s*$/.test(content)) {
        container.textContent = content.trim();
        return;
    }
    let rendered;
    if (typeof window !== 'undefined' && window.marked) {
        try {
            rendered = window.marked.parse(content, { breaks: true, gfm: true, headerIds: false });
        } catch (error) {
            console.warn('Error parsing markdown:', error);
        }
    }
    sanitizeAnswerHtml(rendered ?? escapeHtml(content), container);
}
