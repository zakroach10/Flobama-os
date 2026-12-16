# FloBama Food Challenge

Server Station starts the existing LED wall timer for a guest who signed the GoHighLevel waiver, then staff mark the attempt Won or Lost. GoHighLevel stays the system of record for the person, the waiver, and the result tags. FloBama OS does not host the signup form or the waiver.

This change does not apply the database migration, does not merge, and does not deploy.

## What already existed

- Private Integration Token: `GHL_PRIVATE_TOKEN` and `GHL_LOCATION_ID` in `src/lib/env.ts`, sent only from the server by `src/lib/ghl/client.ts`. Booking and Social Planner call GoHighLevel on demand. There is no GoHighLevel webhook in the app today, and no contacts-search call.
- One LED timer: `led_wall_timers`, Server Station → Timer (`/server/timer`), public `GET /api/public/v1/screens/led/timer`. Hosted `/display/led` and `/display/timer`, plus the Local Runner wall player, render `timer.label` and the clock. While the timer is active, the runner cuts OBS to the timer scene and cuts back when it stops (PRs 145, 147, 149).
- Contacts API used today is `GET /contacts/{contactId}` after an association lookup. Tags are not read.

## What this adds

Server Station → Food Challenge (`/server/food-challenge`), also on the phone dock More menu. It lists contacts and identifies each by GoHighLevel contact id.

Eligibility for Start:

- The contact has the tag `Waiver Signed` (matched without case sensitivity).
- That contact has no Food Challenge attempt yet.
- No other attempt is in progress for the venue.

Start re-reads the contact with `GET /contacts/{id}` before it writes anything. A missing tag, a failed request, or a tag list the API did not include leaves the timer off and says why. Search can lag a new tag by a few seconds (GoHighLevel documents this on Contacts Search). The screen polls every 15 seconds and has Refresh.

The waiver workflow webhook is the prompt path. It stores a signal only. A signal does not skip the tag check.

Start calls the same timer write as Server Station → Timer: one `led_wall_timers` row, countdown mode, label `{name} is attempting the FloBama Food Challenge`. Pause, Resume, and Restart on this screen call that same timer. Restart uses the countdown from the attempt and does not create a second attempt. The Local Runner bundle is unchanged because it already paints `timer.label`.

Staff press Won or Lost. Reaching 0:00 does not record a result. Won adds the tag `Challenge Won`. Lost adds the tag `Challenge Lost`. Both go through `POST /contacts/{contactId}/tags`, which the current Contacts API documents as Version `v3`. Tags are names. The API trims and lower-cases them and ignores a tag the contact already has. These calls send `Version: v3`. Booking and Social Planner keep `GHL_API_VERSION`.

The attempt row is unique per contact and only one row per venue can be `in_progress`. Recording the same result again retries the tag. Recording the opposite result is rejected. A failed tag stays on the same attempt with `tag_sync_status = failed` and a Retry control.

## Environment

Do not create a new GoHighLevel token. Reuse the Private Integration Token already on the server.

| Variable | Role |
| --- | --- |
| `GHL_PRIVATE_TOKEN` | Existing server-only Private Integration Token. Needs `contacts.readonly` and `contacts.write` on the FloBama sub-account. |
| `GHL_LOCATION_ID` | Existing sub-account location id. Not stored in this repo. |
| `GHL_API_VERSION` | Unchanged. Default `2021-07-28` for booking and social. |
| `GHL_FOOD_CHALLENGE_WEBHOOK_SECRET` | New shared secret for the waiver webhook only. Not the integration token. The workflow sends it as header `x-flobama-webhook-secret`. If it is unset, the webhook rejects every call. |

Apply `supabase/migrations/20261216000078_food_challenge.sql` in the Supabase SQL editor before using the screen. The app does not apply it.

## Waiver webhook

In the FloBama sub-account, on the workflow that adds `Waiver Signed` after the waiver is signed:

1. Trigger: Contact Tag, tag is `Waiver Signed`. If the form workflow adds that tag in an earlier step, put this webhook after that step instead.
2. Action: Webhook, POST `https://admin.flobamadowntown.com/api/webhooks/ghl/food-challenge`.
3. Custom header: `x-flobama-webhook-secret` = the value of `GHL_FOOD_CHALLENGE_WEBHOOK_SECRET`.
4. JSON body:

```json
{
  "contact_id": "{{contact.id}}",
  "location_id": "{{location.id}}",
  "first_name": "{{contact.first_name}}",
  "last_name": "{{contact.last_name}}",
  "email": "{{contact.email}}",
  "phone": "{{contact.phone}}",
  "tags": "{{contact.tags}}"
}
```

The endpoint also accepts `contactId`, a nested `contact` object, and comma-separated tags. If `tags` is present and does not include Waiver Signed, the call is ignored. If `location_id` is present it must match `GHL_LOCATION_ID`.

Contacts Search (`POST /contacts/search`, filter `tags` `eq` `Waiver Signed` or `waiver signed`) is the polling fallback when the webhook is late or was never configured. The screen says so when search fails.

## Ben's pipeline workflow

This is GoHighLevel setup. FloBama OS does not move pipeline stages.

How the contact and the opportunity are tied: an opportunity belongs to a contact. Contacts Search returns `opportunities[]` with `id`, `pipeline_id`, `pipeline_stage_id`, `monetary_value`, and `status` on that contact. A Contact Tag workflow runs for that contact, so its opportunity action addresses opportunities for the same person. If the contact has exactly one opportunity when Start runs, the attempt stores that id. If there are zero or more than one, it stores a null id and the count. It does not guess, and it never calls the opportunities API.

### Challenge Lost

1. Trigger: Contact Tag.
2. Filter: tag is `Challenge Lost` (also match `challenge lost` if the Add Tags API has lower-cased it).
3. Action: Update Opportunity.
4. Filter the opportunity to the Food Challenge pipeline. The pipeline id is not in this repo.
5. Set the stage to `Challenge Lost`. The stage id is not in this repo.

### Challenge Won

1. Trigger: Contact Tag.
2. Filter: tag is `Challenge Won` (and `challenge won` if tags are stored lower-cased).
3. Leave the next action unconfigured until Ben confirms what should happen after a win. Do not invent a stage.

## OBS

No new scene. Food Challenge uses the timer scene and the switch-back already set under Screens → Timer (`timer_obs_scene_name` and `timer_return_obs_scene_name`). Starting the challenge makes the timer active, so the Local Runner cuts to that scene. Won, Lost, or Stop on the timer screen makes it inactive, and the runner cuts back. A countdown left at 0:00, or a pause, still returns to house ads after 2 minutes. That does not mark Won or Lost. Restart on the Food Challenge screen puts the same attempt back on the wall.

Hosted sources that already show the timer keep working: `/display/led`, `/display/timer`, and `GET /api/public/v1/screens/led/timer`.

## Unresolved inputs

Confirmed from the owner, not from an id in the repo: tag names `Waiver Signed`, `Challenge Won`, and `Challenge Lost`.

Not in the repo, and not verified against the live sub-account from this environment (the Private Integration Token is not available here):

- Location id (the value of `GHL_LOCATION_ID`).
- Signup form id and waiver form or document id.
- Tag ids, if a workflow filter requires them. The contacts API used here takes tag names.
- The exact stored casing after GoHighLevel lower-cases tags added through the API.
- Food Challenge pipeline id and the Challenge Lost stage id.
- Ben's next step after Challenge Won.
- The official countdown length. Staff enter it on the Food Challenge screen until that length is decided.
- Whether a guest who already finished may attempt again. This version allows one attempt per contact.
