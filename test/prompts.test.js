const test = require('node:test');
const assert = require('node:assert/strict');
const { profilePrompts, getSystemPrompt } = require('../src/utils/prompts');
const { withResume } = require('../src/utils/resume');

test('all profiles default to normal answers and allow per-question overrides', () => {
    for (const profile of Object.keys(profilePrompts)) {
        const prompt = getSystemPrompt(profile);
        assert.match(prompt, /Normal mode/);
        assert.match(prompt, /Choose paragraphs, lists/);
        assert.match(prompt, /current question takes priority/);
        assert.doesNotMatch(prompt, /sentences max|short and impactful|no explanations|few bullet points/i);
        assert.equal(prompt, getSystemPrompt(profile, '', { answerLength: 'normal', answerFormat: 'auto' }));
    }
});

test('length and format are independent and preserve user instructions and resume context', () => {
    const context = withResume('Use concrete examples.', 'Built Atlas');
    for (const answerLength of ['concise', 'normal', 'detailed']) {
        for (const [answerFormat, rule] of Object.entries({
            auto: 'Choose paragraphs',
            bullets: 'Prefer Markdown bullet points',
            paragraphs: 'Prefer connected paragraphs',
        })) {
            const prompt = getSystemPrompt('interview', context, { answerLength, answerFormat });
            assert.ok(prompt.includes(context));
            assert.ok(prompt.includes(rule));
            assert.ok(prompt.toLowerCase().includes(answerLength + ' mode.'));
            assert.equal(prompt.match(/(Normal|Detailed|Concise) mode\./g).length, 1);
        }
    }
});

test('unknown preferences cannot add instructions or select prototype fields', () => {
    assert.equal(getSystemPrompt('constructor', '', { answerFormat: 'toString', answerLength: '__proto__' }), getSystemPrompt('interview'));
});
