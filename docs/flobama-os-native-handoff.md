# FloBama OS desktop stabilization — Mac booth handoff

The desktop client is maintained in the existing FloBama OS GitHub repository, not a second fork or website wrapper. Codex owns the source/API changes; use Dot on the actual booth Mac for hardware validation. Do not put account passwords, access tokens, Keychain values or production secrets in a prompt, commit or log.

## Before a production cutover
- Work from the current desktop stabilization PR. Do not modify production while a show or recording is running. Do not move PTZ cameras during this validation.
- On a Mac with Xcode command line tools, compile the native window:
  `MACOSX_DEPLOYMENT_TARGET=12.0 xcrun swiftc -framework AppKit -framework WebKit -framework Security clients/occupancy-client/macos/ui.swift -o /tmp/flobama-desktop-ui`
- Run `node --test clients/occupancy-client/*.test.mjs`, the desktop API/UI Vitest tests, and the repository type check. Build the archives with `node scripts/build-occupancy-app.mjs`. Verify the icon appears in Finder and the Dock.
- Install the candidate app outside show hours; do not replace the active OBS output/browser source. Sign in from the Mac form. Restart the app and verify it silently resumes the same account. Verify sign-out, revoked permissions and a limited Sound/Server user.
- Without pairing another runner, verify an approved remote-control account can read the LED Wall state and preview visuals. In coordination with a venue operator, only outside a show, select a known safe test image and TAKE it. Observe the physical screen/OBS separately; restore the previous house rotation. Test playlist editing on a non-production playlist, a temporary timer and test image upload, then remove test output and restore the prior wall state.
- Verify navigation opens bundled panels rather than a remotely hosted site. Confirm the status clearly distinguishes server acceptance, runner connectivity and actual output. Verify Occupancy is disarmed when leaving its panel. Do not arm or pan cameras in this test.
- Record reproducible failures (without secrets), the tested commit, Mac model/OS, OBS/Runner versions and outcomes in the same PR. Fix on the branch and update the PR. Production merge only after native compile, preview/deployment checks and safe booth validation.

## Scope
The Mac desktop uses a native AppKit login, Keychain-held refresh token and fixed authorized venue API. The bundled control panels are local HTML/CSS/JS inside the app, not hosted FloBama webpages. Existing OBS/Local Runner remains the execution/output engine. The UI is not a confirmed physical program monitor. Windows, native Syphon, live remote NDI/PTZ, complete admin parity and AI-directed recording are future work; do not expand scope before the existing controls are verified.
