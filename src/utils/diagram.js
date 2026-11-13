// System design diagrams drawn by Claude, on demand, from the conversation so far.
//
// Entirely separate from the answers: it has its own Claude session (Sonnet, medium effort, no tools) and only reads
// the conversation. Nothing here can slow down, change or break the OpenCode answers. Claude writes the diagram as
// SVG; the window shows it as a plain image (inside the app window, so it is hidden from screen sharing like the
// rest of the app).

const { ipcMain } = require('electron');
const { sendToRenderer } = require('./gemini');

const DIAGRAM_MODEL = 'sonnet'; // Sonnet 5.5
const DIAGRAM_EFFORT = 'low'; // with the short-thinking instruction: ~45-70 s per diagram (medium took ~2-3 min)
const CONVERSATION_MAX_CHARS = 24000; // the newest part of the conversation that is sent
const DIAGRAM_TIMEOUT_MS = 300000;
const MAX_SVG_CHARS = 400000;

const SYSTEM_PROMPT = `You draw system design diagrams for software engineering interviews.

You get a conversation between an interviewer and a candidate (and sometimes a focus from the candidate). Draw the
reference architecture diagram for the system being designed in it: the kind of diagram a senior engineer would put in
a design document or present on a whiteboard. If several systems come up, draw the one discussed most recently. If
the conversation has no system design topic, draw the architecture of the most recent technical topic.

Reply with exactly one standalone SVG document and nothing else: no explanation, no markdown fences.

Content
- Use the components, technologies and numbers the conversation actually mentions (for example Redis, PostgreSQL,
  Kafka, 10k requests per second). Fill obvious gaps with standard, sensible choices; never invent exotic ones.
- Typical structure, left to right: clients -> edge (DNS, CDN, load balancer, API gateway) -> application services ->
  caches, queues and streams -> databases and object storage -> async workers and external services. Leave out what
  does not apply.
- 8 to 18 components. Every component box has a short name (for example "Feed Service") and, where useful, a second
  smaller line with the technology or role (for example "Redis cluster, read-through").
- Group components into labelled zones with a light background: for example "Clients", "Edge", "Application tier",
  "Data tier", "Async processing".
- Arrows show the main flows, each labelled with what travels on it (for example "HTTPS", "gRPC", "publish event",
  "cache miss -> read", "replicate"). Number the main request path 1, 2, 3, ... in small circles on the arrows.
- A "Key design decisions" box in the bottom right with 3 to 5 short bullets (for example sharding key, replication
  and consistency, cache TTL and invalidation, rate limiting, how failures are handled).
- A title at the top (the system's name) with a one-line subtitle of the key requirements or numbers.

Style: clean, modern, industry standard
- viewBox="0 0 1600 1000", width="1600" height="1000", white background (a full-size white rect first).
- Font: font-family="Inter, Segoe UI, Helvetica, Arial, sans-serif". Title 30px bold, zone labels 15px bold uppercase
  with letter spacing, component names 16px semibold, second lines 12.5px, arrow labels 12px, all text dark slate
  (#1e293b) or slate (#475569). Nothing smaller than 12px.
- Components: rounded rectangles (rx 10), white fill, 1.5px stroke, with a 6px coloured strip on the left side.
  Colour by kind, consistently: clients #64748b, edge #7c3aed, services #2563eb, cache #dc2626, queues and streams
  #ea580c, databases and storage #059669, external services #ca8a04. Databases are drawn as cylinders.
- Zones: rounded rectangles with a very light tint of a neutral colour (#f8fafc) and a #e2e8f0 1px border.
- Arrows: #475569, 1.6px, with an arrowhead marker defined once in <defs>; dashed for asynchronous flows. Route them
  with straight or right-angled paths; they must not cross through component boxes. Put arrow labels on a small white
  background rect so they stay readable.
- A small legend (solid = synchronous, dashed = asynchronous, plus the colour meanings) in the bottom left.
- Lay everything out on this fixed grid (do not spend time inventing another one):
  - Title at (20, 45), subtitle at (20, 73).
  - Five zone columns, each 220 wide, from y=95 to y=705, at x = 20, 355, 690, 1025, 1360. Use as many columns as
    the system needs (merge or drop columns rather than cramming), zone label 25 px below the zone top.
  - Component boxes 190 x 66, 15 px in from the zone's left edge, in rows at y = 140, 255, 370, 485, 600.
  - Arrows between columns run through the 115 px gaps; put each label at the middle of its arrow.
  - Legend box at (20, 735), 580 x 150. "Key design decisions" box at (1000, 725), 580 x 225.
- No text may overlap anything or leave its box: component names at most 22 characters, second lines at most 26
  characters (shorten them rather than overflow), arrow labels at most 20 characters.

Technical rules
- Only these elements: svg, defs, style, marker, g, rect, circle, ellipse, line, polyline, polygon, path, text, tspan,
  title.
- Keep it compact so it is written quickly: one <style> block in <defs> with a few classes (for example .zone, .box,
  .name, .sub, .arrow, .async, .label) and class attributes on the elements, instead of repeating attributes. Aim for
  well under 20 KB. No comments.
- No scripts, no event handlers, no <image>, no <foreignObject>, no @import, no external fonts or links, no CSS
  animations.
- Escape &, < and > in text as &amp;, &lt; and &gt;. The SVG must be valid XML.

Speed matters: the candidate is in a live interview. Think only briefly (a few short lines): decide the components,
which grid cell each goes in and the main arrows, then write the SVG straight away. Do not draft or check coordinates
at length; the grid above already guarantees a clean layout.`;

