// Only normalized windows and aggregate usage stay in memory. No prompts or account identifiers.
const samples = new Map();
function windowRow(label, used, end, scope = '') {
    if (!Number.isFinite(used) || used < 0 || used > 100) return null;
    return { label, used, end: Number.isFinite(end) && end > 0 ? end : null, scope };
}
function codexWindows(data) {
    const limits = data?.rateLimits;
    return [limits?.primary, limits?.secondary]
        .map(w => {
            if (!w || !Number.isFinite(w.windowDurationMins)) return null;
            const mins = w.windowDurationMins;
            return windowRow(
                mins % 1440 === 0 ? mins / 1440 + ' day' : mins % 60 === 0 ? mins / 60 + ' hour' : mins + ' min',
                w.usedPercent,
                w.resetsAt * 1000
            );
        })
        .filter(Boolean);
}
function claudeWindows(data) {
    const limits = data?.rate_limits;
    if (!limits) return [];
    const row = (name, w, scope) =>
        windowRow(name, w?.utilization === 100 ? 100 : (w?.utilization_precise ?? w?.utilization), Date.parse(w?.resets_at), scope);
    return [
        row('5 hour', limits.five_hour),
        row('7 day', limits.seven_day),
        row('7 day · Opus', limits.seven_day_opus, 'opus'),
        row('7 day · Sonnet', limits.seven_day_sonnet, 'sonnet'),
        ...(limits.model_scoped || []).filter(w => w?.display_name).map(w => row('7 day · ' + w.display_name, w, w.display_name.toLowerCase())),
    ].filter(Boolean);
}
function estimate(windows, sample, now = Date.now()) {
    const relevant = windows.filter(w => !w.scope || sample?.model.toLowerCase().includes(w.scope));
    if (relevant.some(w => w.used === 100 && (!w.end || w.end > now))) return 0;
    if (!sample || sample.count < 3) return null;
    const budgets = [];
    for (const w of relevant) {
        const prior = sample.before.find(x => x.label === w.label && x.end === w.end);
        const after = sample.after.find(x => x.label === w.label && x.end === w.end);
        if (!prior || !after || !w.end || w.end <= now || w.used < after.used || after.used - prior.used < 2) continue;
        budgets.push(Math.floor(((100 - w.used) * sample.count) / (after.used - prior.used)));
    }
    return budgets.length ? Math.min(...budgets) : null;
}
function tracker(provider, model, effort, read) {
    let initial,
        count = 0,
        busy = false,
        last = 0;
    return async function observe(answered = false) {
        if (answered) count++;
        if (busy || Date.now() - last < 30000 || (initial && count - initial.count < 3)) return;
        last = Date.now();
        busy = true;
        const n = count;
        try {
            const rows = await read();
            if (!rows.length || n !== count) return;
            if (!initial || rows.some(r => !initial.rows.some(i => i.label === r.label && i.end === r.end && i.used <= r.used))) {
                initial = { rows, count: n };
                return;
            }
            const sample = { model, effort, before: initial.rows, after: rows, count: n - initial.count };
            if (estimate(rows, sample) !== null) samples.set(JSON.stringify([provider, model, effort]), sample);
        } catch {
        } finally {
            busy = false;
        }
    };
}
function report(provider, models, effort, windows) {
    const rows = windows.filter(w => !w.end || w.end > Date.now());
    return {
        windows: rows,
        models: models.map(({ value, label }) => {
            const sample = samples.get(JSON.stringify([provider, value, effort]));
            const budget = estimate(rows, sample || { model: value, count: 0 });
            return { value, label, budget, count: budget !== null ? sample?.count : null };
        }),
    };
}
function minutes(requests, seconds) {
    if (!Number.isFinite(requests) || requests < 0 || !Number.isFinite(seconds) || seconds <= 0) return null;
    return Math.floor((requests * seconds) / 60);
}
module.exports = { clearSamples: () => samples.clear(), codexWindows, claudeWindows, estimate, tracker, report, minutes };
