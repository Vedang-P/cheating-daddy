// Live check of the OpenCode route, outside Electron:
//   npm run smoke:opencode                      (DeepSeek V4.1 Flash 1214 Free)
//   npm run smoke:opencode -- opencode/muse-ember-1.1-free
//
// Starts your installed OpenCode as a private server with the app's no-tools config, lists the models
// that read images, then asks one text question and one question about an image. These are real
// requests: free models count toward OpenCode's daily free limit, Go models toward your Go allowance.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DEFAULT_MODEL, OpencodeServer, pickVariant } = require('../src/utils/opencode');

async function ask(server, sessionId, input) {
    const startedAt = Date.now();
    let firstTextAt = null;
    const result = await server.prompt(
        sessionId,
        { ...input, system: 'Answer briefly.' },
        {
            onText: () => {
                if (firstTextAt === null) firstTextAt = Date.now();
            },
            onThinking: () => process.stdout.write('(thinking) '),
            onRetry: retry => console.log(`(OpenCode is retrying: ${retry.message})`),
        }
    );
    const firstText = firstTextAt === null ? '?' : `${firstTextAt - startedAt} ms`;
    console.log(`\nQ: ${input.text}\nA: ${result.text}\n   first text after ${firstText}, done after ${Date.now() - startedAt} ms`);
}

async function main() {
    const model = process.argv[2] || DEFAULT_MODEL;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cheating-daddy-opencode-'));
    const server = new OpencodeServer({ dataDir });

    try {
        const startedAt = Date.now();
        await server.start({ smallModel: model });
        console.log(`OpenCode server ready in ${Date.now() - startedAt} ms`);

        const models = await server.listModels();
        console.log(`Models that read images: ${models.map(entry => `${entry.id}${entry.free ? ' (free)' : ''}`).join(', ')}`);
        const info = models.find(entry => entry.id === model);
        if (!info) throw new Error(`${model} is not offered by your OpenCode.`);
        const variant = pickVariant(info.variants);
        console.log(`Asking ${info.name}${variant ? ` at reasoning level "${variant}"` : ''}...`);

        const sessionId = await server.createSession('Cheating Daddy smoke test');
        try {
            await ask(server, sessionId, { text: 'What is 17 x 23? Reply with the number only.', model, variant });
            const image = fs.readFileSync(path.join(__dirname, '../src/assets/logo.png')).toString('base64');
            await ask(server, sessionId, {
                text: 'Describe this image in one short sentence.',
                image: { base64: image, mime: 'image/png', filename: 'logo.png' },
                model,
                variant,
            });
        } finally {
            await server.deleteSession(sessionId).catch(() => {});
        }
        console.log('\nOpenCode smoke test passed.');
    } finally {
        server.stop();
        fs.rmSync(dataDir, { recursive: true, force: true });
    }
}

main().catch(error => {
    console.error(`\nOpenCode smoke test failed: ${error.message}`);
    process.exitCode = 1;
});
