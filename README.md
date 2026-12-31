# RETINA mobile

Native iOS and Android app for the RETINA network, built with Expo (SDK 58, React Native 0.88, expo-router, TypeScript).

## Requirements

- Node 22
- Android: the Android SDK, a JDK that Gradle supports, and an emulator image
- iOS: macOS with Xcode and an iOS Simulator runtime
- A retina-server checkout for the local backend and for `npm run api:pull`

For Android, set `ANDROID_HOME` to the SDK and `JAVA_HOME` to a JDK that Gradle accepts. A system Java that is newer than Gradle supports fails the build; the JDK bundled with Android Studio works. Create an AVD once and start it before `npm run android`.

## Setup

```sh
npm ci
```

## Scripts

| Script                 | What it does                                                  |
| ---------------------- | ------------------------------------------------------------- |
| `npm start`            | Metro on port 18421 for the development build                 |
| `npm run android`      | Build and run the development build on an Android emulator    |
| `npm run ios`          | Build and run the development build on the iOS Simulator      |
| `npm run lint`         | ESLint, no warnings allowed                                   |
| `npm run format`       | Prettier, rewrites files                                      |
| `npm run format:check` | Prettier, check only                                          |
| `npm run typecheck`    | `tsc --noEmit`                                                |
| `npm test`             | Jest (jest-expo)                                              |
| `npm run doctor`       | `expo-doctor`                                                 |
| `npm run native:clean` | Regenerate `ios/` and `android/` with `expo prebuild --clean` |
| `npm run api:pull`     | Dump the OpenAPI snapshot from a retina-server checkout       |
| `npm run api:types`    | Regenerate the API types from the snapshot                    |
| `npm run api:check`    | Fail if the committed types differ from the snapshot          |
| `npm run icons`        | Regenerate the app icons and splash images from the icon SVG  |

## Environments

`APP_ENV` selects the environment in `app.config.ts`: `development` (default), `preview` or `production`. Any other value stops the config with an error. EAS profiles set it per build.

| `APP_ENV`     | API base URL                                                           |
| ------------- | ---------------------------------------------------------------------- |
| `development` | iOS `http://localhost:18422`, Android emulator `http://10.0.2.2:18422` |
| `preview`     | `https://test-app.retina.fm`                                           |
| `production`  | `https://app.retina.fm`                                                |

The preview and production hosts are config values only. Nothing in the repo or in development talks to them.

In `development`, `RETINA_API_URL` replaces the URL on both platforms, for example to reach a backend on another machine or port. It is ignored in the other environments.

Two more variables are read at build time, for push (see Push notifications): `EXPO_PUBLIC_EAS_PROJECT_ID` and `GOOGLE_SERVICES_JSON`. Both are optional, and no value is kept in the repo.

The map needs `EXPO_PUBLIC_CARTO_API_KEY` at build time, a CARTO key that can only load basemap tiles. Without it the CARTO maps still load, but every tile has "API KEY REQUIRED" across it. The key ships inside the app, as it does in the web map, so never use one with wider access. The OpenStreetMap map needs no key.

## Run on simulators against a local retina-server

Run these in a retina-server checkout, in `backend/`:

```sh
RETINA_ENV=dev .venv/bin/python -m alembic upgrade head
RETINA_ENV=dev AUTH_ALLOW_ANONYMOUS_ADMIN=1 SYNTHETIC_FLEET_ENABLED=1 RADAR_TCP_PORT=18423 \
  .venv/bin/uvicorn main:app --port 18422
```

The Map tab lists the network's nodes from the public `GET /api/radar/leaderboard`. With an empty database the list is empty. For data, start the synthetic fleet with the `retina_simulation` package from the same checkout, in a separate working directory because it writes files. The package is installed only in that checkout's `backend/.venv`, so call that interpreter:

```sh
RS=/path/to/retina-server
"$RS/backend/.venv/bin/python" -m retina_simulation.generator --nodes 30 --metro gvl --seed 42 --layout scatter --n-cluster 20 --output fleet.json
"$RS/backend/.venv/bin/python" -m retina_simulation.orchestrator --config fleet.json --metro gvl --port 18423 --mode adsb --interval 0.5 --validation-url http://localhost:18422
```

