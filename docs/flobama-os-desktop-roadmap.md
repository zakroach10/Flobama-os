# FloBama OS — connected venue desktop roadmap

## Desktop reliability patch (0.4.3)
- LED Wall, Server Station and timer background reads no longer acquire the
  foreground command lock. Late reads cannot repaint a newer command, another
  panel or a revoked session. Explicit load and mutation locks are unchanged.
- This patch does not touch pairing, Local Runner, OBS, or wall playback.
  It is separate from the production dashboard redesign below.

## Phase 1–2: Desktop identity and local venue operations
- Stabilization priority (0.4.2): native login and bundled in-app controls, using authenticated command APIs with server-side authorization. No embedded website menus. Validate existing visual commands and permissions on the booth Mac before introducing new features. Native camera viewing/PTZ, full administration parity and Windows packaging remain separate milestones.
- Single staff sign-in at launch, native platform-specific secure credential storage (macOS Keychain), explicit sign-out/switch user; existing staff roles and per-person menu grants apply to desktop and web. No kiosk PIN/idle timeout for authenticated staff; shared kiosks retain pairing and PIN safety. A revoked session or revoked access must still lock controls.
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

### Local-first media library and instant wall cues (prioritized)
- **Runner mode is an explicit machine-level role, off by default.** Only an administrator-authorized, paired LED Wall Runner computer with Runner mode enabled may automatically synchronize/download the visual library. Signing in or installing FloBama OS does not activate downloads. Windows sound consoles, personal Mac clients and web sessions remain remote-control clients: show lightweight thumbnails/status only, never automatically download the wall library. Stop initiating downloads when Runner mode is disabled; keep existing cached files unless the admin separately opts to clear them. Distinguish machine Runner mode from current wall automation/hold state: a designated Runner may stage files before a show or while manual mode is active. Never stop active wall output or delete media merely because the UI is closed or an operator signs out.
- The existing runner already downloads active manifest assets into its persistent local cache, verifies checksums when present, resumes partial transfers and restores the last manifest on startup. The desktop should surface the existing cache totals, active transfers, available storage and per-cue local/stream/scene/pending status.
- Extend this beyond the active rotation: an administrator can explicitly enable automatic synchronization of the approved LED visual library (including inactive playlists and approved ad/band graphics). Inventory visible in the Mac app; cloud remains source of truth. Add a Download/Sync library action, folder choice, storage budget and clear per-file progress/retry controls. Never download archived, unapproved or other-venue items; avoid needless repeat downloads using version/hash checks.
- Fetch active and next cues first, then remaining approved assets in the background with bounded concurrency and bandwidth; do not allow optional library assets to exhaust disk or evict in-use media. Keep current/next pinned and protect the last validated playable schedule during updates. Stage changes atomically; local files continue to play during a cloud outage, but new commands/content may be unavailable.
- Show thumbnail/title, duration, download status (local-ready, syncing, failed, cloud-only), file size, last sync, capacity and whether a visual is ready to TAKE. Pre-decode/pre-roll the next cue in the native renderer for immediate handoffs, with performance targets measured on the real Mac rather than promising zero latency. Remote commands must receive a clear ready/applied/failure acknowledgement; never replace an on-wall cue with a blank while awaiting a missing file.
- YouTube and other streamed content remain network-dependent; dynamically generated timers, audience interactions and live cloud overlays require current state/connection, while cached artwork can provide a fallback. Do not freeze or replay stale interactive state as if it were live.

### Artist Visual Studio (roadmap)
- Make new performance visuals without leaving FloBama OS. Start from an existing artist/event record, approved artist logo/photo and venue branding, or upload local source art. Show a simple guided workflow: choose a layout or aesthetic, set background and motion, adjust logo/text, preview at the configured LED wall resolution and save.
- Provide fast editable templates for artist name/logo, full-screen band artwork, animated loop backgrounds, show announcements and event-specific graphics. Keep editable layers and reusable presets; do not bake artist text into generated backgrounds when an editable overlay is more reliable. Include crop/safe area, contrast and seamless loop checks; avoid unsafe flashing/strobe effects.
- Optional AI-assisted visual generation: generate an original background or motion treatment from an artist's approved assets and a style prompt; use local templates/shaders for fast everyday visuals and evaluate an optional cloud generation provider for richer art. Require configured credentials and administrator control for paid generation. Respect rights to artist photography/logos and allow staff to review every generated output.
- Save a draft in the cloud media library with artist/event association, review/approval and version history. Publish only approved outputs to the paired Runner's sync queue; show download/validation/readiness and allow authorized operators to preview and take the synced visual. Personal Mac/Windows/web editors do not automatically mirror media. Do not interrupt the live wall merely by saving or generating a draft.

## LED Wall console candidate (0.5.0)
- The Mac app bundles a two-column production workspace with schedule and
  selected-cue previews, separate Runner/OBS status, scene selection, artist
  starts, and the house ad roll. Selecting a preview does not send a wall
  command. Timer, temporary graphics, audience-session controls, trivia and
  Media Library remain native panels.
