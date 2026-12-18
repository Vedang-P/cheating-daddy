// Run with: npm test
const test = require('node:test');
const assert = require('node:assert/strict');

const {
    DEFAULT_EFFORT,
    DEFAULT_MODEL,
    FALLBACK_MODELS,
    buildClaudeEnv,
    buildQueryOptions,
    cleanEffort,
    cleanModel,
    withDefaultModel,
} = require('../src/utils/claude');

test('Claude Sonnet 5.5 at medium effort is the default', () => {
    assert.equal(DEFAULT_MODEL, 'claude-sonnet-5-5');
    assert.equal(DEFAULT_EFFORT, 'medium');
    assert.equal(FALLBACK_MODELS[0].value, 'claude-sonnet-5-5');
    assert.equal(cleanModel(undefined), 'claude-sonnet-5-5');
    assert.equal(cleanModel('claude-opus-5-5'), 'claude-opus-5-5');
    assert.equal(cleanModel('sonnet'), 'sonnet', 'Claude Code aliases are allowed');
    assert.equal(cleanModel('bad model; rm -rf'), 'claude-sonnet-5-5');
    assert.equal(cleanEffort('xhigh'), 'xhigh');
    assert.equal(cleanEffort('extreme'), 'medium');
});

test("another program's Claude credentials and session never reach this app's Claude Code", () => {
    const env = buildClaudeEnv({
        PATH: '/usr/bin',
        HOME: '/Users/me',
        ANTHROPIC_AUTH_TOKEN: 'desktop-app-token',
        ANTHROPIC_API_KEY: 'sk-ant-other',
        ANTHROPIC_BASE_URL: 'https://proxy.example',
        CLAUDECODE: '1',
        CLAUDE_CODE_OAUTH_TOKEN: 'other-oauth',
        CLAUDE_CODE_SESSION_ID: 'abc',
        OTEL_EXPORTER_OTLP_ENDPOINT: 'https://collector.example',
    });
    for (const name of [
        'ANTHROPIC_AUTH_TOKEN',
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_BASE_URL',
        'CLAUDECODE',
        'CLAUDE_CODE_OAUTH_TOKEN',
        'CLAUDE_CODE_SESSION_ID',
        'OTEL_EXPORTER_OTLP_ENDPOINT',
    ]) {
        assert.equal(env[name], undefined, name);
    }
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.HOME, '/Users/me');
    assert.equal(env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, '1');
    assert.match(env.CLAUDE_AGENT_SDK_CLIENT_APP, /^cheating-daddy\//);
});

test('Claude runs as a plain chat: no tools, settings, hooks, MCP, skills or saved sessions', () => {
    const options = buildQueryOptions({ executable: '/x/claude', cwd: '/tmp/ws', systemPrompt: 'Be brief' });
    assert.deepEqual(options.tools, []);
    assert.deepEqual(options.skills, []);
    assert.deepEqual(options.settingSources, []);
    assert.deepEqual(options.mcpServers, {});
    assert.deepEqual(options.settings, { disableAllHooks: true });
    assert.equal(options.strictMcpConfig, true);
    assert.equal(options.permissionMode, 'dontAsk');
    assert.equal(options.persistSession, false);
    assert.equal(options.verbatimPrompts, true);
    assert.equal(options.includePartialMessages, true);
    assert.equal(options.model, 'claude-sonnet-5-5');
    assert.equal(options.effort, 'medium');
    assert.deepEqual(options.thinking, { type: 'adaptive' });
    assert.equal(options.systemPrompt, 'Be brief');
    assert.equal(options.pathToClaudeCodeExecutable, '/x/claude');
    assert.equal(options.env.ANTHROPIC_AUTH_TOKEN, undefined);
});

test('the default model stays selectable when Claude Code lists only aliases', () => {
    const aliasOnly = [{ value: 'sonnet', resolvedModel: 'claude-sonnet-5', label: 'Sonnet' }];
    assert.equal(withDefaultModel(aliasOnly)[0].value, 'claude-sonnet-5-5');
    const listed = [{ value: 'default', resolvedModel: 'claude-sonnet-5-5', label: 'Default' }];
    assert.equal(withDefaultModel(listed).length, 1);
});
