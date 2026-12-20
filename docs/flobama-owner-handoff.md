# FloBama OS owner handoff

The owner should find the next scheduled show, the wall connection, and the camera view without opening setup. Check the owner view on a phone, then separately check production and Server Station with appropriate test roles. Don't use an owner account for the booth or share logins.

## UX checklist
- Put Today's schedule and the next published show before reports.
- Group navigation by task; preserve role visibility and existing destinations.
- Show actionable, date-ordered alerts rather than raw setup errors.
- Separate Preview from Go Live. Distinguish a submitted command from verified output.
- Keep the dashboard single-column on a phone with quick jumps to live controls.
- Use existing role and menu grants for landing pages; don't infer an owner's identity or grant more access.

## Backlog: Job Positions
Let an authorized admin create venue-specific positions, set each position's menu visibility and allowed capabilities once, and assign exactly one position per person. Show a preview of the resulting access before saving. Enforce privileges on the server independently from nav visibility. Plan how existing grants map to positions before migrating; require review for any expanded access, and protect the master admin and dedicated booth/service logins. Do not change existing access as part of the layout work.

## Follow-up: Room View time to first picture
Zak reported 20–30 seconds from the initial page load. Measure page load to start, relay credentials and candidate gathering, booth answer and NDI first frame, and browser first visible frame on an authorized off-show cellular check. Compare cold and same-session warm starts. Do not claim a zero-second cold start. Preserve current visibility, timeout, and privacy limits. If the booth opens NDI after signaling instead of alongside it, test overlapping the work; keep a camera session warm only while an authorized viewer is using Room View, not around the clock.
