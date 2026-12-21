const { execFileSync } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

function buildMacBar(dir, arch) {
    const headers = [path.resolve(process.execPath, '../../include/node'), '/opt/homebrew/include/node', '/usr/local/include/node'].find(dir =>
        fs.existsSync(path.join(dir, 'node_api.h'))
    );
    if (!headers) throw new Error('Install Node.js development headers to build the Mac grab bar.');
    execFileSync(
        '/usr/bin/clang++',
        [
            '-std=c++17',
            '-fobjc-arc',
            '-bundle',
            '-undefined',
            'dynamic_lookup',
            '-framework',
            'Cocoa',
            '-arch',
            arch === 'x64' ? 'x86_64' : arch,
            '-DNAPI_VERSION=8',
            '-I',
            headers,
            path.join(__dirname, '../native/mac-bar.mm'),
            '-o',
            path.join(dir, 'native/mac-bar.node'),
        ],
        { stdio: 'inherit' }
    );
}
module.exports = buildMacBar;
if (require.main === module && process.platform === 'darwin') buildMacBar(path.resolve(__dirname, '..'), process.arch);