Then, in this repo:

```sh
npm run android   # boots the app on the running emulator
npm run ios       # boots the app on the iOS Simulator
```

Both commands build the native project on first run and start Metro on port 18421. `npm start` runs Metro alone for a build that is already installed.

## API types

`openapi/retina-server.json` is a snapshot of the backend's OpenAPI document, `openapi/source.json` records the retina-server commit it came from, and `src/api/schema.gen.ts` is generated from the snapshot. All three are committed.

```sh
npm run api:pull -- /path/to/retina-server   # new snapshot, then regenerate types
npm run api:types                            # regenerate types from the snapshot
npm run api:check                            # used by CI
```

`api:pull` runs the dump with the backend venv of the given checkout, so that venv has to exist.

## Layout

- `src/app` routes (expo-router)
- `src/api` API client, errors, TanStack Query setup, generated types
- `src/config` environment and base URL
- `src/theme` colors, type scale, spacing
- `src/components` shared components
- `src/features` screens' logic, one folder per feature
- `scripts` and `openapi` API snapshot tooling, plus the icon generator
- `assets/icon` the source of the app icon and splash images

## Native folders

`ios/` and `android/` are generated by `expo prebuild` (continuous native generation) and are not committed. `npm run android` and `npm run ios` create them when missing. `npm run native:clean` rebuilds them from scratch.

## Builds

`eas.json` has `development`, `preview` and `production` profiles, each setting `APP_ENV`. No cloud builds are set up yet.

`version` in `app.config.ts` is the store version, set by hand. Build numbers live on EAS (`appVersionSource: "remote"`), and the `production` profile's `autoIncrement` bumps them on each build.

The bundle id and Android package are `retina.fm`. It is set once, as `APP_ID` in `app.config.ts`. The URL scheme is `retina`.

`store/` has the answers for the App Store Connect and Play Console forms, and the listing texts.

## App icon

`assets/icon/retina-icon.svg` is the source of every icon and splash image. After changing it, run `npm run icons` and commit what it writes:

- `assets/retina.icon`: the iOS icon, an Icon Composer folder (light and dark; iOS derives the tinted one)
- `assets/images/icon.png`: a flat 1024 px icon, used for the old Android launcher icons
- `assets/images/android-icon-*.png`: the Android adaptive icon layers, with the monochrome one for themed icons
- `assets/images/splash-icon.png` and `splash-icon-dark.png`: the splash image in light and dark mode
- `assets/images/notification-icon.png`: a 96 px white icon for Android notifications, set as the `icon` of the `expo-notifications` plugin in `app.config.ts`

The script needs `rsvg-convert` and `magick` (`brew install librsvg imagemagick`). The same SVG gives the same files, so a rerun changes nothing.

To swap in another logo, keep the SVG's layout:

- a `0 0 1024 1024` viewBox
- `<g id="background">`, full bleed in one colour, with `data-light` and `data-dark` (its colour in the dark iOS icon)
- one or more `<g id="glyph-...">`, bottom first, each drawn in one colour, its `data-light`. `data-dark` is the colour in the dark iOS icon, `data-splash-light` and `data-splash-dark` on the splash screen. A group's `opacity` is kept.

Keep the glyphs within 313 px of the centre, the Android adaptive icon's safe zone. `data-icon-scale` on `<svg>` scales them up in the iOS icon and `icon.png`. The splash background colours and image width are in `app.config.ts`.

## Sign-in

Sign-in is by email. The server mails a link, the link opens the app (`retina://auth/link/<token>` or `https://<app host>/auth/link/<token>`), and the app asks "Sign in as ...?". After the user confirms, the session token is kept in `expo-secure-store` and sent as a bearer token to the API host only. A 401 from the API means the session ended, and the app returns to sign-in.

