// Saved usage is one record per completed application request, not provider billing.
const { isNoChange } = require('./autoScreenshots');
function timeline(session) {
    return [
        ...(session.conversationHistory || []).map(t => ({
            ...t,
            source: t.source || 'Conversation',
            question: t.transcription,
            answer: t.ai_response,
        })),
        ...(session.screenAnalysisHistory || []).map(t => ({ ...t, source: t.source || 'Screenshot', question: t.prompt, answer: t.response })),
    ]
        .map(item => {
            if (item.prompt?.startsWith('Automatic screenshot from a screen feed') && item.prompt.includes('NO_CHANGE'))
                item.question = 'Automatic screenshot';
            if (isNoChange(item.answer)) {
                item.unanswered = true;
                item.answer = 'No answer was returned.';
            }
            return item;
        })
        .sort((a, b) => a.timestamp - b.timestamp);
}
function indexSession(session, sessionId) {
    const items = timeline(session);
    const answered = items.filter(i => !i.unanswered);
    const preview = answered.find(x => x.transcription)?.question || answered[0]?.answer || items[0]?.question || '';
    const usage = Array.isArray(session.usage)
        ? session.usage
        : items.map(i => ({
              timestamp: i.timestamp,
              source: i.source,
              model: i.model || 'Unrecorded',
              provider: 'Unrecorded',
              status: i.unanswered ? 'suppressed' : 'answered',
              legacy: true,
          }));
    const summary = {
        sessionId,
        createdAt: session.createdAt || Number(sessionId),
        lastUpdated: session.lastUpdated,
        profile: session.profile || 'Session',
        title: session.title || '',
        pinned: Boolean(session.pinned),
        preview: preview
            .replace(/<[^>]*>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 140),
        messageCount: answered.filter(i => i.transcription).length,
        screenAnalysisCount: answered.filter(i => !i.transcription).length,
        usage,
    };
    const search = [
        summary.title,
        summary.profile,
        new Date(summary.createdAt).toLocaleDateString(),
        ...items.flatMap(i => [i.question, i.answer]),
        ...usage.flatMap(i => [i.model, i.source, i.provider]),
    ]
        .join(' ')
        .toLowerCase();
    return { summary, search };
}
function aggregate(sessions, from = 0, provider = 'All') {
    const rows = sessions.flatMap(s =>
        s.usage
            .filter(u => u.timestamp >= from && (!provider || provider === 'All' || u.provider === provider))
            .map(u => ({ ...u, sessionId: s.sessionId, profile: s.profile }))
    );
    const measured = rows.filter(x => Number.isFinite(x.tokens));
    const times = rows.filter(x => x.status === 'answered' && Number.isFinite(x.ms));
    return {
        rows,
        sessions: new Set(rows.map(x => x.sessionId)).size,
        legacy: rows.filter(x => x.legacy).length,
        tokenCount: measured.length,
        tokens: measured.reduce((n, x) => n + x.tokens, 0),
        average: times.length ? times.reduce((n, x) => n + x.ms, 0) / times.length : null,
    };
}
function breakdown(rows, key) {
    const groups = new Map();
    for (const row of rows) {
        const label =
            key === 'day'
                ? new Date(row.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
                : row[key] || 'Unrecorded';
        const group = groups.get(label) || { label, count: 0, tokens: 0, reported: 0, time: 0 };
        group.count++;
        group.time = Math.max(group.time, row.timestamp);
        if (Number.isFinite(row.tokens)) {
            group.tokens += row.tokens;
            group.reported++;
        }
        groups.set(label, group);
    }
    return [...groups.values()].sort((a, b) => (key === 'day' ? b.time - a.time : b.count - a.count));
}
module.exports = { timeline, indexSession, aggregate, breakdown };
