const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const extract = require('extract-zip');

const url = 'https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip';
const digest = '6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb';

// Ship CPU-specific backends alongside the server so ggml can select one at launch.
module.exports = async function packageWhisper(outputs) {
    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'whisper-build-'));
    try {
        const archive = process.env.WHISPER_WINDOWS_ZIP || path.join(temp, 'whisper.zip');
        if (!process.env.WHISPER_WINDOWS_ZIP)
            await run('curl.exe', ['-fsSL', '--retry', '2', '--max-time', '90', url, '-o', archive], { windowsHide: true });
        if (
            createHash('sha256')
                .update(await fs.readFile(archive))
                .digest('hex') !== digest
        )
            throw Error('Whisper archive checksum mismatch');
        await extract(archive, { dir: temp });
        const source = path.join(temp, 'Release');
        const files = (await fs.readdir(source)).filter(name => /^(ggml.*\.dll|whisper\.dll|whisper-server\.exe)$/i.test(name));
        for (const output of outputs) {
            const dest = path.join(output, 'resources', 'whisper-win');
            await fs.mkdir(dest, { recursive: true });
            for (const file of files) await fs.copyFile(path.join(source, file), path.join(dest, file));
            await fs.copyFile(path.join(__dirname, 'whisper-LICENSE.txt'), path.join(dest, 'LICENSE.txt'));
            if (process.platform === 'win32') await run(path.join(dest, 'whisper-server.exe'), ['--help'], { windowsHide: true, timeout: 10000 });
        }
    } finally {
        await fs.rm(temp, { recursive: true, force: true });
    }
};
