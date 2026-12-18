// Live check of the Claude route, outside Electron:
//   npm run smoke:claude                        (Claude Sonnet 5.5, medium effort, as in the app)
//   npm run smoke:claude -- claude-opus-5-5
//
// Uses Claude Code with your own Claude subscription. Sign in first with the app's "Sign in with Claude"
// button or `node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude auth login`. Asks one text
// question and one question about a small image; both count toward your plan's usage.
const fs = require('fs');
const path = require('path');
const claude = require('../src/utils/claude');

async function ask(chat, content, summary) {
    const startedAt = Date.now();
    let firstTextAt = null;
    const text = await chat.ask(content, summary, {
        onText: () => {
            if (firstTextAt === null) firstTextAt = Date.now();
        },
        onThinking: () => process.stdout.write('(thinking) '),
        onStatus: status => console.log(`(${status})`),
    });
    const firstText = firstTextAt === null ? '?' : `${firstTextAt - startedAt} ms`;
    console.log(`\nQ: ${summary}\nA: ${text}\n   first text after ${firstText}, done after ${Date.now() - startedAt} ms`);
}

async function main() {
    const model = claude.cleanModel(process.argv[2]);
    const status = await claude.getAuthStatus();
    if (!status.loggedIn) throw new Error('Claude Code is not signed in. Use "Sign in with Claude" in the app first.');
    console.log(`Signed in (${status.subscriptionType || status.authMethod}). Asking ${model} at ${claude.DEFAULT_EFFORT} effort...`);

    const startedAt = Date.now();
    const chat = await claude.createChat({ model, effort: claude.DEFAULT_EFFORT, systemPrompt: 'Answer briefly.' });
    console.log(`Claude Code ready in ${Date.now() - startedAt} ms`);
    try {
        await ask(chat, [{ type: 'text', text: 'What is 17 x 23? Reply with the number only.' }], 'What is 17 x 23?');
        const image = fs.readFileSync(path.join(__dirname, '../src/assets/logo.png')).toString('base64');
        await ask(
            chat,
            [
                { type: 'image', source: { type: 'base64', media_type: 'image/png', data: image } },
                { type: 'text', text: 'Describe this image in one short sentence.' },
            ],
            'Describe this image'
        );
        console.log('\nClaude smoke test passed.');
    } finally {
        chat.close();
    }
}

main().catch(error => {
    console.error(`\nClaude smoke test failed: ${error.message}`);
    process.exitCode = 1;
});
