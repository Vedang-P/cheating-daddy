# Cheating Daddy for Windows

This branch builds the Windows x64 desktop assistant. The separate [Mac branch](https://github.com/Vedang-P/cheating-daddy/tree/mac) contains the macOS version.

## Install and run

Run the Windows Setup executable. Open **Cheating Daddy** from the desktop. Opening the shortcut again restores the current window, including a hidden or minimized session.

Choose Codex, Claude, OpenCode or a local model on Home. Codex uses the installed Windows CLI. Claude uses the bundled Claude Code binary. Install OpenCode separately if you use it. Local models and Whisper download with checksum verification on first use. Windows handles screen capture and system sound. For microphone input, enable desktop microphone access in Windows Settings.

## Controls

- Ctrl+Enter starts a session on Home and analyzes the screen during a session. Ctrl+Backslash hides or restores the window.
- Ctrl+M toggles click-through. The live bar stays interactive. During a session Ctrl+Arrow moves the window, Ctrl+[ and Ctrl+] change the answer, and Ctrl+Shift+Up or Down scrolls.
- Choose Settings to adjust shortcuts, audio mode, image quality, opacity, theme and response size. The optional emergency erase shortcut deletes all local data immediately. It is unassigned by default.
- Auto screenshots are off until enabled. Every five seconds the app checks for changes and sends a changed image to the selected provider if it is free.
- AI Customization supports answer style, instructions and resume import. PDF, DOCX, RTF, UTF-8 TXT and Markdown files up to 10 MB are processed locally. Scanned PDFs need OCR first. Review the text before saving. Saved resume context is sent to the selected answer provider.

## Development

Use Windows x64 and Node.js 22. With npm 12 run `npm ci --allow-git=all` for the locked Electron dependency, then `npm start`. Build with `npm run make`. The installer is under `out/make/squirrel.windows/x64`.

Run `npm test`, `npm run smoke:windows`, `npm run smoke:activity` and `npm run smoke:math`. These UI checks use synthetic data. The separate provider smoke scripts use live accounts.

## Credits and license

Based on [sohzm/cheating-daddy](https://github.com/sohzm/cheating-daddy). Licensed under GPL-3.0; see [LICENSE](LICENSE).

### Codex on Windows

Choose **Use Codex** on Home. The app starts a local Codex app server over standard input and output and uses the active ChatGPT workspace. It rejects API-key accounts. To switch accounts on the Codex or Claude Home screen, select **Sign out**, confirm the shared CLI sign-out and sign in with the other account in your browser. The provider owns the login. Signing out does not erase local history. Home and Limits reuse provider metadata in memory for up to a minute. Refresh bypasses the cache and a live session checks its own login.

GPT-6.1 Terra with Medium effort is the initial Codex choice. The menus use the workspace's live list of image-capable models and supported effort levels. Sessions use ephemeral threads. The app's existing local History still applies. Questions, configured prompt and résumé context, transcripts and submitted screenshots go to the active workspace and count toward its usage limits.

### Limits and estimated call time

Open **Limits** in the sidebar. Codex and Claude read account windows on demand. The desktop app uses the Codex app server and Claude SDK's experimental usage call. Missing windows stay unknown. The app samples usage in the background during subscription calls, at most once every 30 seconds after a successful reading, and keeps aggregates in memory until quit. Only samples from the same model, effort and reset window with at least three replies and a two percentage point change qualify. Estimated requests equal remaining percentage divided by observed percentage per reply. Where multiple windows qualify, the lowest estimate wins. Shared account activity, reset timing, screenshots and changing context can distort the result.

The OpenCode comparison uses the [official Go table](https://opencode.ai/console/go) from December 26, 2026. It includes 32 models with numeric request estimates, including models that may be unavailable for images or in your region. These are alternative uses of the same plan, not separate balances. [OpenCode explains the assumptions](https://opencode.ai/docs/console/go/). The app converts requests to time at your selected pace. The initial 5-second scenario assumes every automatic screenshot check sends a request. Duplicate frames can be skipped, while speech can add requests. The calculator does not change capture settings.

### Usage and History

Usage groups app requests by provider, model, input, outcome, profile and date. A request counts once when it completes, fails or returns a suppressed answer. Skipped screenshots, cancelled requests, provider retries and connection checks are excluded. Token counts are provider-reported when available. They are not a bill or a quota balance. The mean response time measures answered requests from dispatch to completion. Earlier sessions contribute one entry per saved reply with unknown details left unrecorded.

History searches questions, answers, model names, titles and profiles. Pin or rename sessions, search a timeline and copy individual answers or the entire session. Usage metadata is stored alongside replies under `%USERPROFILE%\AppData\Roaming\cheating-daddy-config\history`. There is no separate analytics service. Deleting a session also removes its usage records. Local history is shared across sign-ins on this Windows user account.

Run `npm run smoke:activity` for an offline Electron check using temporary session data.
