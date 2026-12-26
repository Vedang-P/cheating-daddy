const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const storage = require('../src/storage');
test('History keeps date order, shares overlapping reads and invalidates changed rows', async t => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'history-unit-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    t.mock.method(os, 'homedir', () => temp);
    assert.ok(storage.getConfigDir().startsWith(temp + path.sep));
    storage.initializeStorage();
    storage.setPreferences({ fontSize: 'medium' });
    assert.equal(storage.getPreferences().fontSize, 20);
    storage.setPreferences({ fontSize: 24 });
    assert.equal(storage.getPreferences().fontSize, 24);
    for (let i = 1; i <= 18; i++) storage.saveSession(String(i), { title: 'Sample ' + i });
    const read = fs.promises.readFile.bind(fs.promises);
    let pending = 0,
        peak = 0;
    const reads = t.mock.method(fs.promises, 'readFile', async (...args) => {
        peak = Math.max(++pending, peak);
        try {
            const data = await read(...args);
            await new Promise(r => setTimeout(r, 10));
            return data;
        } finally {
            pending--;
        }
    });
    const [all, found] = await Promise.all([storage.getAllSessions(), storage.getAllSessions('sample 18')]);
    assert.equal(reads.mock.callCount(), 18);
    assert.equal(all.length, 18);
    assert.equal(all[0].sessionId, '18');
    assert.equal(found.length, 1);
    assert.ok(peak > 1 && peak <= 4);
    storage.editSession('18', { title: 'Edited' });
    storage.deleteSession('17');
    assert.equal((await storage.getAllSessions('Edited')).length, 1);
    assert.equal((await storage.getAllSessions()).length, 17);
    assert.equal(reads.mock.callCount(), 19);
});