The mail also has a code, for people who read it on another device. After asking for the mail, the app shows an "Enter the code" field, and a right code signs in the same way as the link. Both expire after 15 minutes, and using either one spends both. A code only works for the request its mail answered, so it has to be typed in the app that asked. The app keeps that request in `expo-secure-store` until someone signs in, for 15 minutes at most, so the code field is still there if the phone closed the app in the meantime. If the server sends no codes, the app shows the link instructions only.

Signing out takes effect on the phone at once, with or without a connection. The app keeps the old session's token in `expo-secure-store`, apart from the current session and only to end it, until the server says that the session is over or, after the 30 days a session can last, gives any answer at all. It sends the sign-out right away, and again when the app starts, when it comes to the front and when the connection returns. A session replaced by a new sign-in is ended the same way.

`https` App Links (Android) and Universal Links (iOS) are declared for `preview` and `production` only, from the API host of each. They stay unverified until the server serves `assetlinks.json` and `apple-app-site-association` (`MOBILE_ANDROID_CERT_SHA256`, `MOBILE_APPLE_TEAM_ID`). Until then the `retina://` scheme is the one that works.

The link mailed when the sign-in address is changed opens `src/app/auth/email/[token].tsx`, as `retina://auth/email/<token>` and, on Android `preview` and `production` builds, as an App Link on `/auth/email`. It asks "Use ... to sign in to RETINA?" and changes the address only after a tap. On iOS the `https` form stays in the browser until the server's `apple-app-site-association` lists `/auth/email/*`.

### Testing the sign-in link on Android

A development build cannot cold-start from a link, so open the app first. Then send the link to the emulator or device:

```sh
adb shell am start -W -a android.intent.action.VIEW -d "retina://auth/link/<token>" retina.fm
```

In `development`, the token is in the server's mail log, in the link for the email address that asked to sign in (for example `user@example.com`). The code is in the same mail.

### Node claim links

A node's claim link opens the app too (`retina://auth/claim/<token>` or `https://<app host>/auth/claim/<token>`). The app names the node and asks, as the web's claim page does. Confirming adds the node to the account the link was mailed to and never switches the app's account: when that is another account, the app offers a sign-in link for it. The claim requests send and keep no cookies. On iOS the `https` form also needs `/auth/claim/*` in the server's `apple-app-site-association`; retina-server #752 now lists `/auth/link/*`, `/auth/claim/*` and `/auth/email/*`.

```sh
adb shell am start -W -a android.intent.action.VIEW -d "retina://auth/claim/<token>" retina.fm
```

## Push notifications

The app asks for notification permission from My nodes or the notification settings, never at launch.

A build gets push only when `EXPO_PUBLIC_EAS_PROJECT_ID` (the EAS project id) is set at build time. Without it the app says push is not set up in this build. The id is never kept in the repo.

Android also needs a Firebase project's `google-services.json`, passed as `GOOGLE_SERVICES_JSON` (an EAS file env var), and the project's FCM V1 service account key uploaded to the Expo project's credentials. `google-services.json` and `GoogleService-Info.plist` are git-ignored.

iOS needs an APNs key in the Expo project's credentials. That takes a paid Apple Developer account.

Notifications on Android use two channels, "Node status" (id `node-status`) and "Anomaly alerts" (id `anomaly-alerts`).

Signing out also clears the app's notifications from the phone. If the server has not answered the sign-out at once, an iPhone is unregistered from remote notifications until the next sign-in. On Android they stop when the server has the sign-out.

Location is read in the foreground unless background alerts are turned on.
The app asks for it when live alerts are turned on, when "Use my current location" is tapped and when the sky view or the passes list opens. The map never asks for it.
Before the phone's question for live alerts, a dialog says what the location is used for, also while the app is closed. It shows only when the phone is about to ask.

### Background location

Background location is opt-in, through a switch on the alerts screen, and only serves anomaly alerts.
On Android the switch first opens a dialog that says what the location is used for and what to choose in the settings. On iPhone it asks at once.
The `expo-location` plugin in `app.config.ts` sets `isIosBackgroundLocationEnabled` (adds the `location` background mode) and `isAndroidBackgroundLocationEnabled` (adds `ACCESS_BACKGROUND_LOCATION`).
`isAndroidForegroundServiceEnabled` stays `false`, so Android runs no location foreground service and shows no permanent notification.
Changing these flags needs a native rebuild (`npm run native:clean`, then build again).

