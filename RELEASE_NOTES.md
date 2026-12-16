# Release notes

What changed in FuelTracker, newest first. Every merge to `main` is deployed,
so each date is the day those changes went live (UTC).

Each note starts with what changed **as someone using the app would see it**;
the *Technical* line is for developers, with links to the issue and the pull
request. Every pull request that closes an issue adds its note here — the
"Release notes" check refuses one that does not
([how it works](docs/development.md#release-notes)).

## 2026-12-16

- **No change you'll see: the test coverage report no longer shows the
  Firestore layer as almost untested.** It is tested against the database
  emulator, which that report does not run, so it is now left out of it,
  and the report says where it is tested instead.
  *Technical:* `src/data/firebase/**` is added to the coverage `exclude` in
  `vite.config.ts`; `scripts/coverage/summary.ts` adds a line naming the
  emulator suites; `guardrails.test.ts` holds the exclusion list exactly.
  Mutations in `197-coverage-firestore.json`.
  [#197](https://github.com/kja031199/fueltracker-web/issues/197) ·
  [PR #219](https://github.com/kja031199/fueltracker-web/pull/219)

- **No change you'll see: the sign-in error messages, the backup prompt's
  reasons, following the system's dark mode and the update prompt are now
  each checked by a test.** Each was shown to people but never run by the
  suite, so a mistake in one would have gone unnoticed.
  *Technical:* the sign-in error wording moves from
  `firebase/authProvider.ts` to `src/data/signInError.ts`
  (`explainSignInError`), outside the SDK boundary, and is tested code by
  code. New `BackupBanner.test.tsx`, `theme.test.ts` (stubbed `matchMedia`,
  both listener APIs) and `useServiceWorker.test.tsx` (stubbed
  `registerSW`). A duplicate `base64ToBytes` test in `backupFormat.test.ts`
  is removed; `receiptBounds.test.ts` keeps it. Mutations in
  `195-test-gaps.json`.
  [#195](https://github.com/kja031199/fueltracker-web/issues/195) ·
  [PR #218](https://github.com/kja031199/fueltracker-web/pull/218)

- **No change you'll see: the rules for what someone you share a car with may
  write are now written once, for fill-ups and services alike.** A future fix
  to them can no longer reach one kind of entry and miss the other.
  *Technical:* `firestore.rules` gains `memberCreate()` and `memberUpdate()`,
  called by the member create and update clauses of `fillUps` and `services`;
  a service's `enteredBy` is now read with `get`, as a fill-up's was (every
  service has the key). `rulesLimits.test.ts` holds the clauses to the two
  functions; a new emulator test refuses a member's service edit in a bad
  shape. Mutations in `191-member-writes.json`; `006-service-sync.json` and
  `188-member-stamp.json` re-anchored.
  [#191](https://github.com/kja031199/fueltracker-web/issues/191) ·
  [PR #216](https://github.com/kja031199/fueltracker-web/pull/216)

- **The account now refuses a negative or zero amount from anywhere, not
  just from the app.** The app has always refused a fill-up with no gallons
  or a negative price, a service with a negative cost, and a service interval
  of zero; now the account itself refuses them too, so nothing written to it
  by other means can hold them. Deleting an entry works as before.
  *Technical:* `firestore.rules` adds `positive`, `optionalPositive` and
  `atLeastZero` (`@trap #190`): a live fill-up's or submission's `odometer`,
  `gallons` and `pricePerGallon` above zero; a live service's `cost` zero or
  more and `odometer` null or above zero; each interval measure null or above
  zero. Tombstones are exempt. `rulesLimits.test.ts` holds each field to its
  write gate. Mutations in `190-rule-signs.json` and
  `190-rule-signs-gates.json`.
  [#190](https://github.com/kja031199/fueltracker-web/issues/190) ·
  [PR #215](https://github.com/kja031199/fueltracker-web/pull/215)

## 2026-12-13

- **A backup file over 100 MB is refused with a message, instead of freezing
  the page.** Importing a very large or crafted file used to read all of it
  first; now its size is checked before a byte is read.
  *Technical:* `importFile` in `fuelLog.tsx` checks `File.size` against
  `MAX_BACKUP_FILE_BYTES` (`backupFormat.ts`, `@trap #189`) before
  `file.text()`, as the foreign-CSV path already did. Mutations in
  `189-backup-size.json`.
  [#189](https://github.com/kja031199/fueltracker-web/issues/189) ·
  [PR #214](https://github.com/kja031199/fueltracker-web/pull/214)

- **A shared car's owner can always edit its fill-ups and services.**
  Someone you shared a car with could, with a modified app, keep re-dating an
  entry's hidden edit time a month ahead, so your own edits to it were always
  refused. Their edits may now be dated at most a day ahead, and your next
  edit wins. An honest member is affected only if their device once took a
  time more than a day fast from another device; their edits then wait for
  it, kept on the device.
  *Technical:* `firestore.rules` adds `memberAheadMs()` (one day, equal to
  `MAX_MEMBER_AHEAD_MS` in `syncClock.ts`, below `MAX_ADOPTED_SKEW_MS`) and
  `memberStamp()`, checked by every member create and update of a fill-up or
  service; the owner keeps the 31-day bound. The in-memory sharing account
  matches. Emulator tests show the owner outbidding the furthest-ahead stamp a
  member may write. Mutations in `188-member-stamp.json` and
  `188-member-stamp-client.json`.
  [#188](https://github.com/kja031199/fueltracker-web/issues/188) ·
  [PR #213](https://github.com/kja031199/fueltracker-web/pull/213)

- **The service form says why a cost is refused.** Typing a negative cost, or
  something that is not a number, on a service used to leave the save button
  off with no reason given; the cost field now says "The cost is a number,
  zero or more." An empty cost still just waits for one.
  *Technical:* `useServiceForm` returns `costInvalid`, shown by `ServiceForm`
  as the cost field's description. New `src/ui/ServiceFormPaths.test.tsx`
  covers the form's untested paths: a receipt photo attached (stored as the
  re-encoded copy) or refused (not an image, empty, too large), the picker
  emptied after a choice and with no file chosen, a submit the gate refuses
  (nothing reaches the store), an invalid typed date in both forms, and markup
  in a service's text shown as text. Mutations in `194-service-form.json`.
  [#194](https://github.com/kja031199/fueltracker-web/issues/194) ·
  [PR #212](https://github.com/kja031199/fueltracker-web/pull/212)

- **Dates must be real: from 1990 up to today.** A fill-up or service you
  enter or edit can no longer be dated before 1990 or more than a day ahead;
  the date field says so and the save stays off. A service typed as 2062 for
  2026 used to be kept and push that service's due date decades out, silencing
  its Overdue and Due soon reminders. Rows you already have are never refused
  for their date: a restored backup or a sync keeps them and now says how many
  are dated out of range, so you can fix them.
  *Technical:* one rule in `src/domain/entryDate.ts`, shared by both write
  gates (a required `now: Date | null`; `null` only for stored rows), links,
  another app's CSV and photo EXIF; `serviceDue` skips a service dated more
  than a day ahead. `importBackup` counts live rows written out of range
  (`ImportSummary.datedOutOfRange`, against the wall clock), shown in
  `BackupSection.tsx` and the sync notes (`useSync.ts`). Mutations in
  `193-entry-dates.json` and `193-date-report.json`.
  [#193](https://github.com/kja031199/fueltracker-web/issues/193) ·
  [PR #210](https://github.com/kja031199/fueltracker-web/pull/210) ·
  [PR #211](https://github.com/kja031199/fueltracker-web/pull/211)

- **A scanned receipt takes the photo's date when none is printed.** When you
  fill the form in from a receipt photo and the receipt shows no date, the
  date now comes from when the photo was taken. A date printed on the receipt
  still wins, and a photo date in the future or before 1990 is ignored. Until
  now the photo's date was never read, so such a scan suggested no date.
  *Technical:* exifr's `mini` build has no tag dictionary, so asking it for
  `DateTimeOriginal` by name threw and every photo came back dateless.
  `src/ui/photoMetadata.ts` now asks for tags 36867 and 36868 by number (GPS
  still off), and the pure `src/domain/scanning/exifDate.ts` parses the EXIF
  string as local time and applies the guard; `src/test/exifJpeg.ts` builds a
  real EXIF JPEG for the tests. Mutations in `192-photo-metadata.json`.
  [#207](https://github.com/kja031199/fueltracker-web/issues/207) ·
  [#192](https://github.com/kja031199/fueltracker-web/issues/192) ·
  [#196](https://github.com/kja031199/fueltracker-web/issues/196) ·
  [PR #209](https://github.com/kja031199/fueltracker-web/pull/209)

- **Delete your data.** Settings → *Delete my data* erases every car, fill-up,
  service, receipt photo and location in your account and on this device, then
  signs you out. It offers a backup first and asks you to type `DELETE`. Your
  other devices empty themselves the next time they sync, rather than putting
  anything back. Cars shared with you stay with their owners, and you leave
  them; cars of yours stop being shared. If it stops part way, pressing again
  finishes it.
  *Technical:* `src/data/erasure.ts` writes `users/{uid}/erasure/marker` (the
  server's time) first, leaves the shares, then hard-deletes the tree
  (`FirestoreRemoteStore.deleteTree`); `syncAll` reads the marker before
  anything else and a device whose data began earlier (`DexieErasureMark`, set
  when its database is created) empties itself. `firestore.rules` gains the
  marker's path and owner-only deletes; invariant 3 changes. Mutations in
  `185-delete-my-data.json`.
  [#185](https://github.com/kja031199/fueltracker-web/issues/185) · [PR #206](https://github.com/kja031199/fueltracker-web/pull/206)

- **See what's due when you open the app.** The dashboard now starts with a
  *Due and overdue* card for the selected car: services that are overdue or due
  soon, with how far over or how much is left and the due date, each a tap away
  from the Service tab. If you haven't logged a fill-up for a while — three
  weeks, or one and a half times your usual gap if that's longer — it says so;
  *Not now* hides that until your next fill-up. When nothing is due, there's no
  card. Reminders are in the app only: nothing alerts you while it is closed,
  since there are no push notifications or background sync.
  *Technical:* the threshold is `src/domain/logNudge.ts` (median gap, the
  three-week floor, clock skew); "Not now" is the account preference
  `logNudgeDismissed` in `src/ui/logNudge.ts`, per car; the card is
  `src/ui/DueCard.tsx`, replacing the one-line "Service overdue" warning. No
  rules change. Mutations in `181-due-card.json`.
  [#181](https://github.com/kja031199/fueltracker-web/issues/181) · [PR #205](https://github.com/kja031199/fueltracker-web/pull/205)

## 2026-12-12

- **Bring your history over from another app.** In Settings → Backup, *Import
  a file* now takes a CSV exported by Fuelly or any other app. A Fuelly file is
  recognised; for any other you say which column is the date, odometer, volume
  and price. You see the first rows, pick your units and the car — or name a
  new one — and nothing is saved until you press *Import*. Dates that could be
  read either way are asked about, rows that can't be read are listed with the
  reason, and importing the same file twice adds nothing.
  *Technical:* `src/data/foreignCsv.ts` (part 1, PR #203) reads and converts
  every row through `makeFuelEntryDraft`; `classifyCsv` sends FuelTracker's own
  CSV to `parseCsv` as before; a CSV over `MAX_FOREIGN_CSV_BYTES` is refused
  before it is read; `FuelTrackerStore.importFillUps` skips duplicates and
  writes in one transaction; the preview is `ForeignImport.tsx` and
  `ColumnMappingStep.tsx`, offering only your own cars. Mutations in
  `180-foreign-csv.json` and `180-import-preview.json`.
  [#180](https://github.com/kja031199/fueltracker-web/issues/180) · [PR #204](https://github.com/kja031199/fueltracker-web/pull/204)

- **Nothing you see changes.** The app's Google sign-in and database key now
  work only from the app's own website, and only for what the app uses.
  *Technical:* the Firebase console settings are recorded in
  `docs/deploying.md`, checked on Dec 12:
  - Google is the only sign-in provider;
  - `localhost` is removed from the authorized domains;
  - the browser API key is limited to the two hosting origins and to the
    Identity Toolkit, Token Service and Cloud Firestore APIs (it had about
    25);
  - sign-in was verified in a private window afterwards.

  App Check stays deferred.
  [#186](https://github.com/kja031199/fueltracker-web/issues/186) · [PR #202](https://github.com/kja031199/fueltracker-web/pull/202)

- **Nothing you see changes.** The project's automatic helper is now stopped,
  not just told, before it merges a change to the deploy setup, the database's
  security rules or its own instructions.
  *Technical:* the merge guard (`.claude/hooks/merge-guard.ts`, #183).
  - It is a Claude Code `PreToolUse` hook that refuses any command merging a
    pull request that touches a path `.github/CODEOWNERS` owns.
  - It recognises the REST route by any client, `gh pr merge` and the GraphQL
    mutation, and counts a renamed file under both its old and new paths.
  - It fails closed, and protects itself.
  - GitHub alone could not do this: a ruleset requiring Code Owner review let
    the owner's own credential through (#199).
  - The docs no longer claim GitHub enforces it.
  - `mergeGuard.test.ts` covers spellings, edge cases and the fail-closed paths,
    with 13 recorded mutations, all killed. It was also checked against real
    pull requests (#198 and #199 refused; #175 and #177 allowed).
  [#183](https://github.com/kja031199/fueltracker-web/issues/183) · [PR #201](https://github.com/kja031199/fueltracker-web/pull/201)

- **Nothing you see changes.** Updates to the app's building blocks now wait a
  week before they can be installed, and the project's automatic helper can no
  longer merge changes to its own rules, the deploy setup or the database's
  security rules.
  *Technical:* supply-chain and agent hardening from the December review.
  - `.github/dependabot.yml` gives every ecosystem a 7-day cooldown (30 days
    for a major). `docs/agent.md` refuses any version younger than 7 days.
    Security updates are not delayed.
  - A new `.github/CODEOWNERS` owns everything on the agent's never-list. With
    the `main` ruleset requiring Code Owner review and no admin bypass, GitHub
    refuses those merges, since no author can review their own pull request.
  - `agent.test.ts` holds the never-list and CODEOWNERS together, and checks
    the cooldown and the agent's rule. Five new recorded mutations are killed.
  [#184](https://github.com/kja031199/fueltracker-web/issues/184) · [#183](https://github.com/kja031199/fueltracker-web/issues/183) · [PR #198](https://github.com/kja031199/fueltracker-web/pull/198)

- **Log your car's services and repairs, and see when the next one is due.** A
  new **Service** tab keeps each car's oil changes, tires, brakes, battery,
  inspections, registrations and repairs, with the cost, shop, notes and a
  receipt photo. Set how often each is due, by distance, months or both, and
  the tab shows what is **Overdue** or **Due soon**; the dashboard says when
  something is overdue, and adds service spend and the cost of running the car.
  Reminders appear only while the app is open. A shared car's members see and
  log its services too.
  *Technical:* built in parts: the domain gate and due maths, Dexie v5
  storage and backup, sync and rules (owner and member), the tab, the dashboard
  costs, a car's `serviceIntervals` (a rules key), and here the interval form
  (`ServiceIntervalsForm`, a `useFuelLog().setServiceIntervals` write, own
  cars only) and the reminders (`useServiceDue`).
  [#6](https://github.com/kja031199/fueltracker-web/issues/6) · [PR #179](https://github.com/kja031199/fueltracker-web/pull/179)

## 2026-12-06

- **Nothing you see changes.** The project's dependency security warnings are
  cleared, and the daily helper now watches for new ones.
  *Technical:* GitHub listed 29 open Dependabot alerts, 14 of them high, and a
  second batch of 32 arrived the same afternoon, 4 of them critical.
  - **Fixed, 30 in all:**
    - first batch, app dev tooling: `undici`, `fast-uri`,
      `serialize-javascript` (#164);
    - first batch, deploy CLI, now the newest `firebase-tools` 15.x: `tar`,
      `@hono/node-server` (#165);
    - second batch: `websocket-driver` (Firebase's Node WebSocket client),
      `cross-spawn`, `terser` and `ws` (#167).
  - **Dismissed with written reasons, 31:** these have no fix their tree can
    take without a major version. The reasons are in `docs/security.md` and
    `docs/deploying.md`.
  - **Nothing shipped changed:** none of the alerted packages is in the built
    site. The site, its service worker included, is byte-identical before and
    after.

  `docs/agent.md` now puts security alerts in the agent's inbox. It fixes the
  ones inside the app's ranges, and asks about the rest. It never dismisses one
  itself; `agent.test.ts` holds both rules.
  [#163](https://github.com/kja031199/fueltracker-web/issues/163) · [PR #166](https://github.com/kja031199/fueltracker-web/pull/166)

- **Read the odometer from a photo.** On the fill-up form, **Read the odometer
  from a photo** finds the mileage on a dashboard picture and offers it — use
  it or discard it; nothing is filled in until you say so. It reads in your
  own distance unit, ignores the clock, trip meter and temperature, and flags
  a reading below the last one or far beyond it. Segment-style displays may
  not read; typing still works as before.
  *Technical:* `readOdometer` wraps the ported `parseOdometer` with the unit
  conversion, judging the reading against the car's last reading and median
  gap in the reader's unit; `scanOdometer.ts` reuses the receipt intake and
  reader; the hook holds the offer until it is taken. Thirteen recorded
  mutations, all killed.
  [#143](https://github.com/kja031199/fueltracker-web/issues/143) · [PR #160](https://github.com/kja031199/fueltracker-web/pull/160)

## 2026-12-05

- **Nothing you see changes.** A scheduled helper now checks on the project
  every day: it fixes broken builds, reviews dependency updates, and works
  through prioritised issues, asking before anything that needs a decision.
  *Technical:* `docs/agent.md` is the procedure for a daily Claude Code
  scheduled task, shaped like Anthropic's "always-on agents" pattern:
  - **inbox:** GitHub, read each run;
  - **memory:** the "Agent log" issue, #157;
  - **permissions:** the session proxy holds the credential, and a never-list
    is deferred to the owner;
  - **outbox:** quiet unless something happened.

  It merges only its own pull requests, and only the grouped minor and patch
  Dependabot updates, and only when every required check is green.
  `src/test/agent.test.ts` keeps the checks it waits for equal to the
  workflows' job names; four recorded mutations prove it.
  [#156](https://github.com/kja031199/fueltracker-web/issues/156) · [PR #158](https://github.com/kja031199/fueltracker-web/pull/158)

## 2026-11-12

- **Nothing you see changes.** The guide for working on the app is a short
  index again, and every rule it used to retell sits beside the code it is
  about.
  *Technical:* `CLAUDE.md` is 122 lines, down from 896 when #100 began: what
  the app is, how to work, the nine invariants, and how to list the rules
  (`git grep -n '@trap'`). The last rendering, testing and toolchain rules
  moved into their modules, which makes 103 tagged rules in all; the two that
  belong to no module are under "Testing rules" in `docs/development.md`.
  `docs.test.ts` now holds `CLAUDE.md` to 160 lines and requires every
  `@trap` to name its issue, with at least 103 of them; five recorded
  mutations prove each guard can fail. Also fixed: `fixtures.ts` named a test
  file that does not exist.
  [#100](https://github.com/kja031199/fueltracker-web/issues/100) · [PR #155](https://github.com/kja031199/fueltracker-web/pull/155)

- **Nothing you see changes.** The rules for working on sync, storage, the
  security rules and the deploy now sit in the code they govern, not in one
  long file.
  *Technical:* the 54 "Rules and deploy" and "Data and sync" entries leave
  `CLAUDE.md` (896 → 526 lines) as 62 `@trap #N —` paragraphs in the docblocks
  and header comments of 38 files — modules, `firestore.rules` and the
  workflows — each tagged with the issue that made the rule, so
  `git grep -n '@trap'` lists them all. `cspWatch.ts` no longer calls the CSP
  report-only.
  [#100](https://github.com/kja031199/fueltracker-web/issues/100) · [PR #154](https://github.com/kja031199/fueltracker-web/pull/154)

## 2026-11-11

- **Nothing you see changes.** The documentation says what is true today, and
  says each thing once.
  *Technical:* stale statements fixed — the OCR check's scenario count, the
  CSP described as report-only, the "lines of domain logic" figure, and
  `docs/port.md`'s "not built" list, now split into "Left out on purpose" and
  "Planned against, then built". The docs index lives only in
  `docs/README.md` and the command list only in `docs/development.md` (now
  with every script), each linked from the README; `docs.test.ts` keeps both
  single. Part one of three on #100.
  [#100](https://github.com/kja031199/fueltracker-web/issues/100) · [PR #153](https://github.com/kja031199/fueltracker-web/pull/153)
- **Nothing you see changes, and the app can't quietly get bigger.** Each
  part of the app that a browser downloads now has a size limit, checked on
  every change.
  *Technical:* the last of #99: a gzipped budget per chunk
  (`bundleBudget.build.test.ts`); test coverage measured on every pull
  request and shown in its summary, informational only; a pull request
  template that copies CLAUDE.md's checklist (kept identical by a test);
  Playwright pinned as a devDependency with `npm run check:ocr`;
  `.git-blame-ignore-revs` for the Prettier reformat; `PAGES_BASE` removed.
  The mutation runner now refuses to start when a selected mutation is tested
  against a build that does not exist (which read as a kill), and the weekly
  mutation run builds first.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #152](https://github.com/kja031199/fueltracker-web/pull/152)
- **Nothing you see changes.** The code is now laid out the same way
  everywhere, by a tool rather than by hand.
  *Technical:* Prettier, configured to the style the code already used
  (single quotes, 120 columns, trailing commas) and limited to TS/JS/CSS,
  reformatted the code once; `npm run format:check` now runs in the main CI
  check. Six recorded mutations the reformat moved were re-anchored and are
  still killed. Part three of four on #99.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #151](https://github.com/kja031199/fueltracker-web/pull/151)
- **Nothing you see changes.** The checker for broken links in the
  documentation is up to date.
  *Technical:* lychee bumped nine minor versions to its latest release, the
  second bump the weekly pin check asked for. Releases are now tagged
  `lychee-v<version>` with a version-free asset name and a published
  `.sha256`, which the pin now comes from (the old release published none),
  confirmed against a separate download. Same options; it passes the docs and
  still fails a broken file link or heading anchor.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #150](https://github.com/kja031199/fueltracker-web/pull/150)
- **Nothing you see changes.** The scanner that checks every change for leaked
  passwords is up to date.
  *Technical:* gitleaks bumped to its latest release, the first bump the weekly
  pin check (#148) asked for. Its SHA-256 is the release's published checksum,
  confirmed against a separate download; the new version scans the whole
  history clean with the same options.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #149](https://github.com/kja031199/fueltracker-web/pull/149)
- **Nothing you see changes.** The tools that check every change for leaked
  passwords and broken links are now checked weekly for newer releases, so
  they don't quietly age.
  *Technical:* `scripts/pins/check.ts` reads the gitleaks and lychee pins from
  `checks.yml` (environment variables Dependabot cannot see), asks GitHub for
  each tool's latest release, and fails when a pin is behind;
  `.github/workflows/pins.yml` runs it weekly and on demand. It only reports —
  a bump still pins its SHA-256 by hand. The docs no longer quote any pinned
  version, and `pins.test.ts` keeps them from doing so again. Part two of four
  on #99.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #148](https://github.com/kja031199/fueltracker-web/pull/148)
- **Nothing you see changes.** Each change is now built and tested once on its
  way to the live site instead of twice, so updates go out sooner.
  *Technical:* one composite setup action (`.github/actions/setup`) for every
  job that runs app code but the deploy key job: Node from `.nvmrc` (the one
  place the version is written; `engines.node` and `@types/node@^22` follow
  it), `npm ci`, the npm cache keyed on both lockfiles, and on request the
  pinned Firebase CLI, a pinned Java and a cached emulator JAR. `ci.yml`'s
  test job now runs on pull requests only; on a merge the deploy's build job
  is the one build and test. `workflows.test.ts` reads composite actions too.
  Part one of four on #99.
  [#99](https://github.com/kja031199/fueltracker-web/issues/99) · [PR #147](https://github.com/kja031199/fueltracker-web/pull/147)
- **Nothing you see changes.** The checks that guard your data — who can read
  it, what a sync may write, what a deleted entry keeps — are now re-tested
  every week by breaking each on purpose, so a test that quietly stops
  protecting something is noticed.
  *Technical:* 418 mutations recorded as data in `scripts/mutations/sets/`,
  converted from each pull request's scripts since #77 and rebuilt for the
  rules and data-boundary rows kept before it; `npm run mutate` runs them
  inside one Firestore emulator and fails on a survivor, and
  `mutation.yml` runs them weekly and on demand. `mutations.test.ts` fails a
  pull request that leaves a recorded mutation stale. The run found one real
  gap — a sync's shared view not refreshed after its merge went unnoticed —
  now covered in `syncReads.test.ts`. Replaces the hand-counted table in
  `docs/development.md`.
  [#98](https://github.com/kja031199/fueltracker-web/issues/98) · [PR #146](https://github.com/kja031199/fueltracker-web/pull/146)

## 2026-11-10

- **Nothing you see changes.** The shared-car tests now read the way the
  real app does, so they test the program you use.
  *Technical:* the test doubles moved out of production modules into
  `src/data/testing/` (`InMemoryRemoteStore`, `InMemorySharingWorld` and its
  sharing and scoped remotes, `InMemoryShareLedger`), roughly halving
  `remote.ts` and `sharing.ts`. The member's scoped pull now matches
  `FirestoreScopedRemote.pull` — the car's document on every pull and a
  cursor of that car's own — instead of filtering the owner's incremental
  pull; `scopeSnapshot`, used only by the fake, is gone.
  `reachable.test.ts` refuses an `InMemory*` class in a production module
  other than the two production runs, and the app reaching any test code.
  Closes #96.
  [#96](https://github.com/kja031199/fueltracker-web/issues/96) · [PR #145](https://github.com/kja031199/fueltracker-web/pull/145)
- **The weekday price chart starts the week where your calendar does: on
  Monday in Germany, on Sunday in the US.** Nothing else you see changes.
  *Technical:* dead code removed — the never-shown vehicle comparison,
  `store.submitFillUp` (tests now queue through `receiveSubmission`),
  `rowsToPush`, two test-only length constants, a re-export, and three unused
  domain helpers. `firstWeekdayForLocale`, computed and never called, now
  orders the chart. The odometer parser is kept for
  [#143](https://github.com/kja031199/fueltracker-web/issues/143);
  `saveHasOnboarded` and the demo history moved to `src/test/`; misplaced doc
  comments fixed. `src/test/reachable.test.ts` walks the imports from
  `main.tsx` and refuses a production file nothing reaches. Part one of two on
  #96.
  [#96](https://github.com/kja031199/fueltracker-web/issues/96) · [PR #144](https://github.com/kja031199/fueltracker-web/pull/144)
- **The weekday price chart names days in your browser's language ("Di"
  for Tuesday in German), like the dates beside it.** A date the app cannot
  read now shows "—" instead of "Invalid Date". Everything else reads as
  before.
  *Technical:* the last English left the domain layer: unit names and nouns,
  weekday names, grade and range labels moved to `ui/words.ts`, the unused
  metric names were deleted, and `WeekdayPrice` lost its `symbol`.
  `src/test/domainWords.test.ts` reads every string literal in `domain/` and
  refuses English, except the stored grade ids and the `'All'` range id. The
  last of four steps on #94.
  [#94](https://github.com/kja031199/fueltracker-web/issues/94) · [PR #142](https://github.com/kja031199/fueltracker-web/pull/142)
- **Sync messages write their numbers the way your browser does: "1.200
  rows" in German.** Nothing else you see changes; the dashboard's words are
  ready to be translated.
  *Technical:* `domain/` now returns numbers for the KPIs, weekday insight,
  chart summaries and showdown rows, and `ui/kpiText.ts`, `insightText.ts`,
  `charts/chartSummary.ts`, `showdownText.ts` and `wording.ts` write the
  sentences, byte for byte as before. `DisplayProvider` moved above
  `FuelLogProvider` so `useSync`'s counts use the display locale. The third
  of four steps on #94.
  [#94](https://github.com/kja031199/fueltracker-web/issues/94) · [PR #141](https://github.com/kja031199/fueltracker-web/pull/141)
- **Messages count properly: "1 fill-up", "3 rows were", never "fill-up(s)".**
  Backup, import and sync messages, the dashboard's missed-fill warning and
  "minutes ago" all agree with their numbers now.
  *Technical:* `countOf(n, { one, other }, locale)` in `format.ts` picks the
  form with English `Intl.PluralRules` — the words are English, so the
  reader's locale must not decide (French counts 0 as singular) — and writes
  the number in the display locale. Every "(s)" and hand-written
  `=== 1 ? …` plural is gone, and `oneCopy.test.ts` keeps them out. The
  second of three steps on #94.
  [#94](https://github.com/kja031199/fueltracker-web/issues/94) · [PR #140](https://github.com/kja031199/fueltracker-web/pull/140)
- **Prices and numbers now follow your browser's language: a German browser
  shows euros and 1.234,56. You can pick the currency in Settings → Units and
  currency, and nothing you have entered is converted.** Dates use the same
  language, so numbers and dates no longer disagree.
  *Technical:* a `DisplayStyle` (`locale`, `currency`) from
  `displayLocale(navigator.language)` and a currency browser preference,
  provided by `useDisplay()` and passed to every money, number and date
  formatter, `dashboardKPIs` and the weekday insight. Every default is
  `US_STYLE`, byte-identical to before. `formatDate` replaces
  `toLocaleDateString()`, and a guard keeps `'en-US'` in `format.ts` only.
  A missing browser language no longer crashes the unit defaults. The
  first of three steps on #94.
  [#94](https://github.com/kja031199/fueltracker-web/issues/94) · [PR #139](https://github.com/kja031199/fueltracker-web/pull/139)
- **The site's content policy is now stricter: it talks only to the Google
  services it uses and allows no inline styles.** It was checked on the live
  site first, so nothing you do should change. This completes the security
  hardening pass.
  *Technical:* the report-only candidate from #136 is now the enforced
  `Content-Security-Policy` — `connect-src` names `firestore`,
  `identitytoolkit` and `securetoken.googleapis.com` instead of
  `*.googleapis.com`, `frame-src` this project's auth domain instead of
  `*.firebaseapp.com`, and `style-src` drops `'unsafe-inline'`. A run of
  `docs/csp-check.md` on the live site recorded no violations.
  `csp.build.test.ts` pins each directive exactly.
  [#82](https://github.com/kja031199/fueltracker-web/issues/82) · [PR #138](https://github.com/kja031199/fueltracker-web/pull/138)
- **The app opens faster, and scanning several receipts in a row is
  quicker.** The sign-in screen no longer waits for the sync code to download,
  and the receipt reader stays ready between scans instead of starting over
  for each photo.
  *Technical:* startup moved to `bootstrap.ts`: a shell renders at once, auth
  loads next, and the Firestore modules (~140 KB gzipped) only on sign-in,
  alongside opening the database; if they fail to load, the log opens without
  sync and the next auth event retries. The OCR worker is kept between scans,
  terminated after 2 minutes idle or when the account closes, and dropped if
  it fails on a photo. The OCR browser check's probe, broken since a module
  moved, is fixed and now type-checked.
  [#90](https://github.com/kja031199/fueltracker-web/issues/90) · [PR #137](https://github.com/kja031199/fueltracker-web/pull/137)
- **No change you'll see: the database accepts only a Google sign-in, and a
  stricter content policy is on trial before it is switched on.** The first
  step of a security hardening pass.
  *Technical:* `allowed()` in `firestore.rules` now also requires
  `sign_in_provider == 'google.com'` (emulator tests for five other
  providers). A narrower CSP — exact Google hosts instead of
  `*.googleapis.com`/`*.firebaseapp.com`, no `'unsafe-inline'` styles — is
  served report-only beside the enforced one, and the CSP watcher marks its
  refusals. A CSV cell with whitespace before `=`, `+`, `-` or `@` is now
  guarded too; the dev server's reader route uses `Object.hasOwn`. Docs: the
  fork deploy key is the least-privilege account, and the quota, `exifr` and
  `npm audit` gaps are written down.
  [#82](https://github.com/kja031199/fueltracker-web/issues/82) · [PR #136](https://github.com/kja031199/fueltracker-web/pull/136)
- **Opening a fill-up link now shows you the fill-up and waits for you to queue
  it, and on a shared car you can see each person's email, so nobody can pass
  as someone else.** Names a link carries are marked as what the sender says,
  and the person filling one in is told the link carries their name and notes.
  *Technical:* `IncomingScreen` receives only on **Queue for review** (with
  **Ignore**); "entered by" and the Share panel use `verifiedName` — the
  member's verified email beside their chosen name — and the owner is
  "Name (owner)" by uid; "says they are …" on the request and incoming
  screens and "(unverified)" in the review list. `lastEditedBy` and signed
  request links were declined.
  [#81](https://github.com/kja031199/fueltracker-web/issues/81) · [PR #135](https://github.com/kja031199/fueltracker-web/pull/135)
- **No change you'll see: each test now starts clean on its own, and app code
  can no longer use names that exist only in tests.** The last step of tidying
  the tests.
  *Technical:* the config restores spies, stubbed globals and env before every
  test (`restoreMocks`, `unstubGlobals`, `unstubEnvs`), replacing 25
  hand-written `afterEach(cleanup)`s and the restores some files forgot — one
  left a fake canvas on `HTMLCanvasElement.prototype`. A `dom` project runs
  the component tests on jsdom, replacing 35 per-file docblocks. Two
  TypeScript projects (`tsconfig.app.json`, `tsconfig.test.json`, `tsc -b`)
  make `describe` or `process` in app code a type error. The suite takes about
  23 s locally and 33 s in CI, from about 40 s; the rest is jsdom's per-file
  setup.
  [#97](https://github.com/kja031199/fueltracker-web/issues/97) · [PR #134](https://github.com/kja031199/fueltracker-web/pull/134)
- **No change you'll see: the tests are split into three groups, each run on
  purpose.** The third step of tidying the tests.
  *Technical:* Vitest projects chosen by file name — `unit` (`npm test`),
  `build` (`*.build.test.ts`, `npm run test:build`, which builds first) and
  `rules` (`*.emulator.test.ts`, `npm run test:rules` on the emulator). A
  normal run no longer reports 84 skipped tests; `csp`, `manifest` and
  `ocrAssets` now behave alike and never read a stale build; the rules job no
  longer re-runs 44 pure tests. `build` and `rules` fail with a reason rather
  than skip without their prerequisite. `projects.test.ts` holds every file to
  one project and the workflows to the scripts.
  [#97](https://github.com/kja031199/fueltracker-web/issues/97) · [PR #133](https://github.com/kja031199/fueltracker-web/pull/133)
- **No change you'll see: the tests share one set of fixtures instead of
  copying them into every file.** The second step of tidying the tests.
  *Technical:* `src/test/fixtures.ts` (`makeStore`, `draft`/`draftWith`,
  `sharingFor`) and `src/test/emulator.ts` replace 18 `makeStore`s, 16
  `draft`s, 5 `sharingFor`s and 3 copies of the emulator setup; 42 test
  files, about 750 lines of copies gone. `fixtures.test.ts` refuses a second
  definition.
  [#97](https://github.com/kja031199/fueltracker-web/issues/97) · [PR #132](https://github.com/kja031199/fueltracker-web/pull/132)
- **No change you'll see: the test suite runs in about two-thirds of the
  time, and no longer waits on the clock.** The first step of tidying the
  tests.
  *Technical:* `FuelLogProvider` and `App` take `syncTimers` (the scheduler's
  existing seam); tests fire a save's sync with `manualTimers()` and count
  `pending()` instead of sleeping. `FuelLog.test.tsx` 22.5 s → 1.3 s; the
  other fixed sleeps wait on a counted read, a history event or a positive
  control; the receipt-bound test builds 8 MB, not 400.
  [#97](https://github.com/kja031199/fueltracker-web/issues/97) · [PR #131](https://github.com/kja031199/fueltracker-web/pull/131)
- **Easier with a screen reader or a keyboard: each Edit, Delete, Share and
  Request button now says which fill-up or car it is for, and choosing a tab
  or opening the fill-up form moves focus to where you landed.** The browser
  tab's title names the section too.
  *Technical:* row buttons get `aria-label`s that start with their visible
  word (`fillUpName`, `ConfirmButton`'s `labelSuffix`); `AppShell` focuses
  the page title after a route change and `ScreenFrame` sets
  `document.title`; every id comes from `useId`; chart tables are keyed by
  position, so two readings on one day no longer share a key.
  [#95](https://github.com/kja031199/fueltracker-web/issues/95) · [PR #130](https://github.com/kja031199/fueltracker-web/pull/130)
- **Switching tabs no longer loses what you were doing: a half-typed fill-up,
  the fill-ups filter and the dashboard's range are all still there when you
  come back.**
  *Technical:* a visited tab is kept in React's `<Activity>` instead of being
  unmounted; the tabs are one `TAB_TABLE` with a `Record<Tab, …>` of screens
  in the new `AppShell.tsx`; units and the session are contexts
  (`useUnits`, `useSession`) instead of props; the selected car stays in
  `useAppData`, documented. The last part of tidying the interface code.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #129](https://github.com/kja031199/fueltracker-web/pull/129)

## 2026-11-09

- **No change you'll see, except that a car's Share and Request panels no
  longer open at the same time — opening one closes the other.**
  *Technical:* the fill-up form, the fuel log and Settings are split (474,
  473 and 314 lines to 263, 219 and 44): `useFillUpForm` with
  `ReceiptScanField` and `DecimalField`, the scan rule as a pure `applyScan`;
  `fuelLogTypes.ts` and `useSharingView.ts`; `ui/settings/` with one component
  per section. Vehicles gets `AddVehicleForm` and a `VehicleRow` with one
  `mode` instead of four ids. `fileSize.test.ts` holds interface files to 300
  lines, `App.tsx` excepted until the route table.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #128](https://github.com/kja031199/fueltracker-web/pull/128)
- **Grey text is a shade darker, so it is easier to read on the page
  background in light mode; the small print that was faded out is now the
  same measured grey.**
  *Technical:* `textPrimary`/`textSecondary` join the palette and are
  measured on the card and the page (light secondary #6C6C70, 4.69:1 on the
  page, becomes #6B6B6F, 4.76:1); `opacity` on text is gone; 92 of 94 inline
  styles become utility classes, and `inlineStyles.test.ts` refuses a fixed
  one.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #127](https://github.com/kja031199/fueltracker-web/pull/127)
- **Every screen's title now lines up with its content, the way the main app's
  always has, and someone sharing a car who gave only spaces for a name shows
  their email instead of a blank.**
  *Technical:* one `ScreenFrame` (the title inside `<main>` on every page, ten
  frames before), `ConfirmButton` (three pairs), `useCopyToClipboard` (two),
  `FillUpSummary` with `fillUpFacts` (two), and `displayName` (four);
  `oneCopy.test.ts` refuses another copy of each.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #126](https://github.com/kja031199/fueltracker-web/pull/126)
- **No change you'll see: what a fill-up cost, and a price per litre, are now
  worked out in one place.** A link's error message and the "last synced"
  time read as before; a time that is not a number now reads "not yet"
  rather than "Invalid Date".
  *Technical:* one `totalCost` (`recordTotalCost` and `draftTotalCost` gone,
  five inline copies replaced, a test refusing another);
  `pricePerUnit`/`pricePerGallonFrom` for the five per-unit conversions;
  `describeSince`, `vehicleSubtitle`, `parseTypedNumber`, `editableText` and
  `formFromRecord` out of components and tested where they live;
  `linkMessages.ts` and `LinkScreen.tsx` out of `SubmitScreen.tsx`.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #125](https://github.com/kja031199/fueltracker-web/pull/125)
- **Saving a copy from the "no access" screen now counts as a backup**, so
  the reminder stops telling you that you have never saved one.
  *Technical:* the fuel log owns the backup reminder: `saveBackup()` records
  it whichever screen asks, and screens read it through `useBackupStatus()`.
  `exportCsv()` and `importFile()` move out of Settings into the log, and
  `parseBackupFile` reads a chosen file without the `as never[]` cast.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #124](https://github.com/kja031199/fueltracker-web/pull/124)

## 2026-11-08

- **No change you'll see: the tests that keep the app's layers apart now see
  every way one file can load another.** The first step of tidying the
  interface code.
  *Technical:* one import reader (`src/test/imports.ts`) for the layering,
  store, SDK and cycle tests: double quotes, side-effect and dynamic imports
  included. `domain/` may not import React, Dexie or Firebase; `data/` may not
  import `ui/`; the store check covers `.ts` hooks with a reason per allowed
  file; a new test keeps the Firebase SDK in `src/data/firebase/`.
  [#93](https://github.com/kja031199/fueltracker-web/issues/93) · [PR #123](https://github.com/kja031199/fueltracker-web/pull/123)
- **Each sync saves less on your device.** After this update, the first sync
  reads your account in full once; from then on a sync records only what
  changed, instead of rewriting its record of every row each time.
  *Technical:* the known versions leave the sync cursor for their own Dexie
  table (`knownVersions`, schema version 4), written per sync by
  `saveKnown({ replace, set })`; `SYNC_CURSOR_VERSION` 2. The last part of
  tidying the data layer.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #122](https://github.com/kja031199/fueltracker-web/pull/122)
- **No change you'll see: what a failed sync says is now worded by the screens,
  not the data layer.** The sixth step of tidying it.
  *Technical:* sync reports a `problem` code and the cause's `detail`;
  `ui/syncMessages.ts` holds the sentences. `receiptImage.ts` and
  `photoMetadata.ts` move to `ui/`, and a test keeps browser APIs out of
  `src/data`.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #121](https://github.com/kja031199/fueltracker-web/pull/121)
- **No change you'll see: the checks every reader of untrusted data makes, and
  the way both connections to the account read and write, are written once.**
  The fifth step of tidying the data layer.
  *Technical:* `guards.ts` replaces five modules' copies of `finite`, `text`,
  `isRaw` and `asRecord`; `writeStamped`/`readStamped` replace the two
  remotes' copied loops. A history longer than one 500-write batch is now
  tested end to end.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #120](https://github.com/kja031199/fueltracker-web/pull/120)
- **No change you'll see: what the screens can do to stored data and what
  only sync may do are now separate.** The fourth step of tidying the data
  layer.
  *Technical:* `Replica` (`replica.ts`) holds sync's operations; the store
  builds it over its own repositories and clock and has none of them itself.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #119](https://github.com/kja031199/fueltracker-web/pull/119)
- **No change you'll see: sync can no longer be wired to the wrong clock.**
  The third step of tidying the data layer.
  *Technical:* sync takes its clock from the store (always a
  `MonotonicClock`), and its cursor state is a required argument; the
  non-monotonic `systemClock` default is gone.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #118](https://github.com/kja031199/fueltracker-web/pull/118)
- **No change you'll see: the data layer's modules now depend in one
  direction.** The second step of tidying it.
  *Technical:* `Repositories` → `repository.ts`, the store clock →
  `syncClock.ts`, sharing's shapes → `sharingTypes.ts`, the share ledger →
  `shareLedger.ts`, and `db.ts` split into the schema, `dexieRepository.ts`
  and `dexieState.ts`; a test refuses any import cycle in `src/data`.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #117](https://github.com/kja031199/fueltracker-web/pull/117)
- **No change you'll see: how a fill-up is copied into storage is now written
  once.** The first step of tidying the app's data layer.
  *Technical:* `recordMapping.ts` (`fillUpFromDraft`, `pendingFromDraft`,
  `draftFromRecord`) replaces five hand-written copies in the store and the
  import, with a round-trip test.
  [#91](https://github.com/kja031199/fueltracker-web/issues/91) · [PR #116](https://github.com/kja031199/fueltracker-web/pull/116)
- **No change you'll see: the account's security rules are easier to keep
  right.** Every limit they enforce is now checked against the app's own by
  the tests, and each kind of document's fields are written down once.
  *Technical:* `…Keys()` lists and one `shape()` helper in `firestore.rules`;
  every size bound through `label()`/`sized()`/`maxReceiptBytes()`, held to
  the client's constants; one `get()` instead of `exists()` then `get()`; no
  rule for `users/{uid}` itself.
  [#92](https://github.com/kja031199/fueltracker-web/issues/92) · [PR #115](https://github.com/kja031199/fueltracker-web/pull/115)
- **Syncing uses fewer of your account's free reads when you share cars.** Each
  sync now checks which cars are shared with you once instead of twice, and the
  fill-up list stops asking who a car is shared with after it has asked once.
  If shared cars are being read in full because the database is still building
  an index, Settings now says so.
  *Technical:* `syncAll` hands back the memberships it read; "entered by"
  names cached per car (`namesFor`); invitations queried per car; a shared
  car's document and fill-ups read in parallel; `indexMissing` reported;
  screens reload only when a shared car's sync wrote rows.
  [#89](https://github.com/kja031199/fueltracker-web/issues/89) · [PR #114](https://github.com/kja031199/fueltracker-web/pull/114)
- **Release notes.** No change in the app: this file now records what each
  update changed, starting from the fill-up links.
  *Technical:* `RELEASE_NOTES.md`, and a "Release notes" check that fails a
  pull request closing an issue without adding a note for it.
  [PR #113](https://github.com/kja031199/fueltracker-web/pull/113)

## 2026-11-07

- **Saving is lighter on the app.** A save now redraws each screen once instead
  of about ten times, a sync that brings nothing new redraws nothing, and the
  dashboard never briefly shows one car's name with another car's figures.
  *Technical:* `useAppData` loads everything in one update and drops stale
  loads; sync status moved to its own context (`useSyncStatus`); number
  formatters are cached.
  [#88](https://github.com/kja031199/fueltracker-web/issues/88) · [PR #112](https://github.com/kja031199/fueltracker-web/pull/112)
- **Long names no longer break sharing, and backups from a newer version are
  handled safely.** A Google display name over 200 characters used to make
  sending or accepting an invitation fail with no explanation; it is now
  shortened to fit. Restoring a backup made by a newer version of the app skips
  the rows it cannot read, and says how many, instead of importing them
  incompletely.
  *Technical:* sharing text bounded on write and read; newer-schema rows set
  aside before validation; membership ids checked with `isStorableId`;
  validation builds tombstones with `tombstone.ts`.
  [#86](https://github.com/kja031199/fueltracker-web/issues/86) · [PR #111](https://github.com/kja031199/fueltracker-web/pull/111)
- **An edit made during a sync is never lost, and deleting a car is all or
  nothing.** A fill-up saved while a sync was running could be overwritten by
  an older copy and never uploaded; a car deleted as the tab closed could be
  left with some of its fill-ups gone. Deleting a car now also deletes the
  submissions waiting for it.
  *Technical:* merges and cascades run in one IndexedDB transaction and decide
  against rows read inside it; `Repository.putMany`.
  [#85](https://github.com/kja031199/fueltracker-web/issues/85) · [PR #110](https://github.com/kja031199/fueltracker-web/pull/110)
- **Sync messages for shared cars tell the truth.** When a car's owner's
  account refuses your changes, the app now says so, naming the car and the
  owner, instead of saying the account could not be reached. Problems on a
  shared car (an oversized photo, an unusable row) are reported like your own.
  *Technical:* `syncAll` reports `rejected` separately from `failed`, and every
  shared car's outcome counts toward the notice.
  [#84](https://github.com/kja031199/fueltracker-web/issues/84) · [PR #109](https://github.com/kja031199/fueltracker-web/pull/109)
- **Ending a share really ends it.** Removing someone from a car, or deleting
  the car, now stops their access on the server: an invitation can be used
  only once, and a deleted car cannot be read or joined.
  *Technical:* the rules require the invitation to be deleted in the same batch
  as the join and a live car for every member request; deleting a car ends its
  sharing.
  [#80](https://github.com/kja031199/fueltracker-web/issues/80) · [PR #108](https://github.com/kja031199/fueltracker-web/pull/108)
- **A device with a wrong clock can no longer lock a fill-up.** Rows dated far
  in the future, or moving backwards in time, are refused by your account, so
  edits made on other devices keep winning.
  *Technical:* the rules bound `updatedAt` to at most 31 days ahead, never
  backwards, and require every number to be finite.
  [#79](https://github.com/kja031199/fueltracker-web/issues/79) · [PR #107](https://github.com/kja031199/fueltracker-web/pull/107)
- **Syncing reads your device once instead of many times.** Noticeably less
  work per sync, most of all for someone with several shared cars.
  *Technical:* one `LocalView` per sync, reads by id afterwards; the merge
  looks up only the rows it was given.
  [#87](https://github.com/kja031199/fueltracker-web/issues/87) · [PR #106](https://github.com/kja031199/fueltracker-web/pull/106)
- **Editing a fill-up never moves it to another car or brings back a deleted
  one.** If the fill-up or its car was deleted while you were editing, the save
  is refused and the form says so, keeping what you typed.
  *Technical:* `updateFillUp` takes no car and throws `StaleEdit`.
  [#83](https://github.com/kja031199/fueltracker-web/issues/83) · [PR #105](https://github.com/kja031199/fueltracker-web/pull/105)
- **A share that names a car you already have is refused.** Accepting it could
  have handed your car to someone else; the app now explains and leaves it alone.
  *Technical:* the rules refuse the join, Accept checks first, and `syncAll`
  reports the share as `clashed`.
  [#78](https://github.com/kja031199/fueltracker-web/issues/78) · [PR #104](https://github.com/kja031199/fueltracker-web/pull/104)
- **A shared car is never copied into your own account.** If the device cannot
  read its list of shared cars, sync now pauses and says so rather than
  treating every car as yours.
  *Technical:* the share ledger fails closed, and a share is recorded before
  its rows are pulled.
  [#77](https://github.com/kja031199/fueltracker-web/issues/77) · [PR #103](https://github.com/kja031199/fueltracker-web/pull/103)
- **No change you'll see: the deploy is safer.** The key that publishes the
  app is no longer present while its build tools run.
  *Technical:* the deploy is split into a build job and a key-holding deploy
  job in the `production` environment, which runs no npm lifecycle scripts.
  [#76](https://github.com/kja031199/fueltracker-web/issues/76) · [PR #102](https://github.com/kja031199/fueltracker-web/pull/102)

## 2026-11-05

- **The app describes itself correctly when installed.** Its description now
  says your log is kept on your device and synced to your own Google account,
  instead of saying there is no account.
  *Technical:* the manifest and page descriptions, pinned by
  `toolchain.test.ts`; the mutation table in `docs/development.md` repaired.
  [PR #75](https://github.com/kja031199/fueltracker-web/pull/75)

## 2026-11-04

- **Ask someone to log a fill-up for you, by link.** Send a link for one of
  your cars; whoever opens it fills in a fill-up, which waits for you to
  approve or reject it.
  *Technical:* links carry the submission in the URL fragment, decoded as
  untrusted input; received submissions are idempotent by id.
  [#3](https://github.com/kja031199/fueltracker-web/issues/3) · [PR #74](https://github.com/kja031199/fueltracker-web/pull/74)
