// Short-lived, in-memory metadata only. Live sessions always verify their own account.
function createProviderCache(ttl = 60000) {
    const entries = new Map();
    function get(key, loader, force = false) {
        const old = entries.get(key);
        if (old && (old.pending || (!force && old.until > Date.now()))) return old.promise;
        const entry = { pending: true };
        entries.set(key, entry);
        entry.promise = Promise.resolve()
            .then(loader)
            .then(
                value => {
                    entry.pending = false;
                    entry.until = value?.error ? 0 : Date.now() + ttl;
                    return value;
                },
                error => {
                    if (entries.get(key) === entry) entries.delete(key);
                    throw error;
                }
            );
        return entry.promise;
    }
    return {
        get,
        clear() {
            entries.clear();
        },
    };
}
module.exports = { createProviderCache };