- The schedule comes from existing venue events and artist visual associations.
  Media edits use authenticated, venue-scoped operations and the existing
  playlist API; saving, assigning or reordering does not send a manual take.
  The desktop can upload PNG/MP4 files up to 50 MB through existing storage
  permissions. Only the already paired Runner downloads wall media.
- A configured cue or cached thumbnail is **not** a live OBS feed. Existing
  Runner 1.3.4 does not report rendered frames, per-cue execution receipts, or
  native ad rotation pause/resume/skip. Those controls stay disabled rather
  than simulating them. Return to Rotation starts the configured house ad roll.
  Cache status is shown only where the local Runner can report it.
- Remaining: captured OBS program feed and confirmed per-command playback,
  true transport with persisted queue position, linking an existing asset
  to an artist without copying/deleting shared media, complete Interactor and
  Trivia admin parity, remote cache details, and command ownership/priority.
- Release gate: test the candidate Mac installer and staff sign-in, then
  validate the existing physical OBS/Runner path with an on-site observer
  outside performances and recordings. Test a reversible scene/visual,
  a non-production playlist and temporary media. No infrastructure cutover.
- Media Library now has distinct Artist Visuals, Uploads and OBS Scenes bins.
  Each has its own search and separate preview/take actions. Media uses
  real image or stored video-poster URLs. OBS cues without a stored still
  show the actual scene name and explain that no preview still is available.
- Live stays fixed in the app window, with independently scrolling cue and
  rotation panels. The three-bin cue picker sits below the main player with
  its own preview pane. Previewing a cue does not replace the main display
  or send a command; available MP4 previews are muted and user initiated.

### 0.5.1 Mac control hotfix
- The AppKit wrapper now handles the web view's confirmation and input
  dialogs. A confirmed action proceeds only in the signed-in local view;
  cancel and an expired or replaced session fail closed. Before this fix
  WKWebView silently canceled confirmation-dependent actions.
- This changes the Mac operator app only. It does not change the venue's
  active cue, OBS setup, Local Runner, or desktop-to-cloud permissions.

### Candidate: local Syphon program monitor
- Read-only Metal Syphon receiver with explicit local publisher selection,
  frame freshness tracking and the existing preview-only fallback.
- See [booth prerequisites and verification](flobama-syphon-preview.md).
  No automatic framework install or change to the output pipeline.

### Direct LED output fallback (0.5.3)
- Settings can open the paired Runner's existing player on a deliberately
  selected extended display without OBS or Syphon. No auto-start or
  display migration. See [setup and limitations](flobama-direct-led-output.md).

## Stage Camera Director (proposed)

Retire live occupancy and preserve its historical data. Do not re-enable the room
sweep or reuse its presets as stage shot definitions. Leave manual camera control,
Ecamm production, the LED wall and the runner intact.

On the booth Mac, use the existing NDI and Ecamm adapters to preview both stage
cameras concurrently. Start with one wide safety shot and one medium/tight angle.
An operator can select a performer from preview and follow them with local,
session-only tracking, with no face recognition, identity storage or cloud footage.
Limit movement to the stage; prepare and verify a shot off-air before any cut.
Do not pan the on-air camera automatically in the initial release. If the subject
is lost, hold briefly and use the wide shot instead of switching targets.

First validate framing, shot readiness and manual Take in Ecamm Preview Mode
off-show. Use verified scene-to-source mapping and explicit operator arming.
Test dropped feeds, manual Ecamm cuts, two cameras at once and immediate
operator override before adding opt-in automatic cuts. Do not control recording,
streaming, audio, OBS or LED output.

### 0.6.5 off-air rehearsal candidate

This package removes the previous scanner, calibration/reset route, people totals, and legacy CLI packaging.
The native Stage Director panel is an administrator-only rehearsal. It receives
two exact NDI feeds on the booth Mac and marks a clicked performer locally.
If two likely candidates overlap it stops following rather than silently changing
targets. That marker does not drive the lens or change the Ecamm composition.
The existing native helper needs a working NDI SDK installation on the booth Mac.

To rehearse, choose two single-camera scenes in an Ecamm rehearsal profile. Set
the wide first and the alternate second; neither scene may recall PTZ presets.
Put Ecamm into Preview Mode, stop any recording/stream, open the booth Local
Runner, choose the two feeds, and explicitly confirm the pair of mapped scenes.
The app only requests one scene change at a time and confirms it from Ecamm.
It verifies fresh idle Preview Mode immediately before each Take and never
publishes the preview or retries an unconfirmed cut. Ecamm must resolve to IPv4
on the same Mac; remote instances are intentionally rejected. No frame data is
stored or transmitted to the server.

Before adding motorized following, commission each camera's fixed stage limits
and verify its command/stop behavior independently. In the next rehearsal build
gate every move on a fresh mapped scene, stable tracking and a short override
lease. Never move the on-air camera automatically. Keep wide as the fallback.
