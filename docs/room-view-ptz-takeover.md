# Room View camera takeover

This release adds a five-minute PTZ takeover on **Cameras**, while the owner's selected Room View feed is live. It is intended to work even when the booth app's **External Controls** switch is off, without changing that setting. A powered-on, paired booth using the updated Room View worker and an opted-in physical NDI camera are still required. The feature does not modify Ecamm, LED Wall output, account sessions, recording, or preset storage.

## Release and verification

1. Apply the service-only Room View takeover migration. Set `FLOBAMA_ROOM_TAKEOVER_USER_ID` in the production app to the exact, verified FloBama owner Auth UUID. Without it the feature is disabled and no ordinary camera permissions change.
2. Deploy the web update. During confirmed idle time, update the booth **Room View worker** to the matching 0.6.16 bundle. Do not start a second worker alongside the existing one.
3. Start Live View from the owner's account. Turn the booth External Controls switch off. Confirm normal remote movement is blocked, confirm takeover with a wrong password (should fail), then approve with the owner's password on the Cameras page itself. Do not send the password to an assistant or put it in logs.
4. Verify one short PTZ movement, release, then check that the feed remains live and movement is blocked again. Also verify expiry and closing the viewer independently. Turn the booth switch back to its prior state and confirm ordinary movement works in its originally permitted state.
5. Check the audit trail for takeover/explicit release. No password or secondary session token should appear. Remove the owner setting or restore the previous worker to disable takeover if needed. Neither affects the feed itself.

The same worker release also adds the cellular motion timing fix. It retains the 900 ms cap on time in the queue and the native stop timer, while allowing up to 1.8 seconds total from phone gesture to booth. Verify the down arrow with a deliberate press over cellular, then rapid direction changes and release, with the booth idle. No test should move a camera during a live show or recording.

## 0.6.17 and later: updating from the Mac app

With an existing booth pairing, open **FloBama OS → Settings → Room View camera worker**.
The row shows the installed desktop bundle and the running camera worker separately. Select the
existing NDI feed and choose **Update Room View worker** when the booth is idle. The app prepares
the dependencies before stopping the identified, versioned Room View process. It doesn't
change pairing, the camera block or the LED wall runner. Wait for the new worker to show as
online before testing PTZ in the Cameras page. For first-time pairing, use the documented
booth setup process.
