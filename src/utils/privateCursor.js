// Private mouse cursor.
//
// Screen sharing (Zoom, Meet, Teams...) draws the mouse cursor itself, so the cursor would show up moving around over
// an empty-looking spot whenever it is over this window. While the cursor is over this window, the real cursor is
// hidden and this window draws its own cursor instead. The window is excluded from screen capture
// (setContentProtection), so the user sees a normal cursor and the shared screen shows none. Outside the window
// nothing changes. In click-through mode the real cursor is left alone (the clicks go to the app underneath).
//
// Loaded as a plain script before the components, so every shadow root gets the "no cursor" style from the start.
(function () {
    'use strict';

    const HIDE_RULE = '*, *::before, *::after { cursor: none !important; }';
    const sheet = new CSSStyleSheet();
    let enabled = true; // the preference; applied below once it is read
    let clickThrough = false;
    let inside = false;
    let shape = '';

    // Every shadow root (the Lit components) and the document carry the sheet, also after a component sets its styles
    const withSheet = list => [...Array.from(list || []).filter(s => s !== sheet), sheet];
    for (const proto of [ShadowRoot.prototype, Document.prototype]) {
        const descriptor = Object.getOwnPropertyDescriptor(proto, 'adoptedStyleSheets');
        if (!descriptor || !descriptor.set) continue;
        Object.defineProperty(proto, 'adoptedStyleSheets', {
            configurable: true,
            enumerable: descriptor.enumerable,
            get() {
                return descriptor.get.call(this);
            },
            set(value) {
                descriptor.set.call(this, withSheet(value));
            },
        });
    }
    const attachShadow = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
        const root = attachShadow.call(this, init);
        root.adoptedStyleSheets = [];
        return root;
    };
    document.adoptedStyleSheets = [];

    // The drawn cursor: standard shapes, white with a dark outline so it is visible on any background
    const SHAPES = {
        arrow: {
            hot: [1, 1],
            svg: '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 22 22"><path d="M1.5 1.5 L1.5 17.5 L5.6 13.6 L8.4 20 L11.2 18.8 L8.5 12.6 L14.2 12.6 Z" fill="#ffffff" stroke="#111111" stroke-width="1.3" stroke-linejoin="round"/></svg>',
        },
        hand: {
            hot: [7, 1],
            svg: '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="24" viewBox="0 0 22 24"><path d="M7 1.6c-1 0-1.8.8-1.8 1.8v9.2l-1.3-1.4c-.8-.8-2-.8-2.7 0-.7.7-.7 1.8 0 2.6l4.7 5.6c1.2 1.4 2.9 2.2 4.7 2.2h2.6c3.2 0 5.8-2.6 5.8-5.8v-4.6c0-1-.8-1.8-1.8-1.8-.4 0-.8.1-1.1.4-.2-.8-1-1.4-1.8-1.4-.5 0-.9.2-1.2.4-.3-.7-1-1.2-1.8-1.2-.4 0-.8.1-1.1.4V3.4C9 2.4 8.1 1.6 7 1.6z" fill="#ffffff" stroke="#111111" stroke-width="1.2" stroke-linejoin="round"/></svg>',
        },
        text: {
            hot: [6, 10],
            svg: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="20" viewBox="0 0 12 20"><path d="M2 1.5h3l1 1 1-1h3M6 2.5v15M2 18.5h3l1-1 1 1h3" fill="none" stroke="#111111" stroke-width="3" stroke-linecap="round"/><path d="M2 1.5h3l1 1 1-1h3M6 2.5v15M2 18.5h3l1-1 1 1h3" fill="none" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round"/></svg>',
        },
    };
    const cursor = document.createElement('div');
    cursor.id = 'private-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    cursor.style.cssText =
        'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;display:none;will-change:transform;filter:drop-shadow(0 1px 1px rgba(0,0,0,.35));';

    function setShape(name) {
        if (name === shape) return;
        shape = name;
        cursor.innerHTML = SHAPES[name].svg;
    }

    const CLICKABLE =
        'button, a, select, label, summary, [role="button"], [data-zoom], .clickable, .traffic-light, input[type="checkbox"], input[type="radio"], input[type="range"]';
    function shapeFor(event) {
        for (const node of event.composedPath()) {
            if (!(node instanceof Element)) continue;
            if (
                node.matches(
                    'textarea, [contenteditable="true"], input:not([type]), input[type="text"], input[type="password"], input[type="search"], input[type="email"], input[type="number"], input[type="url"]'
                )
            )
                return 'text';
            if (node.matches(CLICKABLE)) return node.matches(':disabled') ? 'arrow' : 'hand';
        }
        return 'arrow';
    }

    function apply() {
        const active = enabled && !clickThrough;
        sheet.replaceSync(active ? HIDE_RULE : '');
        cursor.style.display = active && inside ? 'block' : 'none';
    }

    window.addEventListener(
        'mousemove',
        event => {
            inside = true;
            if (!enabled || clickThrough) return;
            setShape(shapeFor(event));
            const [hx, hy] = SHAPES[shape].hot;
            cursor.style.transform = `translate(${event.clientX - hx}px, ${event.clientY - hy}px)`;
            if (cursor.style.display !== 'block') cursor.style.display = 'block';
        },
        { capture: true, passive: true }
    );
    // the cursor left the window
    document.addEventListener('mouseout', event => {
        if (event.relatedTarget) return;
        inside = false;
        cursor.style.display = 'none';
    });
    window.addEventListener('blur', () => {
        // keep showing it while the cursor is still over the window (it may hover without focus)
    });

    function mount() {
        if (!cursor.isConnected) document.documentElement.appendChild(cursor);
    }
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });

    setShape('arrow');
    apply();

    // click-through mode and the preference
    try {
        const { ipcRenderer } = window.require('electron');
        ipcRenderer.on('click-through-toggled', (_event, isOn) => {
            clickThrough = !!isOn;
            apply();
        });
        ipcRenderer.invoke('storage:get-preferences').then(
            result => {
                const prefs = result && result.success !== undefined ? result.data : result;
                if (prefs && prefs.privateCursor === false) {
                    enabled = false;
                    apply();
                }
            },
            () => {}
        );
    } catch {
        // not running inside Electron
    }

    // the element under a point, looking inside the components
    function deepElementAt(x, y) {
        let el = document.elementFromPoint(x, y);
        while (el && el.shadowRoot) {
            const inner = el.shadowRoot.elementFromPoint(x, y);
            if (!inner || inner === el) break;
            el = inner;
        }
        return el;
    }

    try {
        // the mouse helper took the cursor out of the window (cursorShield.js)
        window.require('electron').ipcRenderer.on('private-cursor-leave', () => {
            inside = false;
            cursor.style.display = 'none';
        });
    } catch {}

    window.privateCursor = {
        setEnabled(value) {
            enabled = !!value;
            apply();
            try {
                window.require('electron').ipcRenderer.invoke('cursor-shield-enabled', enabled);
            } catch {}
        },
        // is (x, y) on a part of the window that drags it (the top bar), not on a button in it
        dragRegionAt(x, y) {
            let el = deepElementAt(x, y);
            while (el) {
                const style = getComputedStyle(el);
                const region = style.getPropertyValue('-webkit-app-region') || style.webkitAppRegion || '';
                if (region === 'no-drag') return false;
                if (region === 'drag') return true;
                el = el.parentElement || (el.getRootNode && el.getRootNode().host) || null;
            }
            return false;
        },
        get state() {
            return { enabled, clickThrough, inside, shape, shown: cursor.style.display === 'block', hiding: sheet.cssRules.length > 0 };
        },
    };
})();
