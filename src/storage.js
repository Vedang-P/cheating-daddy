const fs = require('fs');
const path = require('path');
const os = require('os');

const CONFIG_VERSION = 1;

// Default values
const DEFAULT_CONFIG = {
    configVersion: CONFIG_VERSION,
    onboarded: false,
    layout: 'normal',
};

// Answers come from OpenCode ('opencode'), Claude Code, Codex or a model on this computer ('local')
const PROVIDER_MODES = ['opencode', 'claude', 'codex', 'local'];

const DEFAULT_PREFERENCES = {
    customPrompt: '',
    answerLength: 'normal',
    answerFormat: 'auto',
    providerMode: 'opencode',
    selectedProfile: 'interview',
    selectedImageQuality: 'medium',
    advancedMode: false,
    audioMode: 'speaker_only',
    fontSize: 20,
    backgroundTransparency: 0.8,
    localLlmModel: 'unsloth/Qwen3.5-4B-GGUF:Q4_K_M',
    whisperModel: 'tiny.en',
    opencodeModel: 'opencode/deepseek-v4.1-flash-free',
    opencodeVariant: '', // reasoning level; empty picks the model's fastest
    codexModel: 'gpt-6.1-terra',
    codexEffort: 'medium',
    claudeModel: 'claude-sonnet-5-5',
    claudeEffort: 'medium',
};

const DEFAULT_KEYBINDS = null; // null means use system defaults

// Get the config directory path based on OS
function getConfigDir() {
    const platform = os.platform();
    let configDir;

    if (platform === 'win32') {
        configDir = path.join(os.homedir(), 'AppData', 'Roaming', 'cheating-daddy-config');
    } else if (platform === 'darwin') {
        configDir = path.join(os.homedir(), 'Library', 'Application Support', 'cheating-daddy-config');
    } else {
        configDir = path.join(os.homedir(), '.config', 'cheating-daddy-config');
    }

    return configDir;
}

// File paths
function getConfigPath() {
    return path.join(getConfigDir(), 'config.json');
}

function getPreferencesPath() {
    return path.join(getConfigDir(), 'preferences.json');
}

function getKeybindsPath() {
    return path.join(getConfigDir(), 'keybinds.json');
}

function getHistoryDir() {
    return path.join(getConfigDir(), 'history');
}

// Helper to read JSON file safely
function readJsonFile(filePath, defaultValue) {
    try {
        if (fs.existsSync(filePath)) {
            const data = fs.readFileSync(filePath, 'utf8');
            return JSON.parse(data);
        }
    } catch (error) {
        console.warn(`Error reading ${filePath}:`, error.message);
    }
    return defaultValue;
}

