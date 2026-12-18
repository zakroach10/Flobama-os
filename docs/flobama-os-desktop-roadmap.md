# FloBama OS — connected venue desktop roadmap

## Phase 1–2: Desktop identity and local venue operations
- Single staff sign-in at launch, persistent platform-specific browser profile, explicit sign-out/switch user; existing staff roles and per-person menu grants apply to desktop and web. No kiosk PIN/idle timeout for authenticated staff; shared kiosks retain pairing and PIN safety. A revoked session or revoked access must still lock controls.
- Mac flagship: LED Wall, Server Station, Production, Cameras and optional on-device Occupancy. Keep device pairing distinct from a person's login: an administrator configures each booth runner and its machine credentials once.
- Local Runner setup in desktop Settings: safe existing settings import, OBS connection configuration, pairing-code entry, display of browser-source URL and explicit start; no automatic restart during a show. Continue using the standalone Runner service until replacement is validated.
- Next: finer per-person Server Station action grants, a central audit trail and master-admin command priority across control sources; server-side command arbitration must enforce this, not just the UI.

## Remote cameras in the web portal via Mac (prioritized)
- Audit current camera connector/PTZ commands and previews; retain compatible existing camera registry and control paths.
- Mac connects to registered NDI cameras locally; add authenticated low-latency live streams for authorized web viewers (prefer on-demand WebRTC with relay/TURN where necessary; no direct public NDI or camera ports, and no public unauthenticated streams).
- Web camera workspace: source selection, live tiles, presets, pan/tilt/zoom, connection health, overlays where authorized, and ownership indicator. Role-based separate view/control permissions; short-lived viewer authorization and server-side authenticated PTZ commands.
- Respect Ecamm recording, external controller ownership, existing occupancy interlocks and master admin/manual takeover. Stop PTZ on lost control/timeout. Validate real latency, uplink and two concurrent sources at the venue before release.

## Settings navigation redesign (prioritized)
- Replace the single long page with a left-side category navigation and searchable settings.
- Categories: Account & Staff; Desktop & Devices; LED Wall & Screens; Server Station; Cameras & Occupancy; Production & Audio; Integrations; Website & Public Feeds; System & Diagnostics.
- Each category gets a concise status overview, relevant controls grouped by task, direct deep links, and its existing permission boundaries. Show only permitted settings/actions; protect secrets and provide confirmation for disruptive changes.
- Keep existing settings routes working through redirects/deep links; test role-specific views and mobile navigation.

## Windows sound-station client
- Separate lighter Windows app on shared backend, using the same persistent account sign-in and per-person role/menu grants.
- Sound operator presets for wall, approved media uploads and Server Station; no unnecessary camera/production/admin tools. Remote admin can revoke access. Plan LAN upload option separately, with authenticated file transfer.
- Mac remains flagship for NDI/occupancy, AV recording and local infrastructure; Windows does not gain venue command authority solely because it is installed.

## Automated production and content (future)
- Record both NDI cameras and board audio with synchronized timebase and safe wide fallback; test off-show with manual override.
- AI directs PTZ framing/switching based on stage role, audio and visual confidence. Prefer one stable shot while repositioning the other. Never compete with Ecamm or manual camera controllers.
- Save isolated feeds and a program cut, then assemble performance clips and social drafts with staff review.

## Native LED production workspace + Syphon output (prioritized)
- Mac desktop becomes the operator's visual LED wall control room: show the genuine current wall frame, media thumbnail, source, countdown, next and upcoming ads, queue and rotation. Distinguish scheduled, manually overridden, cached, currently downloading, missing, and disabled media.
- Build familiar but distinct operator controls: preview before take, take next, skip, hold/pause, resume rotation, reorder the upcoming queue, manually select a visual, choose a duration and return to automation. Require authorized role and a single authoritative queue; keep command acknowledgements, conflict handling and manual takeover.
- Native rendering engine: evaluate AVFoundation/Metal playback and composition plus the macOS Syphon framework. Publish a named Syphon video surface on the booth Mac that OBS can ingest with a compatible native source. Keep all media local and cached by the runner; avoid browser reloads and duplicate render pipelines.
- Validate actual OBS/Syphon compatibility, Apple Silicon/Intel support, scaling to the wall's resolution, graphics/video transitions, audio handling when required, frame pacing, GPU load, and fallback behavior. Run native output in parallel against the existing browser source before switching production; no automatic cutover on upgrade.
- Windows station can remotely request permitted queue changes, but the native LED feed/output and rendering stay on the Mac.
- Cloud-driven experiences are first-class content: timers/countdown/stopwatch, Audience Interactor games and polls/cards, trivia, temporary Server Station graphics and announcements, artist visuals, and other existing overrides must keep their existing trigger/cancel/expiration semantics and priority. Inventory the actual manifest, playback signals, overlay endpoints and current player logic before implementing native parity. Render dynamic cloud-generated HTML/graphics/overlays through an isolated compositing surface or equivalent native renderers when appropriate; use the existing hosted/player fallback for unsupported experiences. Test starting, updating and clearing each cloud takeover and restoring the previous rotation in the Mac native preview, Syphon feed and OBS; do not silently downgrade or bypass them.
- Operator UX: large Program and Next preview surfaces, actual live status and countdown; a visual filmstrip of upcoming ads with durations and readiness, filter/search media library, a clear manual/automatic state and obvious return-to-rotation. Use real thumbnails and show explicit offline/missing/unknown states rather than invented previews. Keep the common show controls immediately accessible to the sound operator, with advanced controls grouped for administrators.
- Multi-station commands: the Mac is the sole wall renderer; authenticated web/Mac/Windows control clients submit scoped commands to one central venue queue, which the Runner acknowledges. The visible control state should update for every operator. Apply per-account grants, queue revision/conflict checks, command receipts/actor names, explicit override ownership, and the master admin's precedence consistently; don't expose a raw local control port on the public internet. Existing cloud controls continue to work until the next-generation command path is proven.
