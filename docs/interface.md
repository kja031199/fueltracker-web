# Interface, charts and offline

How the app is put together for the reader: tabs with addresses, one place
every change goes through — and three things the browser made us build
differently: colour that is measured rather than asserted, charts drawn by
hand, and an app that installs and keeps working with no network.

## Tabs live in the address

Each tab has an address — `#/dashboard`, `#/fillups`, `#/service`,
`#/vehicles`, `#/settings` (#56). Reloading keeps you where you were, the phone's Back
button steps back through the tabs you visited instead of leaving the app, and
a link can open Settings directly. A hash, not a path, so it never reaches the
server and needs no hosting rewrite.

An address that names no tab — empty, mistyped, `#/SETTINGS`,
`#/settings/extra` — shows the dashboard and is corrected in place, without a
history entry, so Back from the app still leaves it rather than landing on the
typo. Matching is exact on purpose: a looser rule is a second spelling of every
URL that then has to be kept working.

A fill-up link (#3) — `#/submit/<payload>` or `#/incoming/<payload>` — is a
route of its own and is never corrected, or the link would be thrown away
before anything read it. Leaving one replaces it in history, so Back does not
open it a second time.

Opening an incoming fill-up link **shows** the fill-up — car, date, figures,
station, notes — and queues nothing until the owner presses **Queue for
review**; **Ignore** leaves it (#81). Names a link carries are whatever its
author typed, so they are shown as claims: "Someone who says they are Sam sent
you this fill-up", "Someone who says they are Kyle asked you…", and "from Sam
(unverified)" in the review list. The person filling one in is told, by the
name field and again beside the finished link, that the link carries their
name, the fill-up and any notes as plain text to whoever they send it to.

A tab keeps what you were doing while another is shown (#93): a half-typed
fill-up, the fill-ups filter, the dashboard's range. Each tab is mounted the
first time it is shown and then kept, hidden, inside React's `<Activity>` —
which keeps its state, pauses its effects, and takes it out of reach of the
keyboard and screen readers. It used to be unmounted on every switch, which
threw away exactly the half-typed fill-up the app refuses to auto-update
over.

## Numbers, dates and money in the reader's locale (#94)

The units follow the browser's language, and so do numbers and dates: a German
browser sees `1.234,56 €`, `378,541 L` and `1.5.2026`, one locale throughout.
The currency defaults from the same language and can be changed under Settings
→ **Units and currency**. It only changes how amounts are shown: a price is
whatever was typed at the pump, and nothing is converted or stored differently.
Like the units, it is a setting of this browser, so it does not sync and is not
in backups. The words are still English; the sentences move out of the domain
code in later parts of #94, which is what would let them be translated.

## Where a change goes

Every screen reads the fuel log and writes to it through one context,
`useFuelLog()` (`src/ui/fuelLog.tsx`, #56). Each write refreshes what is shown
and schedules a sync a moment later (#52), in one place — so a screen added
next year gets both without anyone remembering to ask. Screens cannot reach
the store directly; a test enforces it.

**A save re-renders a screen once** (#88). What a screen shows (the cars, the
selected car and its fill-ups, the count, the queue) is read in one go and
applied as one update, so the selected car and the fill-ups shown are always
the same car's. Sync status is a separate context, `useSyncStatus()`, read only
by Settings, the incoming-link screen and the no-access gate, so a sync that
brings nothing re-renders no screen. `FuelLogRenders.test.tsx` and
`SyncRenders.test.tsx` count.

**An edit never moves a fill-up** (#83). Editing saves onto the car the
fill-up is already on — the store takes no car for an edit — because the form
can stay open while a sync changes which car is selected. If the fill-up, or
its car, was deleted while it was being edited, the save is refused, the form
says so and keeps what was typed, and the list underneath is refreshed;
nothing is written back.

## Sharing a car, and the missed fill-up hint (#66)

Vehicles → **Share** on your own car invites someone by their Google address,
lists who has it, and lets you remove them or withdraw an invitation nobody
answered. It says what sharing exposes *before* anyone is invited: the car's
whole history, photos and notes included, and nothing else of yours. A car
shared *with* you says whose it is and offers **Leave** instead of Share and
Delete. An invitation waits in a banner until it is accepted or declined —
joining is never something the app does on its own. On a shared car each
fill-up says who entered it; on a car nobody shares, it does not.

Two people logging one car is how a fill-up goes missing, and a missing one
stretches the next economy figure across two tanks. So the fill-up form hints
— never blocks — when the distance since the last fill-up is more than twice
the car's usual (`domain/odometerGap.ts`: the median, once there are three
gaps to judge by), pointing at "Missed logging a fill before this one".

**Read the odometer from a photo** (#143) offers the reading it finds — "The
photo reads 42460 mi", with **Use this reading** and **Discard** — and fills
the field only on the yes. A photo with several numbers on it (the clock, the
trip meter, the temperature) is judged against the car's history, and a
reading below the last one or far beyond it is flagged on the offer. Taken,
it is checked like a typed one. Not offered on a fill-up sent by link.

## Fill-ups sent by link (#3)

Somebody else filled up your car. Instead of reading the numbers to you, they
send them:

1. **You ask.** Vehicles → **Request a fill-up** on one of your own cars shows
   a link with **Copy** and, where the browser has a share sheet, **Share…**.
   It names the car and you, nothing else. A car shared *with* you has no
   such button; it is its owner's to ask about.
2. **They answer.** Opening it signed in shows a form for that car — no
   vehicle picker, their own units, their name filled in from their account —
   and **Create link** gives them a link to send back. Nothing is saved to
   *their* log; the fill-up exists only in that link. This comes before the
   first-run screen, because whoever filled up may have no cars of their own.
3. **You review.** Opening their link queues it and takes you to Fill-ups,
   where **Waiting for review** lists every car's submissions with
   **Approve** and **Reject**. Nothing is in your log until you approve it,
   and approval checks the numbers again. A submission whose car you have
   since deleted can only be rejected.

The link is the transport — there is no server in between, and the part
after `#` never reaches one. It carries text only: no receipt photo (it would
not fit), no location (nobody needs to send that by link), and not "missed
the previous fill-up", which is a fact about *your* log that the sender cannot
see — tick it yourself after approving if it applies.

Each problem is said plainly, with what to do next: a damaged or cut-off link,
one far too long to be real, one from a newer version of the app, a fill-up
whose numbers or date are impossible, a car that is not in your log (after a
sync, in case it simply had not arrived yet), a car that is shared with you
rather than yours, and a link you have already received — opening it twice,
or after approving it, never adds it twice.

## The Service tab (#6)

The selected car's maintenance and repairs, newest first: an oil change, tires,
brakes, a battery, an inspection, a registration renewal, a repair or anything
else, with its date, cost, shop, notes and an optional receipt photo. It works
like the Fill-ups tab. Add, edit and delete go through the same kind of gate
(`makeServiceDraft`), so the save button is enabled only when the entry would
be accepted. Its date, like a fill-up's, is from 1990 up to a day ahead; outside
that the field says so and the save stays off (#193). So does the cost field
when what is typed is not a number of zero or more (#194). The odometer is optional,
because a renewal has none. It is typed
in your distance unit and stored in miles. A repair or "other" needs a short
description. The receipt photo goes through the same bounded intake as a
fill-up's and is kept, not read. On a shared car, each service says who
entered it.

Once a car has a service, the dashboard adds three cards after the fuel ones,
for the same range: **Service Spent** (with how many services), **Cost of
Running** (fuel plus service) and **Running Cost per Mile** (or kilometer). A
service counts when it is dated inside the range; the cost per distance spreads
it over the same distance, and the same fuel, as the fuel-only **Cost per
Mile**, so the gap between the two is service's share. The fuel cards are
unchanged.

Above the list, **Reminders** says what is **Overdue**, **Due soon** or not
due yet. The car's owner sets how often each kind is due: a distance (typed in
your unit, stored in miles), a number of months, or both, whichever comes
first. **Fill in suggested intervals** offers common ones (an oil change every
5,000 miles or 6 months, for example) in the empty kinds, to read and change;
nothing is saved until you save. Due is counted from the last service of that
kind, against the car's latest known odometer: the highest reading among its
fill-ups and services, so logging a service moves it on. **Due soon** is
within 10% of the distance, or of the months (at least two weeks). A member of
a shared car sees its reminders but cannot change them; the intervals are part
of the car, which only its owner writes. Reminders appear **only in the app**:
a web page cannot alert you while it is closed without a server
([#4](https://github.com/kja031199/fueltracker-web/issues/4)), and the tab says
so.

### Due and overdue, on the dashboard (#181)

At the top of the dashboard, a **Due and overdue** card lists the selected
car's **Overdue** and **Due soon** services, most urgent first, each with the
distance left or over and/or the due date in your units, and each a link to the
Service tab. They can't be dismissed: servicing the car clears them.

When the car's last fill-up is older than **the larger of 21 days and 1.5 ×
its usual gap** (the median gap between its fill-ups), the card adds "No
fill-up logged since …". **Not now** hides that line for that car until the
next fill-up is logged; it is remembered per account. A fill-up dated ahead of
the clock counts as just logged. With nothing due and nothing to nudge, the card
isn't shown at all. Like the Service tab, it says reminders appear only when
you open the app.

## Moving around without seeing the screen (#95)

Each repeated button says what it is for — "Edit the fill-up of 05/01/2026 at
10,000 mi", "Request a fill-up for Civic" — so a screen reader tabbing through
a list hears a list of choices, not "Edit, Delete, Edit, Delete". After a tab
is chosen or a link is left, focus moves to the page title, which names where
it landed, and the browser tab's title follows; opening and closing the
fill-up or service form moves focus to its heading and back to the list. Every id comes
from `useId`, so a component shown twice never repeats one.

## Contrast is enforced, not asserted

The accent colours are not `orange` and `teal`. Stock palettes are tuned to look
right, not to pass a threshold, and measured against a white card the usual ones
land between **2.20:1 and 4.13:1** — every one of them below the 4.5:1 that WCAG
2.2 AA requires for text, and three below even the 3:1 that applies to chart
marks. So the lines and bars were unreadable, not just the labels.

`src/domain/accessiblePalette.ts` replaces them with values that clear the bar on
all three surfaces a colour can land on: the card, the page behind it, and its
own 15% tint wash. Colours are stored as **numeric components rather than CSS
strings**, for one reason — a string cannot be measured. `contrast.ts` recomputes
every ratio from those components on each CI run, against both the 4.5 standard
and the palette's own 4.7 margin, so a palette edit that breaks the promise fails
the build.

The wash is the trap worth knowing about. It is mixed from *the colour being
chosen*, so darkening the ink darkens its own background and the pair moves
together — it is the binding constraint every time, and the measured worst case
in the whole palette is **4.80:1**. Score a candidate against a wash mixed from
the stock colour instead and it reads 0.4 higher than what the app renders. That
mistake shipped once upstream and only CI caught it; two tests now pin the
recursion so a re-derivation cannot quietly optimise the looser problem.

The text colours are measured too, since #93. They were hex written into the
stylesheet by hand, and stock light-mode secondary grey (#6C6C70) turned out to
be **4.69:1** on the page background — inside WCAG's 4.5, but under the
palette's own 4.7. It is now #6B6B6F, the nearest grey that clears it (4.76:1
on the page, 5.31:1 on a card). `textPrimary` and `textSecondary` sit in the
palette beside the surfaces, `applyPalette` paints them, and the stylesheet
keeps a first-paint copy that a test holds to the palette. Text is never faded
with `opacity`: a faded colour is one nothing measures, so quieter text uses the
measured secondary colour (`.muted`, `.note`).

Fixed styling lives in `styles.css` as utility classes (`.stack-sm`, `.muted`,
`.list-plain` and the rest); an inline `style` is only for a value worked out at
render time, such as a metric's hue. `src/test/inlineStyles.test.ts` refuses a
fixed one.

## Charts, and why they are hand-drawn

Six charts, in plain SVG, for **2.5 KB gzipped**. A charting library would have
been roughly forty times that — about double the whole bundle — for six simple
series, on an app meant to work offline on a phone.

The other reason is the accessibility tree. The iOS app pairs each chart with an
**audio graph**: VoiceOver plays the shape of a series as sound. The web has no
equivalent, so that has to be made up elsewhere, and owning the markup is what
makes it possible:

- the drawing is one `role="img"` labelled with a **spoken summary** — how many
  points, the range, the average, the latest value, and the direction — so the
  gist arrives in one sentence instead of after walking every mark;
- the SVG itself is `aria-hidden`, because dozens of unlabelled `path` and
  `circle` nodes are an obstacle, not information;
- beside it sits a real `<table>` of every point, behind a "Show the numbers"
  disclosure. A table announces its own row and column headers and can be read
  in any order, which a bag of labelled SVG marks cannot.

Three drawing decisions are about honesty rather than looks. **Lines are
straight**, not splined — a smooth curve invents values between marks that were
never measured. **Bars start at zero**, because a bar's length is read as a
quantity and a truncated one lies about proportion. **The weekday price plot
uses dots on a zoomed axis**, because gas is never $0: a zero-based bar chart
would bury the cent-level differences that are the entire point, while a
truncated bar would exaggerate them. A dot makes no claim about proportion, so
the axis is free to start where the data does.

And the economy chart is **converted, not relabelled**. L/100km is the
reciprocal of MPG, so the same car's curve genuinely inverts: 35 → 45 MPG
"trending up" is 6.7 → 5.2 L/100km "trending down". Swapping the axis label over
the same points would draw the opposite of the truth.

## Installing it, and using it offline

It is a progressive web app: install it from your browser's menu and it gets a
home-screen icon and its own window, with no app store in between. Once
installed it works with **no network at all** — the shell is precached and the
data was never on a server to begin with. Verified rather than assumed: with the
network cut, the app loads, shows your history, and logs a new fill-up.

Updates **ask before they apply**. The conventional setting activates a new
version and reloads the moment one arrives, which would discard a fill-up
someone was halfway through typing — and since this app holds the only copy of
their data, that is a bad trade for saving them a click.