// Helper to write JSON file safely: the new content goes to a temporary file that then replaces the old one,
// so a crash mid-write cannot leave a half-written file behind
function writeJsonFile(filePath, data) {
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    try {
        const dir = path.dirname(filePath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(temporaryPath, JSON.stringify(data, null, 2), 'utf8');
        fs.renameSync(temporaryPath, filePath);
        return true;
    } catch (error) {
        console.error(`Error writing ${filePath}:`, error.message);
        fs.rmSync(temporaryPath, { force: true });
        return false;
    }
}

// Check if we need to reset (no configVersion or wrong version)
function needsReset() {
    const configPath = getConfigPath();
    if (!fs.existsSync(configPath)) {
        return true;
    }

    try {
        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        return !config.configVersion || config.configVersion !== CONFIG_VERSION;
    } catch {
        return true;
    }
}

// Wipe and reinitialize the config directory
function resetConfigDir() {
    sessionIndex.clear();
    pendingRows.clear();
    const configDir = getConfigDir();

    console.log('Resetting config directory...');

    // Remove existing directory if it exists
    if (fs.existsSync(configDir)) {
        fs.rmSync(configDir, { recursive: true, force: true });
    }

    // Create fresh directory structure
    fs.mkdirSync(configDir, { recursive: true });
    fs.mkdirSync(getHistoryDir(), { recursive: true });

    // Initialize with defaults
    writeJsonFile(getConfigPath(), DEFAULT_CONFIG);
    writeJsonFile(getPreferencesPath(), DEFAULT_PREFERENCES);

    console.log('Config directory initialized with defaults');
}

// Initialize storage - call this on app startup
function initializeStorage() {
    if (needsReset()) {
        resetConfigDir();
    } else {
        // Ensure history directory exists
        const historyDir = getHistoryDir();
        if (!fs.existsSync(historyDir)) {
            fs.mkdirSync(historyDir, { recursive: true });
        }
    }
}

// ============ CONFIG ============

function getConfig() {
    const saved = readJsonFile(getConfigPath(), {});
    return { ...DEFAULT_CONFIG, ...saved };
}

function setConfig(config) {
    const current = getConfig();
    const updated = { ...current, ...config, configVersion: CONFIG_VERSION };
    return writeJsonFile(getConfigPath(), updated);
}

function updateConfig(key, value) {
    const config = getConfig();
    config[key] = value;
    return writeJsonFile(getConfigPath(), config);
}

// ============ PREFERENCES ============

function getPreferences() {
    const saved = readJsonFile(getPreferencesPath(), {});
    const preferences = { ...DEFAULT_PREFERENCES, ...saved };
    if (!Number.isFinite(preferences.fontSize) || preferences.fontSize < 12 || preferences.fontSize > 32)
        preferences.fontSize = DEFAULT_PREFERENCES.fontSize;
    const legacyWhisperModels = {
        'Xenova/whisper-tiny': 'tiny.en',
        'Xenova/whisper-base': 'base.en',
        'Xenova/whisper-small': 'small.en',
    };

    preferences.whisperModel = legacyWhisperModels[preferences.whisperModel] || preferences.whisperModel;
    // Modes this version no longer has (Gemini 'byok', 'cloud') fall back to OpenCode
    if (!PROVIDER_MODES.includes(preferences.providerMode)) {
        preferences.providerMode = DEFAULT_PREFERENCES.providerMode;
    }
    return preferences;
}

function setPreferences(preferences) {
    const current = getPreferences();
    const updated = { ...current, ...preferences };
    return writeJsonFile(getPreferencesPath(), updated);
}

function updatePreference(key, value) {
    const preferences = getPreferences();
    preferences[key] = value;
    return writeJsonFile(getPreferencesPath(), preferences);
}

// ============ KEYBINDS ============

function getKeybinds() {
    return readJsonFile(getKeybindsPath(), DEFAULT_KEYBINDS);
}

function setKeybinds(keybinds) {
    return writeJsonFile(getKeybindsPath(), keybinds);
}

// ============ HISTORY ============

function getSessionPath(sessionId) {
    if (typeof sessionId !== 'string' || !/^\d{1,16}$/.test(sessionId)) throw Error('Invalid session');
    return path.join(getHistoryDir(), `${sessionId}.json`);
}

const sessionIndex = new Map();
// Concurrent searches share reads. An edit, deletion or reset invalidates pending reads too.
const pendingRows = new Map();
function readRow(id) {
    if (pendingRows.has(id)) return pendingRows.get(id);
    const pending = fs.promises
        .readFile(getSessionPath(id), 'utf8')
        .then(raw => {
            if (pendingRows.get(id) === pending) sessionIndex.set(id, require('./utils/activity').indexSession(JSON.parse(raw), id));
        })
        .catch(() => {})
        .finally(() => {
            if (pendingRows.get(id) === pending) pendingRows.delete(id);
        });
    pendingRows.set(id, pending);
    return pending;
}
function saveSession(sessionId, data) {
    const file = getSessionPath(sessionId);
    sessionIndex.delete(sessionId);
    pendingRows.delete(sessionId);
    return writeJsonFile(file, { ...data, sessionId, createdAt: Number(sessionId), lastUpdated: Date.now() });
}
function editSession(sessionId, patch) {
    const session = getSession(sessionId);
    if (!session) return false;
    if (typeof patch?.title === 'string') session.title = patch.title.trim().slice(0, 120);
    if (typeof patch?.pinned === 'boolean') session.pinned = patch.pinned;
    sessionIndex.delete(sessionId);
    pendingRows.delete(sessionId);
    return writeJsonFile(getSessionPath(sessionId), session);
}

function getSession(sessionId) {
    return readJsonFile(getSessionPath(sessionId), null);
}

async function getAllSessions(query = '') {
    const files = await fs.promises.readdir(getHistoryDir());
    const ids = files
        .filter(f => /^\d{1,16}\.json$/.test(f))
        .map(f => f.slice(0, -5))
        .sort((a, b) => Number(b) - Number(a));
    const term = typeof query === 'string' ? query.slice(0, 250).trim().toLowerCase() : '';
    const missing = ids.filter(id => !sessionIndex.has(id));
    let next = 0;
    const worker = async () => {
        while (next < missing.length) await readRow(missing[next++]);
    };
    await Promise.all(Array.from({ length: Math.min(4, missing.length) }, worker));
    const matches = [];
    for (const id of ids) {
        const row = sessionIndex.get(id);
        if (row && (!term || row.search.includes(term))) matches.push(row.summary);
    }
    return matches;
}

function deleteSession(sessionId) {
    sessionIndex.delete(sessionId);
    pendingRows.delete(sessionId);
    const sessionPath = getSessionPath(sessionId);
    try {
        if (fs.existsSync(sessionPath)) {
            fs.unlinkSync(sessionPath);
            return true;
        }
    } catch (error) {
        console.error('Error deleting session:', error.message);
    }
    return false;
}

function deleteAllSessions() {
    sessionIndex.clear();
    pendingRows.clear();
    const historyDir = getHistoryDir();
    try {
        if (fs.existsSync(historyDir)) {
            const files = fs.readdirSync(historyDir).filter(f => f.endsWith('.json'));
            files.forEach(file => {
                fs.unlinkSync(path.join(historyDir, file));
            });
        }
        return true;
    } catch (error) {
        console.error('Error deleting all sessions:', error.message);
        return false;
    }
}

// ============ CLEAR ALL DATA ============

function clearAllData() {
    resetConfigDir();
    return true;
}

module.exports = {
    // Initialization
    initializeStorage,
    getConfigDir,

    // Config
    getConfig,
    setConfig,
    updateConfig,

    // Preferences
    getPreferences,
    setPreferences,
    updatePreference,

    // Keybinds
    getKeybinds,
    setKeybinds,

    // History
    editSession,
    saveSession,
    getSession,
    getAllSessions,
    deleteSession,
    deleteAllSessions,

    // Clear all
    clearAllData,
};
