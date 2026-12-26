# Cheating Daddy (Mac version)

A desktop AI assistant for macOS. It listens to your call or meeting, can read your screen on demand, and suggests answers in real time.

This is our own version of [Cheating Daddy](https://github.com/sohzm/cheating-daddy) by sohzm, based on its 0.9.0 release and kept under the same GPL-3.0 license.

## What is different from the original

- **Answers from OpenCode or Claude** instead of Gemini:
    - **OpenCode**: the models in your own [OpenCode](https://opencode.ai) install that can read screenshots. That includes the free ones (DeepSeek V4.1 Flash 1214 Free, Muse Ember 1.1 Free, and others) and OpenCode Go models. With the OpenCode app installed, answers go through its background service on your OpenCode account; otherwise the app runs `opencode serve` privately.
    - **Claude**: Claude Sonnet 5.5 at medium effort (default), Opus 5.5 or Haiku 5.5, through Claude Code with your own Claude subscription.
    - **Local AI** (llama.cpp) is still there for fully offline use.
- **Always on top**: the window floats above other apps on every desktop and over full-screen apps, on Home and during a session. macOS only allows that for apps without a Dock icon, so Cheating Daddy shows none while it runs and is not in Cmd+Tab: open it from its pinned Dock icon or Spotlight.
- **Speech stays on the Mac**: Whisper transcribes system audio and the microphone locally, each through its own speech detector.
- **Gemini, Groq and the paid cloud mode are removed**, along with their API keys, rate-limit tracking and transcript logs.
- **Safer**:
    - Answers are shown as HTML, but scripts, event handlers, frames and remote images are removed first, so text on a web page cannot make the app run code.
    - OpenCode sessions get an empty folder, every tool has to ask permission and Cheating Daddy refuses every request, and the sessions are deleted afterwards. (OpenCode refuses free models for sessions with tools switched off entirely.)
    - Claude Code runs with no tools, settings files, hooks or MCP servers, and never receives another program's Claude credentials.
- **Faster**: streamed answers are batched before they are redrawn, microphone audio is sent as raw bytes instead of base64, and long questions are transcribed in 25-second pieces.

## Screen updates and resume context

In a live session, **Auto screenshots** starts off. Turn it on to check the screen every five seconds. Changed frames go to the selected model when it is free. Automatic answers appear after completion so the app can filter duplicates. Manual screenshots still stream. Click-through starts on for the session body. Use the top bar or Cmd+M to turn it off.

In **AI Customization**, choose **Upload resume**, review the text, remove any private details, then choose **Use resume**. The app stores the extracted text in local preferences and includes it with factual instructions in every new session across all profiles. Your own instructions stay separate. Choose **Review → Remove resume** to stop including it in future sessions. Earlier answers may still include details from the resume.

Import supports text PDFs via Poppler (`brew install poppler`), DOCX and RTF via macOS, and UTF-8 TXT or Markdown. Files can be up to 10 MB. Review and shorten text over 20,000 characters before saving. Image-only PDFs need OCR first.

Run `npx electron scripts/auto-screen-smoke.js` on a configured Mac to test generated screenshots and a fictional PDF with DeepSeek Free. This uses live OpenCode quota.

## Requirements

- macOS on Apple Silicon, Node.js 22 with npm and Xcode Command Line Tools to build. Both npm start and packaging compile the native Mac title bar using the Node headers.
- For **OpenCode**: OpenCode installed (`brew install sst/tap/opencode`) and signed in once with `opencode auth login`. With the OpenCode app installed, Cheating Daddy answers through its background service, on your OpenCode account, so free models work here whenever they work in the OpenCode app. Free models have a usage limit per account; when it is used up, the error says when it resets. Go models need an OpenCode Go subscription.
- For **Claude**: a Claude subscription. Click **Sign in with Claude** in the app: Claude Code (bundled with the app) opens Anthropic's own sign-in page and keeps the login itself. Answers count toward your plan's usage limits. Anthropic's [terms](https://code.claude.com/docs/en/legal-and-compliance) allow signing in to the unmodified Claude Code with your own subscription, but not offering that login to other people, so keep builds with this mode for your own use.

## Mac startup and Keychain

The local interface uses an in-memory Electron session on macOS. There is no persistent browser login. Settings and History use local files, and the provider clients manage their own credentials. Electron 30 requests its browser cookie key as soon as the network service starts, even for memory-only windows. The Mac packaging hook turns off the unused cookie encryption fuse before signing so this startup step no longer needs Keychain. It leaves existing Keychain items and their permissions alone.

Keep all Mac browser windows in memory. Before adding any persistent browser session, restore the cookie encryption fuse and plan for Keychain access. This change does not affect provider authentication, signing prompts or macOS capture permissions.

## Build, test and install

```bash
npm install --allow-git=all
npm test
npm start
```

With npm 12, if Electron fails to start after install, run `npm approve-scripts electron` and then `npm rebuild electron`.

Live checks of each answer service, outside the app:

```bash
npm run smoke:opencode
npm run smoke:claude
```

Build the app and install it:

```bash
scripts/create-mac-signing-identity.sh
npm run package
ditto "out/Cheating Daddy-darwin-arm64/Cheating Daddy.app" "/Applications/Cheating Daddy.app"
```

The script is needed once per Mac. It adds a "Cheating Daddy Local Signing" certificate to your login keychain, and the build signs the app with it (no Apple developer account needed), so macOS keeps the app's permissions when you rebuild. Without it the build signs the app ad hoc, and macOS asks for the permissions again after every rebuild. As with any developer certificate, anything that can run `codesign` as you could sign an app as Cheating Daddy and so inherit those permissions. To remove it, delete it in Keychain Access under login > My Certificates.

Keep the project out of folders that iCloud Drive syncs, such as Desktop and Documents when "Desktop & Documents Folders" is on: iCloud removes local copies of files in `node_modules`, and `npm run package` then hangs after "Checking your system".

On first use, macOS asks for **Screen & System Audio Recording** (needed for screenshots and system audio) and, if microphone input is on, **Microphone**. Allow them in System Settings > Privacy & Security, then reopen the app. Builds signed with the certificate keep these permissions. When you first switch from an ad hoc build, macOS asks once more; if Cheating Daddy is switched on there but capture still fails, remove it from the list with "−" and allow it again.

## Mac and Windows from one repository

Electron code is shared between platforms, so keep one repository and one main branch:

- Put platform-only code behind `process.platform === 'darwin'` / `'win32'` checks, or in files that only one platform loads, as `src/utils/window.js` already does.
- Develop the Windows version on a `windows` branch and merge it into `main` when it works, instead of keeping a second copy of the code.
- Build each platform on its own machine: `npm run make` on Windows produces the installer (Squirrel), `npm run package` on the Mac produces the app.
- To pick up fixes from the original project: `git fetch upstream`, then `git merge upstream/master`.

## Credits and license

Based on [sohzm/cheating-daddy](https://github.com/sohzm/cheating-daddy). Licensed under GPL-3.0; see [LICENSE](LICENSE).

### Codex on Mac

Choose **Use Codex** on Home. The app starts a local Codex app server over standard input and output and uses the active ChatGPT workspace. It rejects API-key accounts. To switch accounts on the Codex or Claude Home screen, select **Sign out**, confirm the shared CLI sign-out and sign in with the other account in your browser. The provider owns the login. Signing out does not erase local history. Home and Limits reuse provider metadata in memory for up to a minute. Refresh bypasses the cache and a live session checks its own login.

GPT-6.1 Terra with Medium effort is the initial Codex choice. The menus use the workspace's live list of image-capable models and supported effort levels. Sessions use ephemeral threads. The app's existing local History still applies. Questions, configured prompt and résumé context, transcripts and submitted screenshots go to the active workspace and count toward its usage limits.

### Limits and estimated call time

Open **Limits** in the sidebar. Codex and Claude read account windows on demand. The desktop app uses the Codex app server and Claude SDK's experimental usage call. Missing windows stay unknown. The app samples usage in the background during subscription calls, at most once every 30 seconds after a successful reading, and keeps aggregates in memory until quit. Only samples from the same model, effort and reset window with at least three replies and a two percentage point change qualify. Estimated requests equal remaining percentage divided by observed percentage per reply. Where multiple windows qualify, the lowest estimate wins. Shared account activity, reset timing, screenshots and changing context can distort the result.

The OpenCode comparison uses the [official Go table](https://opencode.ai/console/go) from December 26, 2026. It includes 32 models with numeric request estimates, including models that may be unavailable for images or in your region. These are alternative uses of the same plan, not separate balances. [OpenCode explains the assumptions](https://opencode.ai/docs/console/go/). The app converts requests to time at your selected pace. The initial 5-second scenario assumes every automatic screenshot check sends a request. Duplicate frames can be skipped, while speech can add requests. The calculator does not change capture settings.

### Usage and History

Usage groups app requests by provider, model, input, outcome, profile and date. A request counts once when it completes, fails or returns a suppressed answer. Skipped screenshots, cancelled requests, provider retries and connection checks are excluded. Token counts are provider-reported when available. They are not a bill or a quota balance. The mean response time measures answered requests from dispatch to completion. Earlier sessions contribute one entry per saved reply with unknown details left unrecorded.

History searches questions, answers, model names, titles and profiles. Pin or rename sessions, search a timeline and copy individual answers or the entire session. On Mac, usage metadata is stored alongside replies under `~/Library/Application Support/cheating-daddy-config/history/`. There is no separate analytics service. Deleting a session also removes its usage records. Local history is shared across sign-ins on this Mac user account.

Run `npm run smoke:activity` for an offline Electron check using temporary session data.
