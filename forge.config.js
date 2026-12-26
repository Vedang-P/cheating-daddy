const { FusesPlugin } = require('@electron-forge/plugin-fuses');
const { flipFuses, FuseV1Options, FuseVersion } = require('@electron/fuses');

module.exports = {
    packagerConfig: {
        ignore: [/^\/node_modules\/canvas($|\/)/, /^\/src\/assets\/SystemAudioDump$/],
        // The Claude Code program that ships with the Agent SDK must be startable, so it stays outside app.asar
        asar: { unpack: '{**/@anthropic-ai/claude-agent-sdk-*/**,native/mac-bar.node}' },
        extraResource: process.platform === 'darwin' ? ['./src/assets/SystemAudioDump'] : [],
        name: 'Cheating Daddy',
        icon: 'src/assets/logo',
        // Shown by macOS when the app first asks for the microphone (only used when microphone input is on)
        extendInfo: {
            // Shown in macOS's Microphone prompt. macOS also checks this permission when the app records system audio.
            NSMicrophoneUsageDescription:
                "Cheating Daddy needs the microphone to record the other side's audio from your Mac, and to transcribe you when microphone input is on in Settings.",
        },
        // use `security find-identity -v -p codesigning` to find your identity
        // for macos signing
        // also fuck apple
        // osxSign: {
        //    identity: '<paste your identity here>',
        //   optionsForFile: (filePath) => {
        //       return {
        //           entitlements: 'entitlements.plist',
        //       };
        //   },
        // },
        // notarize if off cuz i ran this for 6 hours and it still didnt finish
        // osxNotarize: {
        //    appleId: 'your apple id',
        //    appleIdPassword: 'app specific password',
        //    teamId: 'your team id',
        // },
    },
    rebuildConfig: {},
    hooks: {
        packageAfterCopy: async (_, buildPath, version, platform, arch) => {
            if (platform === 'darwin') require('./scripts/build-mac-bar')(buildPath, arch);
        },
        // Signs the packaged app for use on this Mac; without this its signature is broken. With the certificate made by
        // scripts/create-mac-signing-identity.sh every build is signed the same way, so macOS keeps the app's Screen Recording
        // and Microphone permissions after a rebuild. Otherwise the app is signed ad hoc and macOS asks again after each
        // rebuild. MAC_SIGN_IDENTITY names another certificate, or "-" for ad hoc.
        // Nested programs that are already signed, such as the bundled Claude Code, keep their own signatures.
        postPackage: async (forgeConfig, { platform, arch, outputPaths }) => {
            if (platform === 'win32' && arch === 'x64') return require('./scripts/windows-whisper')(outputPaths);
            if (platform !== 'darwin') return;
            const { execFileSync } = require('child_process');
            const path = require('path');
            const identity = process.env.MAC_SIGN_IDENTITY || 'Cheating Daddy Local Signing';
            const sign = (app, signer) => execFileSync('codesign', ['--force', '--deep', '--sign', signer, app], { stdio: 'inherit' });

            let haveIdentity = false;
            if (identity !== '-') {
                try {
                    haveIdentity = execFileSync('security', ['find-identity', '-p', 'codesigning'], { encoding: 'utf8' }).includes(`"${identity}"`);
                } catch {
                    // The keychain could not be read; sign ad hoc below
                }
                if (!haveIdentity) {
                    console.warn(
                        `No "${identity}" certificate, so this build is signed ad hoc and macOS will ask for its permissions again. Run scripts/create-mac-signing-identity.sh once to fix that.`
                    );
                }
            }

            for (const outputPath of outputPaths) {
                const app = path.join(outputPath, 'Cheating Daddy.app');
                // Electron 30 fetches the cookie key on network service startup even with a memory-only UI.
                // Scope this to the Mac target. The window uses no disk cookies (see src/utils/window.js).
                await flipFuses(app, {
                    version: FuseVersion.V1,
                    [FuseV1Options.EnableCookieEncryption]: false,
                });
                if (haveIdentity) {
                    try {
                        sign(app, identity);
                        continue;
                    } catch (error) {
                        console.warn(`Signing with "${identity}" failed (${error.message}); signing ad hoc instead.`);
                    }
                }
                sign(app, '-');
            }
        },
    },
    makers: [
        {
            name: '@electron-forge/maker-squirrel',
            config: {
                name: 'cheating-daddy',
                productName: 'Cheating Daddy',
                shortcutName: 'Cheating Daddy',
                createDesktopShortcut: true,
                createStartMenuShortcut: true,
            },
        },
        {
            name: '@electron-forge/maker-dmg',
            platforms: ['darwin'],
        },
        {
            name: '@reforged/maker-appimage',
            platforms: ['linux'],
            config: {
                options: {
                    name: 'Cheating Daddy',
                    productName: 'Cheating Daddy',
                    genericName: 'AI Assistant',
                    description: 'AI assistant for interviews and learning',
                    categories: ['Development', 'Education'],
                    icon: 'src/assets/logo.png',
                },
            },
        },
    ],
    plugins: [
        {
            name: '@electron-forge/plugin-auto-unpack-natives',
            config: {},
        },
        // Fuses are used to enable/disable various Electron functionality
        // at package time, before code signing the application
        new FusesPlugin({
            version: FuseVersion.V1,
            [FuseV1Options.RunAsNode]: false,
            [FuseV1Options.EnableCookieEncryption]: true,
            [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
            [FuseV1Options.EnableNodeCliInspectArguments]: false,
            [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
            [FuseV1Options.OnlyLoadAppFromAsar]: true,
        }),
    ],
};
