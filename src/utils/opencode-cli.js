const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { app } = require('electron');
const chatConfig = JSON.stringify({
    share: 'disabled',
    permissions: [{ action: '*', resource: '*', effect: 'deny' }],
});
let configReady;

async function findCli() {
    const candidates = [process.env.OPENCODE_CLI_PATH].filter(candidate => candidate && path.isAbsolute(candidate));
    if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
        candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', '@opencode-aidesktop', 'opencode-cli.exe'));
    }
    const name = process.platform === 'win32' ? 'opencode.exe' : 'opencode';
    candidates.push(
        ...(process.env.PATH || '')
            .split(path.delimiter)
            .filter(path.isAbsolute)
            .map(dir => path.join(dir, name))
    );
    for (const candidate of candidates) {
        try {
            if ((await fs.stat(candidate)).isFile()) return candidate;
        } catch (error) {
            if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        }
    }
    throw new Error('Install OpenCode Desktop or set OPENCODE_CLI_PATH to the OpenCode v2 executable.');
}

async function getCli() {
    const executable = await findCli();
    const cwd = path.join(app.getPath('userData'), 'opencode-free');
    const config = path.join(cwd, 'opencode.json');
    configReady ||= fs
        .mkdir(cwd, { recursive: true })
        .then(() => fs.writeFile(config, chatConfig))
        .catch(error => {
            configReady = null;
            throw error;
        });
    await configReady;
    const env = {
        ...process.env,
        OPENCODE_CONFIG: config,
        OPENCODE_DB: ':memory:',
        XDG_CONFIG_HOME: path.join(cwd, 'config'),
        XDG_DATA_HOME: path.join(cwd, 'data'),
    };
    delete env.OPENCODE_CONFIG_CONTENT;
    delete env.OPENCODE_CONFIG_DIR;
    delete env.OPENCODE_API_KEY;
    return { executable, cwd, env };
}

function run({ executable, cwd, env }, args, { input, signal, onLine }) {
    return new Promise((resolve, reject) => {
        const child = spawn(executable, args, { cwd, env, signal, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
        let childError;
        child.on('error', error => {
            childError = error;
        });
        child.stdin.on('error', error => {
            if (error.code !== 'EPIPE') childError ||= error;
        });
        const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
        lines.on('line', onLine);
        child.once('close', code => (childError ? reject(childError) : resolve(code)));
        child.stdin.end(input, 'utf8');
    });
}

async function listModelIds() {
    const cli = await getCli();
    const ids = new Set();
    const code = await run(cli, ['models', '--standalone'], {
        signal: AbortSignal.timeout(15000),
        onLine(line) {
            const match = /^opencode\/([\w.:-]+)$/.exec(line.trim());
            if (match) ids.add(match[1]);
        },
    });
    if (code !== 0) throw new Error('Could not list OpenCode models. Check that the OpenCode v2 CLI starts.');
    return { cli, ids };
}

async function request(cli, model, messages, signal, onText, onActivity) {
    const args = ['run', '--standalone', '--format', 'json', '--model', `opencode/${model}`, '--title', 'Cheating Daddy'];
    const prompt = [];
    let attachmentDir;
    try {
        for (const message of messages) {
            const parts = Array.isArray(message.content) ? message.content : [{ type: 'text', text: message.content }];
            const blocks = [];
            for (const part of parts) {
                if (part.type === 'text') blocks.push(part.text);
                if (part.type !== 'image_url') continue;
                const image = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(part.image_url?.url || '');
                if (!image) throw new Error('OpenCode Free could not read the screenshot format.');
                attachmentDir ||= await fs.mkdtemp(path.join(cli.cwd, 'screenshot-'));
                const file = path.join(attachmentDir, `image-${args.length}.${image[1]}`);
                await fs.writeFile(file, Buffer.from(image[2], 'base64'));
                args.push('--file', file);
                blocks.push('[Screenshot attached]');
            }
            prompt.push(`${message.role}:\n${blocks.join('\n')}`);
        }

        const blocks = [];
        let reportedError;
        const code = await run(cli, args, {
            input: prompt.join('\n\n'),
            signal,
            onLine(line) {
                let event;
                try {
                    event = JSON.parse(line);
                } catch {
                    return;
                }
                onActivity();
                if (event.type === 'error') reportedError = event.error;
                if (event.type === 'text' && typeof event.part?.text === 'string') {
                    blocks.push(event.part.text);
                    onText(blocks.join('\n\n'));
                }
            },
        });
        if (reportedError) {
            return {
                error: reportedError.message || reportedError.data?.message || 'OpenCode Free could not answer.',
                kind: reportedError.status === 404 ? 'unavailable' : 'other',
            };
        }
        if (code !== 0) return { error: `OpenCode CLI exited with code ${code}.`, kind: 'other' };
        const answer = blocks.join('\n\n').trim();
        return answer ? { text: answer } : { error: 'OpenCode Free returned an empty answer.', kind: 'empty' };
    } finally {
        if (attachmentDir) await fs.rm(attachmentDir, { recursive: true, force: true });
    }
}

module.exports = { listModelIds, request };