## Sky view

The sky view asks for the camera only when it opens, to show the sky behind the labels.
No photo or video is taken, stored or sent.
Location and the motion sensors are read in the foreground only, while the view is open. Location places aircraft, the alerted object, satellites, the Moon, the planets and the stars, and is never stored. It is sent in request bodies only, and only for aircraft and weather balloons (while the server has them switched on). The request for the alerted object carries only the alert's id. Satellites, rocket launches, the Moon, the planets and the stars need no place in the request.

The passes list reads the location the same way, only while it is open, and works out the passes on the phone. The satellite data is fetched with a request that carries no place. The live map uses the location only if it is already allowed (it never asks), to mark which satellites are visible now, to ask the server for the weather balloons near it (the place goes in the request body only, never a URL) and to find the launch pads within 1000 km. It reads it only while it has satellites to draw or the server has balloons or launches switched on. It is never stored.

## Sky objects data

Satellite positions are computed on the phone with satellite.js from CelesTrak's GP element sets (`https://celestrak.org`), which the RETINA server fetches and caches within CelesTrak's usage policy.

The Moon and the planets are computed on the phone with astronomy-engine (MIT licence).

The bright stars come from a list bundled with the app, `src/features/sky/celestial/brightStars.ts`: the 138 IAU-named stars that Wikidata gives a V magnitude of 3.0 or brighter, each with its name, Hipparcos number, J2000 position and V magnitude.
Five IAU-named stars at V 3.0 or brighter in the IAU catalogue are left out: Toliman sits next to the brighter Rigil Kentaurus, Wikidata has no V magnitude for Alsephina, and it gives Acamar, Tianguan and Aldhanab as fainter than 3.0.
The names come from the IAU Working Group on Star Names (WGSN), which says its star names are free to use, not subject to copyright and in the public domain (`https://exopla.net/star-names/modern-iau-star-names/`).
The positions and magnitudes come from Wikidata, whose structured data is released under CC0 1.0 (`https://www.wikidata.org/wiki/Wikidata:Licensing`).
Both were retrieved on 2026-12-11. The IAU catalogue's own positions and magnitudes only check the Wikidata values and are not shipped.

`scripts/bright-stars.mjs` regenerates the list and prints a cross-check against the IAU catalogue:

```sh
curl -o IAU-CSN.txt https://www.pas.rochester.edu/~emamajek/WGSN/IAU-CSN.txt
node scripts/bright-stars.mjs query IAU-CSN.txt > stars.rq
curl -o wikidata.json -A 'bright-star-table-builder/1.0' -H 'Accept: application/sparql-results+json' --data-urlencode query@stars.rq https://query.wikidata.org/sparql
node scripts/bright-stars.mjs build IAU-CSN.txt wikidata.json
```

## Weather balloons and rocket launches

Weather balloons are live radiosondes from SondeHub (`https://sondehub.org`).
The RETINA server keeps them from SondeHub's live feed and answers `POST /api/auth/me/sky/balloons`, with the place in the request body and never in a URL.
The data is licensed CC BY-SA 2.0. The app shows the line "Radiosonde data from SondeHub, CC BY-SA 2.0" with every balloon, in the balloon's details in the sky view and on the map's balloon sheet.

Rocket launches are upcoming launches from Launch Library 2 by The Space Devs (`https://thespacedevs.com/llapi`).
The RETINA server answers `GET /api/auth/me/sky/launches`, with no place sent, and fetches from Launch Library 2 at most once every 15 minutes. A copy older than an hour is served marked `stale` while the server fetches a new one in the background, as soon as Launch Library 2's limits allow; a copy older than a day is not served.