let chatPromise = null; // one Claude session, started on first use and kept for the rest of the app run
let drawing = null; // the diagram being drawn right now
let drawCounter = 0;

function getChat() {
    if (!chatPromise) {
        chatPromise = require('./claudeai')
            .createChat({ model: DIAGRAM_MODEL, effort: DIAGRAM_EFFORT, systemPrompt: SYSTEM_PROMPT })
            .catch(error => {
                chatPromise = null; // try again next time
                throw error;
            });
    }
    return chatPromise;
}

function conversationText() {
    const { summary, messages } = require('./localai').getConversationForDiagram();
    const lines = messages.map(m => `${m.role === 'user' ? 'Interviewer' : 'Candidate'}: ${m.content}`);
    // newest part first, up to the budget, then back in order
    const kept = [];
    let size = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
        if (size + lines[i].length > CONVERSATION_MAX_CHARS && kept.length) break;
        kept.unshift(lines[i].slice(0, CONVERSATION_MAX_CHARS));
        size += lines[i].length;
    }
    return { summary, text: kept.join('\n\n') };
}

function extractSvg(text) {
    const start = text.search(/<svg[\s>]/i);
    const end = text.toLowerCase().lastIndexOf('</svg>');
    if (start === -1 || end === -1 || end < start) return null;
    return text.slice(start, end + 6);
}

