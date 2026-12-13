# FuelTracker Web

[![CI](https://github.com/kja031199/fueltracker-web/actions/workflows/ci.yml/badge.svg)](https://github.com/kja031199/fueltracker-web/actions/workflows/ci.yml)

Track gas fill-ups and fuel economy in your browser. **Sign in with Google; your fuel log is stored on your device and synced to your own account.** No analytics, no third party, and nobody but you can read it — unless you [share a car](docs/accounts.md#sharing-a-car-66) with someone.

> **Status: complete, now with an account.** Add vehicles, log and edit
> fill-ups, **log the car's services and repairs, with reminders on the dashboard when one is due or a fill-up is late**, search and filter fill-ups, see your economy, spending and price trends
> as KPIs and charts, **export a backup you can restore**, **bring your history over
> from Fuelly or another app's CSV**, **install it and use
> it with no network at all**, **photograph a receipt** or the dashboard's odometer to fill the form in, and
> **sign in with Google so your log survives a cleared browser and follows you
> to your phone**, and **share a car with someone so you both log it**, or **ask whoever filled
> it up to send you the fill-up by link**, which waits for your approval — and
> **delete all of it**, in the cloud and on every device, whenever you choose. There is a test file beside nearly every module, plus a suite
> that runs the security rules against the Firestore emulator. What is *not*
> here was left out on purpose, not left unfinished — see
> [what was left out on purpose](docs/port.md#left-out-on-purpose).

## What this is

A web rewrite of [FuelTracker](https://github.com/kja031199/FuelTrackingApp), a native iOS + watchOS app by the same author. The iOS app is complete and works — but shipping it requires a paid Apple Developer account, which gates the App Store, iCloud sync, and two features outright. A web app is a URL.

**The rewrite is finished, and the iOS repository is now frozen.** It is not
abandoned: it still builds, its tests still run, and it remains the specification
this port was written against. It is simply no longer where work happens. Feature
ideas that were open there have been moved here as issues; the ones that were
blocked on a paid Apple account are no longer blocked.

The rewrite is not a port of the UI. SwiftUI does not run on the web and SwiftData does not exist there, so the interface is built fresh. What carries over is the part worth carrying: the domain logic (`src/domain/`), and the test suite that specifies it.

## Running it

```bash
npm install
npm run dev
```

Every other command — the test projects, the checks, formatting, mutation
testing — is in [docs/development.md](docs/development.md), the one place they
are listed.

It runs with no configuration: without a Firebase config the sign-in screen
says what is missing rather than offering a dead button. To point a checkout at
your own project, see [docs/deploying.md](docs/deploying.md). A development
build refuses the production project, so local work needs a
[development project of its own](docs/deploying.md#local-development-uses-its-own-project).

## Documentation

The detail lives in [`docs/`](docs/), one file per subject; the index is
[docs/README.md](docs/README.md). What each update changed is in
[RELEASE_NOTES.md](RELEASE_NOTES.md), and [`CLAUDE.md`](CLAUDE.md) is the
operating manual for an AI assistant working here.

## Licence

Apache-2.0 — see [LICENSE](LICENSE). Two things the bare licence doesn't say are in [NOTICE](NOTICE): the name and branding are not part of the grant, and **most of this repository was written by Claude**, an AI assistant, under the copyright holder's direction.