The app asks while the sky view or the live map is open and the user is signed in.
First it reads `GET /api/auth/me/sky/sources`, which says which sources the server has switched on and carries no place. It reads it again every 15 min while the sky view, the map or the passes list is open, and 60 s after a failed request. A server without that route counts as having every source off.
A source that is switched off is never asked for, and the phone's place is never read or sent for it. Neither the sky view nor the map shows a note for it.
Until the server has said, neither is asked for. If that request fails, the sky view says "Could not load weather balloons." and "Could not load rocket launches.", and so does the map once it knows the phone's place.
Satellites are asked for either way. While they are switched off the server sends none, and the sky view shows no satellites note, nor before the server has said whether they are on. The passes list then says "Satellites are turned off on this server." and does not read the location.
Balloons are asked for every 60 s, and only once the phone's place is known. Launches are asked for every 15 min, or 60 s after a failed request or an answer marked `stale` or not available, so the copy the server fetches meanwhile shows within about a minute.
A rate limit is waited out, for at least 30 s. An ended session stops the asking.

In the sky view, a balloon is marked when it is above the horizon, seen from the phone's place at its reported position and height.
Its label says "Weather balloon", its height in km and rising (climbing faster than 1 m/s), falling (sinking faster than 1 m/s) or level.
A launch is marked only when all of these hold:

- Launch Library 2 knows its time to the minute or second;
- its status is not TBD or Hold;
- its pad is within 1000 km;
- the time is from 30 min before to 15 min after the launch time;
- a point 100 km above the pad is above the horizon. The mark is drawn at that point.

Its label counts down "Launch in N min", says "Launched just now" in the first minute after the launch time, and then "Launched N min ago".

The live map, when signed in, shows a dot for every balloon in the answer and one marker per launch pad within 1000 km of the phone's place, with its upcoming launches.
Balloons and launch pads show only with an already allowed location. Without it the map asks for neither and shows no balloon or launch note.
Tapping a balloon dot or a pad marker opens a sheet.

Each launch time is written as precisely as Launch Library 2 knows it: the time for a minute or second, a time known to the hour as "Mon 21 Dec, around 14:40" (the launch time itself on the phone's clock, not rounded to a whole hour, so 11:40 UTC reads "around 17:10" in a +5:30 time zone), otherwise the day, week, month, quarter, half or year in words, and "No earlier than <date>" when the precision is unknown. Day, week, month, quarter, half and year are read in UTC.
The status is written in words: Go is "Go for launch", TBC "To be confirmed", TBD "To be determined", Hold "On hold", In Flight "In flight", Success "Launch successful", Deployed "Payload deployed", Failure "Launch failure" and Partial Failure "Partial failure".

When the server says the data is not available or the request fails, a note says so, one per source.
The sky view shows "Sign in to see weather balloons.", "Weather balloons are not available right now.", "Too many requests for weather balloons. Trying again shortly." and "Could not load weather balloons.", and the same four for rocket launches: "Sign in to see rocket launches.", "Rocket launches are not available right now.", "Too many requests for rocket launches. Trying again shortly." and "Could not load rocket launches.", and none for a source that is switched off.
The live map shows a source's note while the server has no data for it, asks to wait, or the request failed, and none for a source that is switched off. That includes "Sign in to see weather balloons." and "Sign in to see rocket launches." when the server ends the session. The test ids are `map-note-balloons` and `map-note-launches`.

Test ids: the sky view marks are `sky-body-balloon-<serial>` and `sky-body-launch-<id>`, and their labels are `sky-label-body-<id>`.
On the map, `map-balloon-sheet` has the accessibility label "Weather balloon details". It shows the serial, "Weather balloon" with its type when known, "Height above sea level: 20.0 km", "Vertical speed: rising at 5.1 m/s" (or falling at, level, unknown), "Last report: just now" or "N min ago", and the attribution line `map-balloon-attribution`.
`map-launch-sheet` has the accessibility label "Launch pad details". It shows the pad name, its location and distance, and one row per launch, `map-launch-<id>`, with the name, the time words, the status words and the rocket.
Each sheet is closed by a button with the role button and the label "Close", `map-balloon-close` and `map-launch-close`.
