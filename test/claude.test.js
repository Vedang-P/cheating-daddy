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
    modelNameFromId,
    toModelChoices,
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

// What Claude Code 2.1.352 reports (initializationResult().models), shortened
const CLAUDE_CODE_MODELS = [
    {
        value: 'default',
        resolvedModel: 'claude-opus-5-5',
        displayName: 'Default (recommended)',
        description: 'Use the default model (currently Opus 5.5) · $4/$20 per Mtok',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
        value: 'opus',
        resolvedModel: 'claude-opus-5-5',
        displayName: 'Opus',
        description: 'Opus 5.5 · For complex work and everyday tasks · $4/$20 per Mtok',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
        value: 'fable',
        resolvedModel: 'claude-fable-5-2',
        displayName: 'Fable',
        description: 'Fable 5.2 · For your toughest challenges · $8/$40 per Mtok',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
        value: 'sonnet',
        resolvedModel: 'claude-sonnet-5-5',
        displayName: 'Sonnet',
        description: 'Sonnet 5.5 · Most efficient for simpler tasks · $2/$10 per Mtok',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
        value: 'haiku',
        resolvedModel: 'claude-haiku-5-5',
        displayName: 'Haiku',
        description: 'Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok ($0.50/$2.50 for prompts over 100k)',
        supportsEffort: true,
        supportedEffortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
];

test("Claude Code's models are listed once each, by full name and model id, with every effort level", () => {
    const choices = toModelChoices(CLAUDE_CODE_MODELS);
    assert.deepEqual(
        choices.map(choice => [choice.value, choice.label]),
        [
            ['claude-opus-5-5', 'Claude Opus 5.5'],
            ['claude-fable-5-2', 'Claude Fable 5.2'],
            ['claude-sonnet-5-5', 'Claude Sonnet 5.5'],
            ['claude-haiku-5-5', 'Claude Haiku 5.5'],
        ]
    );
    for (const choice of choices) assert.deepEqual(choice.efforts, ['low', 'medium', 'high', 'xhigh', 'max'], choice.label);
    assert.deepEqual(choices[0].aliases, ['opus', 'default'], 'saved "default" and "opus" choices still find Opus');
    assert.equal(choices[2].description, 'Most efficient for simpler tasks', 'no repeated name or API prices');
    assert.equal(choices[3].description, 'Fastest for quick answers');
});

test('model names come from the model id, or else from the description', () => {
    assert.equal(modelNameFromId('claude-sonnet-5-5'), 'Claude Sonnet 5.5');
    assert.equal(modelNameFromId('claude-opus-5'), 'Claude Opus 5');
    assert.equal(modelNameFromId('claude-haiku-4-5-20251001'), 'Claude Haiku 4.5');
    assert.equal(modelNameFromId('claude-opus-4-20250514'), 'Claude Opus 4');
    assert.equal(modelNameFromId('claude-sonnet-5-5[1m]'), 'Claude Sonnet 5.5 (1M context)');
    assert.equal(modelNameFromId('sonnet'), null);

    const [noId] = toModelChoices([{ value: 'opus', displayName: 'Opus', description: 'Opus 6 · Newest' }]);
    assert.equal(noId.label, 'Claude Opus 6');
    assert.equal(noId.value, 'opus');
    const [defaultOnly] = toModelChoices([{ value: 'default', displayName: 'Default', description: 'Use the default model (currently Fable 6)' }]);
    assert.equal(defaultOnly.label, 'Claude Fable 6');
    const [bare] = toModelChoices([{ value: 'mystery', displayName: 'Mystery model', description: '' }]);
    assert.equal(bare.label, 'Mystery model');
});

test('effort levels follow what Claude Code reports for each model', () => {
    const [unreported, partial, none] = toModelChoices([
        { value: 'claude-sonnet-6', displayName: 'Sonnet', description: '' },
        { value: 'claude-haiku-6', displayName: 'Haiku', description: '', supportedEffortLevels: ['high', 'low', 'turbo'] },
        { value: 'claude-tiny-1', displayName: 'Tiny', description: '', supportsEffort: false },
    ]);
    assert.deepEqual(unreported.efforts, ['low', 'medium', 'high', 'xhigh', 'max']);
    assert.deepEqual(partial.efforts, ['low', 'high'], 'kept in order; unknown levels dropped');
    assert.deepEqual(none.efforts, []);
});

test('the default model stays selectable when Claude Code does not list it', () => {
    const withoutSonnet = toModelChoices([CLAUDE_CODE_MODELS[1]]);
    assert.equal(withDefaultModel(withoutSonnet)[0].value, 'claude-sonnet-5-5');
    assert.equal(withDefaultModel(withoutSonnet).length, 2);
    const listed = toModelChoices(CLAUDE_CODE_MODELS);
    assert.equal(withDefaultModel(listed).length, 4);
});