// Shown as an <img>, so nothing in it could run anyway; this keeps the markup to plain drawing elements regardless
function sanitizeSvg(svg) {
    // An SVG shown as an image needs its namespace, or the image is blank
    if (!/<svg[^>]*\sxmlns=/i.test(svg)) svg = svg.replace(/<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    if (/xlink:/i.test(svg) && !/xmlns:xlink=/i.test(svg)) svg = svg.replace(/<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
    return (
        svg
            .replace(/<\?xml[^>]*>/gi, '')
            .replace(/<!DOCTYPE[^>]*>/gi, '')
            .replace(/<(script|foreignObject|iframe|object|embed|image|audio|video|canvas)\b[\s\S]*?<\/\1\s*>/gi, '')
            .replace(/<(script|foreignObject|iframe|object|embed|image|audio|video|canvas)\b[^>]*\/?>/gi, '')
            .replace(/@import[^;]*;?/gi, '')
            .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
            .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
            .replace(/url\(\s*['"]?(?!#)[^)]*\)/gi, 'none')
            // a bare & in a label ("R&D") makes the whole SVG invalid XML
            .replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;')
    );
}

async function drawDiagram(focus) {
    if (drawing) return { success: false, error: 'A diagram is already being drawn.' };
    const id = ++drawCounter;
    const { summary, text } = conversationText();
    if (!text && !summary && !focus) {
        return { success: false, error: 'Nothing to draw yet: the diagram is based on the conversation, which is still empty.' };
    }
    const prompt = [
        summary ? `Summary of the earlier part of the interview:\n${summary}` : '',
        text ? `The conversation so far:\n\n${text}` : '',
        focus ? `What the candidate wants the diagram to show: ${focus}` : '',
        'Draw the system design diagram now. Reply with only the SVG.',
    ]
        .filter(Boolean)
        .join('\n\n');

    let lastProgress = 0;
    const onText = partial => {
        const now = Date.now();
        if (now - lastProgress < 300) return;
        lastProgress = now;
        sendToRenderer('diagram-progress', { id, chars: partial.length });
    };

    const used = getChat();
    const run = (async () => {
        const chat = await used;
        let timer;
        const answer = await Promise.race([
            chat.ask([{ type: 'text', text: prompt }], focus ? `Diagram request: ${focus}` : 'Diagram request', onText),
            new Promise((_, reject) => {
                timer = setTimeout(() => reject(new Error('Claude took too long to draw the diagram. Try again.')), DIAGRAM_TIMEOUT_MS);
            }),
        ]).finally(() => clearTimeout(timer));
        const svg = extractSvg(String(answer || ''));
        if (!svg) throw new Error('Claude did not return a diagram. Try again.');
        if (svg.length > MAX_SVG_CHARS) throw new Error('The diagram came back too large. Try again with a narrower focus.');
        return sanitizeSvg(svg);
    })();
    drawing = run;
    try {
        const svg = await run;
        console.log(`[Diagram] Drawn (${svg.length} characters)`);
        return { success: true, svg };
    } catch (error) {
        console.warn('[Diagram] Failed:', error.message);
        return { success: false, error: error.message };
    } finally {
        drawing = null;
        // (unless a new interview already replaced the session, see cancelDrawing)
        if (chatPromise === used) freshSession();
    }
}

// A new interview starts: a diagram still being drawn for the last one is stopped, so it cannot block this one
function cancelDrawing() {
    if (!drawing) return;
    console.log('[Diagram] Stopping the diagram of the previous session');
    freshSession();
}

// Each diagram starts from a clean Claude session (earlier diagrams in its memory would only make it slower); the
// next one is started right away so the next click does not wait for it
function freshSession() {
    const used = chatPromise;
    chatPromise = null;
    used?.then(
        chat => chat.close(),
        () => {}
    );
    warmUp();
}

function warmUp() {
    getChat().catch(error => console.warn('[Diagram] Claude is not available:', error.message));
}

function setupDiagramIpcHandlers() {
    // started when an interview starts, so the first diagram does not wait for Claude to start
    ipcMain.handle('diagram-warm', async () => {
        cancelDrawing();
        warmUp();
        return true;
    });
    ipcMain.handle('draw-diagram', async (_event, focus) => {
        const cleanFocus = typeof focus === 'string' ? focus.trim().slice(0, 500) : '';
        return drawDiagram(cleanFocus);
    });
}

function closeDiagrams() {
    chatPromise?.then(
        chat => chat.close(),
        () => {}
    );
    chatPromise = null;
}

module.exports = { setupDiagramIpcHandlers, closeDiagrams, drawDiagram, sanitizeSvg, extractSvg, SYSTEM_PROMPT };
