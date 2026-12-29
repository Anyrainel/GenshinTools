# GGScanner shared game data

HoyoData's `hoyodata genshintools` target builds website mappings, then publishes
`public/good/genshin_scanner_data.json` and an identical local copy under
`data/reference/`. No separate OCR/capture JSON endpoints are generated.

The formatVersion 1 document contains `sourceRevision`, `mappings` (OCR names,
GOOD keys, elements and constellation talent bonuses), and `capture` (inventory
definitions, properties, affixes and skill types). The source revision equals
the capture catalog's `git_hash`. No achievement data is included.

GGScanner's scanner, capture and manager share this file and one local cache.
`mapping_achievements.json` remains independently hosted and is downloaded only
for achievement scanning. Manager and capture operations do not need it.

The shared endpoint requires revalidation, supports CORS, and is checked against
the shared document's schema, provenance and collections by
`npm run data:scanner:check` before a web build. Enka reads its capture section;
OCR generation updates its mappings section. The old endpoints are removed.
Normal publishing is a validated Git push; no manual deployment is required.

## Continuous inventory sync

Account management contains the website's single continuous-sync toggle,
one short mode description,
and a visible port input (8765 by default).
There is no separate start button or per-snapshot confirmation.
An app-scoped session keeps polling after account management closes
and while navigating between site pages.
A compact global status bar shows the connection,
latest receipt time and destination account.
It requests `GET /continuous` from the same loopback manager address and configurable port.
Scanners that support the long-polling extension below
hold the request until a newer snapshot exists,
so changes arrive as soon as the scanner publishes them;
other scanners are polled three seconds after the previous request finishes.
Disabling the feature, changing the port, or closing/reloading the tab
cancels the request and discards late responses.
Global enablement and the port are persisted only on this device,
outside account exports and cloud backups,
and resume automatically after a page reload.

The scanner's `{ sessionId, revision, updatedAt, data }` wrapper contains a normal
GOOD v3 export; `updatedAt` is Unix milliseconds. Identical content is not imported
again, and lower revisions in the same scanner session are ignored. Supplied inventory
sections replace their previous section through GOOD conversion and
`applyAccountImport`, preserving omitted sections, character talents and optional
metadata for matching artifacts. Identical physical items retain their multiplicity;
this is not an append-only inventory merge. Optional achievements use the existing
profile-scoped achievement import and never gate inventory readiness.

Successful packet captures include verified account identity in GOOD `metadata.uid`.
Use `resolveIdentifiedImportTarget` in `services/game-account/importRouting.ts`
before reading previous data. Apply its write key, promotion and name together
through `applyAccountImport`. Manual review can explicitly request a separate
profile. UID matching always takes precedence, even if a dialog is stale.
The shared policy and contract test are maintained in GGStarRail. Change
them there and run `node scripts/sync-profile-policy.mjs` in that checkout.
The checked-in copies keep builds independent and require no network lookup.

Identified snapshots update the matching UID profile first. If none exists, they
link the unbound Default profile to that UID, preserving its settings and custom
name. Only create a profile if neither exists. Generated UID profile labels use
the supplied nickname or the UID. Existing distinct inventories stay separate.
Anonymous data always updates the unbound Default profile (ID 0), creating Default
if necessary. The currently viewed profile never chooses the import destination.
Malformed supplied identity is rejected rather than treated as absent. New scanner
sessions, login gaps and lost connections recover automatically without approval.
The scanner clears identity and inventory together on login changes; both its
one-time and continuous packet exports require verified identity.

The scanner publishes the latest successfully decoded baseline, full item-record
updates and confirmed inventory removals. Some scalar-only lock/equipment notification
shapes are not decoded yet. Re-login refreshes the baseline; the UI must not promise
immediate synchronization of every game edit. Disabled capture, waiting for a
baseline, capture failures with diagnostics, older unsupported scanners, invalid
exports, and lost/blocked connections have separate localized recovery states.

### Long-polling extension

Scanners serving `GET /continuous` can optionally let clients wait for the next snapshot
instead of downloading an unchanged one:

```text
GET /continuous?session=<sessionId>&since=<revision>&wait=<seconds>
```

All three parameters are optional.
`session` and `since` name the last snapshot the client has processed,
and `wait` is the longest time in seconds the server may hold the request.

- Without a valid `since`, the endpoint behaves as before:
  `200` with the snapshot, or `503 {"error":"continuous_capture_no_data"}`.
- If the current snapshot has a different `sessionId` or a revision above `since`,
  the server answers `200` with it at once.
  A missing `session` while `since` is given compares as a different session.
- Otherwise, including when there is no snapshot yet,
  the server holds the request for at most `wait` seconds
  and answers `200` as soon as a qualifying snapshot is published.
  If `wait` runs out, it answers `204 No Content` when a snapshot exists,
  and `503 continuous_capture_no_data` when there is still none.
- `wait` is clamped to 0 to 55 seconds;
  a missing or invalid value means 0, and `wait` without a valid `since` is ignored.
- `200` and `204` responses carry `Cache-Control: no-store`.

The website's first request carries no parameters.
It is sent after enabling the sync,
changing the port or reloading the page.
After a snapshot has been imported or found unchanged,
it sends that snapshot's `session` and `since` with `wait=50`,
and aborts such a request after 65 seconds instead of the usual five.
A snapshot whose import failed is not used as the cursor,
so the scanner sends it again.
A `204` is not parsed, marks the inventory as up to date
and is followed by the next request at once.
After a newer `200`, the next request also follows at once,
but only once the scanner has answered a `204`
and neither an error nor an answer that is not newer than the cursor has followed it.
Otherwise the website waits three seconds,
so a scanner replaced on the same port must prove again that it waits.
A server without the extension ignores the parameters
and answers at once with the unchanged revision,
so the website keeps polling it every three seconds.
Scanners without the extension therefore keep working unchanged;
there is no capability flag.
