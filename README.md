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
- `assets/images/notification-icon.png`: a 96 px white icon for Android notifications. It is meant for the `icon` option of the `expo-notifications` plugin, which `app.config.ts` doesn't have yet.

The script needs `rsvg-convert` and `magick` (`brew install librsvg imagemagick`). The same SVG gives the same files, so a rerun changes nothing.

To swap in another logo, keep the SVG's layout:

- a `0 0 1024 1024` viewBox
- `<g id="background">`, full bleed in one colour, with `data-light` and `data-dark` (its colour in the dark iOS icon)
- one or more `<g id="glyph-...">`, bottom first, each drawn in one colour, its `data-light`. `data-dark` is the colour in the dark iOS icon, `data-splash-light` and `data-splash-dark` on the splash screen. A group's `opacity` is kept.

Keep the glyphs within 313 px of the centre, the Android adaptive icon's safe zone. `data-icon-scale` on `<svg>` scales them up in the iOS icon and `icon.png`. The splash background colours and image width are in `app.config.ts`.

## Sign-in

Sign-in is by email. The server mails a link, the link opens the app (`retina://auth/link/<token>` or `https://<app host>/auth/link/<token>`), and the app asks "Sign in as ...?". After the user confirms, the session token is kept in `expo-secure-store` and sent as a bearer token to the API host only. A 401 from the API means the session ended, and the app returns to sign-in.

`https` App Links (Android) and Universal Links (iOS) are declared for `preview` and `production` only, from the API host of each. They stay unverified until the server serves `assetlinks.json` and `apple-app-site-association` (`MOBILE_ANDROID_CERT_SHA256`, `MOBILE_APPLE_TEAM_ID`). Until then the `retina://` scheme is the one that works.

### Testing the sign-in link on Android

A development build cannot cold-start from a link, so open the app first. Then send the link to the emulator or device:

```sh
adb shell am start -W -a android.intent.action.VIEW -d "retina://auth/link/<token>" retina.fm
```

In `development`, the token is in the server's mail log, in the link for the email address that asked to sign in (for example `user@example.com`).
