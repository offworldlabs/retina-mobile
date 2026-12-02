# RETINA: answers for App Store Connect and Play Console

The answers to type into the two stores' privacy, rating and review forms. Each answer names the code that proves it.

Fields only Jehan can fill are marked `[JEHAN: ...]`. Section 7 lists them all.

## How to read the proofs

- app = retina-mobile `2133439`, the app as it will ship (all seven app PRs merged).
- config = retina-mobile `5c354a9`, `app.config.ts`: the iOS privacy manifest, export compliance and blocked Android permissions.
- server = retina-server `af148e58`: main `f3f05307` plus #752 (app sign-in) and #755 (push). Every server file cited here except the nginx template and `docker-compose.yml` is identical on main.
- page = retina-server `100df418`, `dashboard/src/pages/user/DeleteAccountPage.tsx`: the public deletion page.
- Store rules come from the official page named next to them. All were read on 2026-12-02.

## 1. App Privacy (App Store Connect)

Where: App Store Connect > the app > App Privacy.

### 1.1 First questions

| Question                                                        | Answer                        | Proof                                                                                                                                                                                                                            |
| --------------------------------------------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do you or your third-party partners collect data from this app? | Yes                           | The five types in 1.2 are kept on the server.                                                                                                                                                                                    |
| Is any data used for tracking?                                  | No                            | No ads, analytics or attribution SDK (app `package.json` dependencies). Nothing is combined with third-party data or sent to a data broker. config `app.config.ts:51-52` sets `NSPrivacyTracking` false and no tracking domains. |
| Privacy Policy URL                                              | `[JEHAN: privacy policy URL]` | Required. No policy is published yet. A draft exists outside the repo.                                                                                                                                                           |
| Privacy Choices URL                                             | Leave empty                   | Optional.                                                                                                                                                                                                                        |

Apple's rules used below (https://developer.apple.com/app-store/app-privacy-details/):

- "Collect" means sending data off the device and keeping it "for a period longer than what is necessary to service the transmitted request in real time".
- Data collected only for app functionality must still be declared.
- Stored IP data is declared "based on how you use IP address, such as precise location, coarse location, device ID, or diagnostics".
- "'Personal Information' and 'Personal Data', as defined under relevant privacy laws, are considered linked to the user."

### 1.2 Data types collected

For every type: linked to the user = Yes, used for tracking = No, purpose = App Functionality only.

| Apple data type                   | What it is in RETINA                                                                                                                                                                                                                              | Proof                                                                                                                                                                                                                                                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contact Info > Email Address      | The sign-in address. A new address when the owner changes it. The address typed to confirm a deletion is compared and not kept.                                                                                                                   | app `src/api/auth.ts:211-213`, `src/api/account.ts:279`, `src/api/account.ts:379`; server `backend/core/users.py:134`, `backend/routes/account.py:72`                                                                                                                                                       |
| Contact Info > Name               | The display name the owner may set under Account. Optional.                                                                                                                                                                                       | app `src/api/account.ts:243-244`, `src/features/account/ProfileSection.tsx:85-96`; server `backend/services/accounts.py:61-73`, `backend/core/users.py:143`                                                                                                                                                 |
| Identifiers > User ID             | The account id. The session the app signs in with: the app keeps the token in the Keychain or Keystore and sends it as a Bearer header, the server keeps only its SHA-256. The ids of API keys the owner creates.                                 | app `src/auth/tokenStore.ts:9-14`, `src/api/client.ts:104-112`; server `backend/core/sessions.py:177-187`, `backend/core/users.py:133`, `backend/core/users.py:207-236`, `backend/core/api_access.py:130-138`                                                                                               |
| Identifiers > Device ID           | The Expo push token and its platform, sent only while signed in and only once the owner allows notifications. For every sign-in, a device label such as "RETINA app on iOS" and the network it came from as a /24 or /48, never the full address. | app `src/features/push/registration.ts:35-36`, `:44`, `:51`, `src/api/push.ts:62-69`, `src/features/push/PushProvider.tsx:119`; server `backend/core/push.py:33-49`, `backend/core/sessions.py:185-186`, `backend/core/sessions.py:943-973`, `backend/routes/auth.py:68-70`, `backend/routes/auth.py:86-88` |
| User Content > Other User Content | Labels an owner gives their nodes, shown only to that owner. Names an owner gives their API keys.                                                                                                                                                 | app `src/api/owner.ts:555-570`, `src/api/account.ts:347-350`, `src/features/nodes/detail/LabelPrivacyCard.tsx:51`; server `backend/core/nodes.py:300-324`, `backend/core/api_access.py:133`                                                                                                                 |

Why each answer:

- Linked: every row is stored against the account id (`backend/core/users.py:223`, `backend/core/push.py:42`, `backend/core/api_access.py:132`, `backend/core/nodes.py:322`). Apple treats personal data as linked.
- Purpose: the data signs the owner in, mails sign-in links, shows their devices so they can sign one out, delivers node alerts and names their nodes and keys. Nothing is used for analytics, advertising, marketing or personalisation. The server has no analytics or marketing code (no Sentry, PostHog, Mixpanel, Amplitude, Segment or gtag).
- Network prefix: Apple asks for stored IP data to be declared by its use. Its only use is the device list (app `src/features/account/SessionsSection.tsx:134`), so it goes under Device ID.
- Session token: Apple's exemption covers a token "sent on a server call and not retained". RETINA keeps its hash for up to 30 days (`backend/core/sessions.py:70-73`), so it is declared.
- Push token: `getExpoPushTokenAsync` sends the APNs device token to Expo's push service to get the Expo token. That is the same Device ID for the same purpose.

### 1.3 Not collected

| Apple data type                                                                                     | Why not                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Precise Location, Coarse Location                                                                   | The app never reads the phone's location. No location library is installed (app `package.json`). The map draws no user position: app `src/features/map/LiveMap.tsx:1-11` imports no `UserLocation`, and the camera only has a starting view (`:654`). Android's location permissions are blocked (config `app.config.ts:111-113`). The live map sends the box on screen to get its aircraft (app `src/features/map/liveFeed.ts:83-87`). That box is the part of the map on screen, and the server answers it in real time.                                                                                                                                                                                                                                                                                       |
| Search History                                                                                      | Search text is matched on the phone (app `src/features/aircraft/search.ts:86-91`). The only search request sends no search terms (`search.ts:106`, `src/features/aircraft/useAircraftSearch.ts:176`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Product Interaction, Advertising Data, Other Usage Data                                             | No analytics or ads SDK. The server keeps one "last visit" time per account, overwritten at most every 5 minutes, shown to administrators (server `backend/core/users.py:149`, `:402-428`). It only tells administrators when the account was last active. The stamp is written by each signed-in request (server `backend/core/users.py:450`, `:466`), and the device list shows each sign-in's last use (app `src/features/account/model.ts:59`, `src/features/account/SessionsSection.tsx:135`). Neither is declared: each is a single overwritten time, not a record of what the person did in the app, and neither feeds analytics or personalisation. `[JEHAN: you may choose to declare Product Interaction (linked, App Functionality) instead, if you read the last-active times as interaction data.]` |
| Crash Data, Performance Data, Other Diagnostic Data                                                 | No crash or diagnostics SDK. The server keeps no client diagnostics.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Phone Number, Physical Address, Other User Contact Info                                             | The app asks for none of them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Contacts, Photos or Videos, Audio Data, Emails or Text Messages, Gameplay Content, Customer Support | No such API, library or screen in the app.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Health, Fitness, Financial Info, Sensitive Info, Purchases, Browsing History                        | No such feature. Links to map credits and the data licence open in the system browser (app `src/features/map/LiveMap.tsx:144`, `src/features/nodes/charts/PerformancePanel.tsx:220`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Other Data Types                                                                                    | Notification settings and node mutes are on/off choices about which alerts arrive (app `src/api/push.ts:98`, `:121`). They are settings of the service.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Map tiles: the phone loads them straight from `tile.openstreetmap.org` and `basemaps.cartocdn.com` (app `src/features/map/basemap.ts:84`, `:124`). Those hosts see the phone's IP address and which tiles it asks for. No account data goes to them. The privacy policy names them.

### 1.4 Agreement with the privacy manifest

The manifest (config `app.config.ts:50-66`) declares the same five types: EmailAddress, Name, UserID, DeviceID, OtherUserContent, each linked, not tracking, App Functionality. The answers above agree with it, with nothing missing or over-declared.

## 2. Data safety (Play Console)

Where: Play Console > App content > Data safety.

Google's rules used below (https://support.google.com/googleplay/android-developer/answer/10787469?hl=en):

- "'Collect' means transmitting data from your app off a user's device", including data that "libraries and SDKs" send "irrespective of whether data is transmitted to you or a third-party server".
- "'Sharing' refers to transferring user data collected from your app to a third party." "'Third party' means any organization other than the first party or its service providers."
- Not sharing: a transfer to a service provider, "an entity that processes user data on behalf of the developer and based on the developer's instructions".
- Optional only "if all users – regardless of device or region – can either optionally provide information, opt-out, or opt-in". Google's example: "User data that is only collected when a user signs in where users have the ability to engage with the app without being signed-in."

### 2.1 First questions

| Question                                                              | Answer                                 | Proof                                                                                                                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Does your app collect or share any of the required user data types?   | Yes                                    | The five types in 2.2.                                                                                                                                                                                                                                                                                                                                               |
| Is all of the user data collected by your app encrypted in transit?   | Yes                                    | The production API is `https://app.retina.fm` (app `app.config.ts:11`). Tiles load over HTTPS (app `src/features/map/basemap.ts:84`, `:124`). The server reaches Expo over HTTPS (server `backend/services/push_config.py:14`). Firebase "encrypts the data in transit using HTTPS" (https://firebase.google.com/docs/android/play-data-disclosure).                 |
| Do you provide a way for users to request that their data is deleted? | Yes                                    | In the app: Account, then Delete account (app `src/app/(tabs)/account.tsx:83`, `src/features/account/DeleteSection.tsx:26-48`). On the web: the Account page, or the public deletion page.                                                                                                                                                                           |
| Account deletion URL                                                  | `https://app.retina.fm/delete-account` | The route is `/delete-account` (server `100df418` `dashboard/src/routes.tsx`). The dashboard is served at `app.retina.fm` in production (server `docker-compose.prod.yml:60`, `deploy/nginx/nginx.conf.template:216-225`). `[JEHAN: retina.fm is the separate landing site, so https://retina.fm/delete-account would need a redirect there; see section 8, item 5]` |
| Deleting some data without deleting the account                       | Optional. Leave it off.                | Google makes it optional. In the app an owner can already clear a label, revoke a key and sign out a device, but there is no web page for it.                                                                                                                                                                                                                        |

### 2.2 Data types collected

None of these is processed only ephemerally: all are stored.

| Google category > type                      | Collected | Shared | Required or optional | Purposes                                                                          | What it is and proof                                                                                                                                                                                                                           |
| ------------------------------------------- | --------- | ------ | -------------------- | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Personal info > Email address               | Yes       | No     | Optional             | App functionality, Account management                                             | The sign-in address, and a new one when it changes. Same proof as 1.2.                                                                                                                                                                         |
| Personal info > Name                        | Yes       | No     | Optional             | App functionality, Account management                                             | The display name. Google: "How a user refers to themselves, such as their first or last name, or nickname." Same proof as 1.2.                                                                                                                 |
| Personal info > User IDs                    | Yes       | No     | Optional             | App functionality, Account management                                             | The account id, the session and API key ids. Same proof as 1.2.                                                                                                                                                                                |
| Device or other IDs                         | Yes       | No     | Required             | App functionality, Account management, Fraud prevention, security, and compliance | The Expo push token and platform. Each sign-in's device label and /24 or /48 network, which the owner sees to spot a device they don't know. On Android, the Firebase SDK's installation ID and FCM registration. Same proof as 1.2, plus 2.4. |
| App activity > Other user-generated content | Yes       | No     | Optional             | App functionality                                                                 | Node labels, seen only by their owner, and API key names. Same proof as 1.2.                                                                                                                                                                   |

Why optional: the Map and Aircraft tabs work signed out (app `src/app/(tabs)/index.tsx:4`, `src/app/(tabs)/aircraft.tsx:4`). Only My nodes and Account ask for sign-in (app `src/app/(tabs)/nodes.tsx:54-59`, `src/app/(tabs)/account.tsx:48-55`). So email, name, user IDs and labels are collected only from people who choose to sign in.

Why Device or other IDs is required: see 2.4.

Purposes not chosen: Analytics, Developer communications, Advertising or marketing, Personalization. The server only sends transactional mail: sign-in links, claim requests and address changes.

### 2.3 Why nothing is "shared"

Each outside party below processes data for RETINA, on RETINA's instructions. Google says a transfer to such a service provider is not sharing. Google's pages name no vendor, so applying the rule to these parties is our own reading.

| Party                                                 | What it receives                                                                                                                | Proof                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloudflare (proxy in front of every host)             | All traffic between the app or browser and the servers.                                                                         | server `deploy/nginx-security.conf:1-2`, `:41`                                                                                                       |
| Cloudflare Email Service                              | The recipient address, subject and body of each mail RETINA sends.                                                              | server `backend/services/mail.py:1-7`, `:77`; `docker-compose.yml:110`                                                                               |
| The hosting provider (DigitalOcean droplets)          | Runs the servers and their database.                                                                                            | server `backend/services/mail.py:4-5`                                                                                                                |
| The object store for backups                          | A daily copy of the account database, kept 30 days.                                                                             | server `backend/services/tasks/users_backup.py:1-19`, `backend/config/constants.py:744-745`, `backend/services/object_store.py:1`                    |
| Expo push service, then Apple (APNs) and Google (FCM) | The push token, the node's public ref and a fixed text such as "Node X is offline". Never an email, label, node id or position. | server `backend/services/push_sender.py:174-203`, `backend/services/push_watcher.py:65-66`, `:379-384`, `:419`; `backend/services/push_config.py:14` |
| Firebase (Android only)                               | The installation ID and FCM registration (see 2.4).                                                                             | Firebase: "Firebase does not transfer this data to third-parties except" its subprocessors or on the developer's instructions.                       |
| CARTO and OpenStreetMap tile servers                  | The phone's IP address and the tiles asked for. No account data.                                                                | app `src/features/map/basemap.ts:84`, `:124`                                                                                                         |

The tile requests carry no Data safety type: Google lists IP addresses only when they are used to determine location.

### 2.4 Android: why Device or other IDs is required

- The Android app includes Firebase Cloud Messaging for push (`firebase-messaging`, pulled in by expo-notifications).
- Firebase: "On initial startup of your app, the FCM SDK generates a registration token for the client app instance", and "When a FCM registration is generated, the library uploads the identifier and configuration data to Firebase" (https://firebase.google.com/docs/cloud-messaging/android/client).
- Firebase Installations "Generates and collects a per-installation identifier (FID)" (https://firebase.google.com/docs/android/play-data-disclosure). Google's own example of "Device or other IDs" includes "Firebase installation ID".
- expo-notifications 58.1.10 does not turn this off: its Android manifest has no `firebase_messaging_auto_init_enabled` entry.

So on Android this ID leaves the phone at first launch, before sign-in and before the notification prompt. No user can opt out, so the answer is Required.

This does not change the iOS answers: iOS has no Firebase, and the app asks Expo for a token only after sign-in and permission (app `src/features/push/registration.ts:35-36`).

If Jehan wants this to be Optional, the app can turn off FCM auto-init and fetch the token only when the owner allows notifications. That needs a build and a push test on a device. Firebase's page also lists a "Firebase user agent" (OS version, model, brand) that "is never linked to a user or device identifier". It is not an identifier, so it is not declared as one.

### 2.5 Deletion: what the form and the page say

The answers above must match the public page. It says:

- Deleted at once, with no waiting period and no undo (page lines 81-84).
- Deleted: the account with its email address and display name; every sign-in with its device type and network; node ownership and the address each node was claimed with; radars added by address with their address, password and contact details; API keys and access; push registrations, notification settings and mutes; unused sign-in and address change links; old addresses (page lines 96-117).
- Kept: nodes and their recorded data; contact details entered on a node during its setup; a node label, "shown to nobody, until its next owner names it"; claim requests a node sent to the address; records that name the account by its internal id; the record of each email sent, for 7 days; daily backups for 30 days (page lines 130-155).

These match the code:

- Account row, sessions and links: server `backend/services/accounts.py:94-140`, `backend/core/sessions.py:729-802`.
- Push tokens go with their sessions: server `backend/core/push.py:17-20`.
- Mail records: server `backend/services/mail_outbox.py:115`, `:850-856`.
- Backups: server `backend/config/constants.py:744-745`.

The code keeps more than the page lists. Each point is in section 8 with its citations and fix:

- Node events keep the account id for renames, privacy changes and radars added by address (item 4).
- The admin event log keeps a customer's email address when data API access was granted to the account (item 3).
- On the test and staging servers, the account row with the email address stays after a production deletion. Sessions and claims there go at the next mirror push, and node events there keep the account id (item 9).
- A failed mail's recipient address is written to the container logs (item 7).

Google: "All user data indicated as collected in your data safety section is within scope" of deletion, and kept data needs a clear reason. Section 8 lists where the code keeps more than this, or differs from the page.

## 3. Age and content ratings

What the app shows other people, from the code:

- Node labels are private: "on their own pages and nowhere else ... never reaches public_name or any public payload" (server `backend/core/nodes.py:300-305`, `backend/routes/owner.py:177`). The app says "seen only by you" (app `src/features/nodes/detail/LabelPrivacyCard.tsx:51`).
- Node names are public. Each node sets its own display name in its configuration and "nothing validates it" (server `backend/services/node_refs.py:182-190`). The map and leaderboard show it. The app has no way to post, edit or send that name.
- Node positions are public but displaced. A node's receiver is published 0.5 to 1 km from its true position by default (server `backend/services/public_location.py:1-6`, `backend/config/constants.py:993`, `:1001-1002`). The owner can hide it from the public map (app `src/features/nodes/detail/LabelPrivacyCard.tsx:41-46`, `:404-410`). The position shown is the node's configured site.
- Display names and API key names are private. The account name appears only in the owner's own answers and the admin console (server `backend/core/users.py:379-395` and its callers).

### 3.1 Apple age rating questionnaire

Where: App Information > Age Rating. Questions as listed at https://developer.apple.com/help/app-store-connect/reference/age-ratings-values-and-definitions/.

| Question                                                                                                              | Answer | Reason                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| User-Generated Content                                                                                                | No     | Nobody posts content in the app. Labels, names and key names are private. Node names are set on the node's hardware, outside the app. `[JEHAN: confirm, or answer Yes to be conservative; see 3.3]` |
| Shared Location ("Sharing of real-world location with another person or group")                                       | No     | The phone's location is never read or sent. Nodes appear at displaced positions their hardware reports, and owners can hide them. `[JEHAN: confirm, or answer Yes to be conservative; see 3.3]`     |
| Contests                                                                                                              | No     | The leaderboard ranks radar nodes by performance. There are no entries and no prizes.                                                                                                               |
| Unrestricted Web Access                                                                                               | No     | No in-app browser. The few links open in the system browser (app `src/features/map/LiveMap.tsx:144`, `src/features/nodes/charts/PerformancePanel.tsx:220`).                                         |
| Messaging and Chat, Social Media                                                                                      | No     | No messaging, profiles, follows or feeds.                                                                                                                                                           |
| Advertising                                                                                                           | No     | No ads SDK (app `package.json`).                                                                                                                                                                    |
| Parental Controls, Age Assurance                                                                                      | No     | Neither exists in the app.                                                                                                                                                                          |
| Profanity or Crude Humor, Horror or Fear Themes, Alcohol, Tobacco or Drug Use or References, Dating and Relationships | No     | None in the app.                                                                                                                                                                                    |
| Medical or Treatment Information, Health or Wellness Topics                                                           | No     | None in the app.                                                                                                                                                                                    |
| Sexuality or Nudity                                                                                                   | No     | None in the app.                                                                                                                                                                                    |
| Violence (cartoon, realistic, prolonged graphic, guns or weapons)                                                     | No     | A map of aircraft and radar charts.                                                                                                                                                                 |
| Gambling, Simulated Gambling, Loot Boxes                                                                              | No     | None in the app.                                                                                                                                                                                    |
| Made for Kids                                                                                                         | No     | Not designed for children.                                                                                                                                                                          |

Expected rating: 4+. Apple added the Shared Location and Dating and Relationships declarations on 2026-11-19. All apps must answer them by 2027-01-12 (https://developer.apple.com/news/?id=yxkh08us).

### 3.2 Google content rating (IARC)

Where: App content > Content ratings > Start. Google does not publish the question text (https://support.google.com/googleplay/android-developer/answer/9859655?hl=en), so the answers are given by topic. Confirm the wording in the live questionnaire.

| Topic                                                                                   | Answer                                    | Reason                                                                                                                                                                |
| --------------------------------------------------------------------------------------- | ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email for IARC correspondence                                                           | `[JEHAN: email address]`                  | Google asks for it at the start.                                                                                                                                      |
| Category                                                                                | The closest to utility, tool or reference | Google lists no category names. USK, one of the rating boards, puts "utility programs ... or tool apps" in its lowest band (same page).                               |
| Users interact or exchange content with each other                                      | No                                        | As 3.1, User-Generated Content. `[JEHAN: confirm; see 3.3]`                                                                                                           |
| The app shares the user's current physical location with others                         | No                                        | As 3.1, Shared Location.                                                                                                                                              |
| Digital purchases                                                                       | No                                        | No purchase SDK and nothing sold in the app. Data API access for customers is granted by an administrator on the server (server `backend/routes/admin_access.py:70`). |
| Unrestricted internet or web browser                                                    | No                                        | As 3.1.                                                                                                                                                               |
| Violence, fear, sexual content, language, controlled substances, crude humour, gambling | No                                        | None in the app.                                                                                                                                                      |

### 3.3 The two judgement calls

- Node names: Google's UGC policy defines UGC as content users "contribute to an app, and which is visible to or accessible by at least a subset of the app's users" (https://support.google.com/googleplay/android-developer/answer/9876937?hl=en). Node operators set node names on their hardware and every map viewer sees them. The app itself has no way to create or change one. If Jehan answers Yes, Apple's rating stays 4+. But Google's policy then expects "an in-app system for reporting and blocking objectionable UGC and users", which the app does not have.
- Node positions: if Jehan answers Shared Location Yes, Apple's rating stays 4+, and Brazil's becomes A16 (https://developer.apple.com/news/?id=yxkh08us).

## 4. Target audience, ads, categories, export compliance

| Item                                        | Answer                                                                                                                                                                                                                                                                                                                                                          | Source                                                                                                                                                                                                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Play: target age groups                     | 18 and over. Do not turn on Restrict Minor Access. `[JEHAN: confirm]`                                                                                                                                                                                                                                                                                           | Google: if an app "targets any users who are under the age of 21, you must consider if they would be considered children under their local laws" (https://support.google.com/googleplay/android-developer/answer/9867159?hl=en). |
| Play: could the listing appeal to children? | No. The icon is a radar mark, with no characters or cartoon art.                                                                                                                                                                                                                                                                                                | Same page.                                                                                                                                                                                                                       |
| Play: ads                                   | No                                                                                                                                                                                                                                                                                                                                                              | No ads SDK (app `package.json`). https://support.google.com/googleplay/android-developer/answer/9859455?hl=en                                                                                                                    |
| Apple: Made for Kids                        | No                                                                                                                                                                                                                                                                                                                                                              | https://developer.apple.com/help/app-store-connect/manage-app-information/set-an-app-age-rating/                                                                                                                                 |
| Apple: category                             | Proposal: primary Travel, secondary Utilities. Apple's Travel definition names "flight tracking" as an example. `[JEHAN: pick]`                                                                                                                                                                                                                                 | https://developer.apple.com/app-store/categories/                                                                                                                                                                                |
| Play: category                              | Proposal: Maps and Navigation ("Navigation tools, GPS, mapping, transit tools"). Second choice: Tools. Up to five tags `[JEHAN: pick in Store settings]`.                                                                                                                                                                                                       | https://support.google.com/googleplay/android-developer/answer/9859673?hl=en                                                                                                                                                     |
| Apple: export compliance                    | Answered by the build: `ITSAppUsesNonExemptEncryption` = NO (config `app.config.ts:83-85`, `ios.config.usesNonExemptEncryption: false`). The app uses only HTTPS through the system and the Keychain. Apple: encryption "limited to that within the Apple operating system: No documentation required". No French declaration is needed for OS-only encryption. | https://developer.apple.com/documentation/security/complying-with-encryption-export-regulations ; https://developer.apple.com/help/app-store-connect/reference/app-information/export-compliance-documentation-for-encryption/   |
| Apple: annual self-classification report    | `[JEHAN: confirm with his adviser]`. Apple says an app with exempt encryption "might" have to file one with the U.S. government and does not say whether HTTPS-only apps do.                                                                                                                                                                                    | Same page.                                                                                                                                                                                                                       |
| Play: export compliance                     | No Play form for it in the pages read.                                                                                                                                                                                                                                                                                                                          | -                                                                                                                                                                                                                                |

## 5. App access for review

### 5.1 The problem

- Sign-in is by emailed link only (app `src/app/sign-in.tsx:62`). The link lasts 15 minutes (server `backend/core/auth.py:28`).
- A reviewer can see the map and aircraft search signed out. My nodes, alerts and account deletion need an account. Apple checks that deletion works.
- Apple: "include demo account info (and turn on your back-end service!) if your app includes a login" (https://developer.apple.com/app-store/review/guidelines/, 2.1). "If your app requires an authentication code in addition to or instead of login credentials, include it in the Notes field in advance. Without it, a call may be required to continue the review." "Credentials that expire or change before your review starts may result in the submission being rejected." (https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review). The demo account "must not expire" (https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information).
- Google: sign-in details "must be accessible at all times, reusable, and valid regardless of user location". "If your app typically requires a 2-Step verification code or One-time password, make sure to provide reusable login credentials that can bypass these requirements." Details must be in English (https://support.google.com/googleplay/android-developer/answer/15748846?hl=en).
- Neither store has a page on email-link sign-in.

### 5.2 Options

#### Option 1 (recommended): sign-in codes for everyone, plus one review account with a fixed code

- Every sign-in mail carries a short code next to the link. The sign-in screen gets an "Enter the code" field, so anyone can sign in when the mail is open on another device.
- For one review address set in the server config, the server also accepts a fixed code that does not expire. It is stored as a hash, set by Jehan as a server secret, and he can change it at any time.
- The reviewer types the review address, then the code from the review notes.
- This fits both stores' text: Apple's "authentication code ... in the Notes field", and Google's "reusable login credentials that can bypass" a one-time code.
- Needs from Jehan:
  - His OK to keep one fixed credential in production.
  - A review address on a domain he controls: `[JEHAN: review address, e.g. review@example.com]`.
  - The code itself, set by him on the production server. We never see it.
  - A node for the review account, so My nodes and alerts show something. An administrator can assign one (server `backend/routes/admin.py`, node ownership override).
  - Someone to put the node back if a reviewer deletes the account, since a fixed-code sign-in after a deletion creates a new, empty account.
- Needs from the server: issuing and checking codes (hashed, single use, short life, attempt limits per address and per source); the fixed-code exception for the one configured address, off when unset; an event log line for each review sign-in; tests. The session handed to the app is the one #752 already gives.
- Needs from the app: the code field on the sign-in screen, and tests.

#### Option 2: a fixed code for the review address only

- The same server switch, with no codes in normal sign-in mail.
- Less work. But the app needs a code field that only the review account can use, which real users will see and find confusing.

#### Option 3: a shared review mailbox

- Jehan creates a mailbox and gives reviewers its webmail login. The reviewer asks for a link in the app and opens the mail on the review device.
- No code changes.
- Risks: the link lasts 15 minutes. It opens the app only when tapped on the same device. Mail providers can block a sign-in from a new country or ask for a second step, which goes against Google's "valid regardless of user location". It also gives reviewers a whole mailbox.

#### Rejected: a pre-signed session link in the notes

Sessions end after 7 days idle and 30 days at most (server `backend/core/sessions.py:70-73`), so it can expire before review starts.

#### Not suitable: a demo mode

Apple accepts one only "with prior approval by Apple", and it must show "your app's full features". Google has no equivalent.

### 5.3 Review notes (draft, once option 1 exists)

```text
RETINA shows aircraft detected by a network of passive radar receivers. The Map and Aircraft tabs work without an account.

To see account features (My nodes, node alerts, account deletion), sign in:
1. Open the Account tab and tap Sign in.
2. Enter the email address given in the sign-in fields.
3. Tap "Enter the code" and type the code given in the password field.

The review account owns one radar node, shown under My nodes. Push alerts arrive when that node goes offline or comes back. Account deletion is under Account > Delete account.
```

Apple: Sign-in required: username `[JEHAN: review address]`, password `[JEHAN: review code]`. Notes up to 4000 bytes.
Google: App content > Sign-in details > Add new instructions, with the same address and code, and the steps in "Any other instructions".

## 6. Listing texts

The texts and counted limits are in `store/listing.md`.

## 7. Fields only Jehan can fill

Both stores:

- `[JEHAN: privacy policy URL]`. Both stores need it, and both need a link inside the app too (section 8).
- `[JEHAN: legal entity or developer name]`, as it should appear in the stores and in the privacy policy.
- `[JEHAN: support contact email]`, e.g. support@example.com.
- `[JEHAN: review account address and code]` (section 5).
- `[JEHAN: app name]`. Risk: Apple lists "Retina®" as its own trademark for displays (https://www.apple.com/legal/intellectual-property/trademark/appletmlist.html). Apple's rules for third parties say "You may not use or register, in whole or in part, ... any other Apple trademark ... as or as part of a ... product name" (https://www.apple.com/legal/intellectual-property/guidelinesfor3rdparties.html). Guideline 5.2.1 bars third-party marks "without permission". App Review may ask for "Trademark or rights documentation". `store/listing.md` gives two alternative names.
- `[JEHAN: confirm bundle ID and package name]`. Both are `retina.fm` today (config `app.config.ts:4`). Apple's bundle ID "cannot change after a build is uploaded". Google: "Package names can't be deleted or re-used."

App Store Connect:

- `[JEHAN: support URL]`. It "must lead to actual contact information (legal address, email address, telephone number), as may be required by local law".
- `[JEHAN: marketing URL]`, optional.
- `[JEHAN: copyright]`, the year and the owner, e.g. "2026 Example Ltd".
- `[JEHAN: App Review contact]`: name, email and phone in international format with "+".
- `[JEHAN: primary language and SKU]`.
- `[JEHAN: category]` (section 4).
- `[JEHAN: export self-classification report]` (section 4).

Play Console:

- `[JEHAN: account type, personal or organization]`. An organization account needs a D-U-N-S number. A personal account created after 2023-11-13 must run a closed test with at least 12 testers for 14 days before production, and must verify a real Android device (https://support.google.com/googleplay/android-developer/answer/14151465?hl=en, https://support.google.com/googleplay/android-developer/answer/14316361?hl=en).
- `[JEHAN: developer name and contact email]` shown on the listing.
- `[JEHAN: website]`, optional.
- `[JEHAN: IARC email]` (section 3.2).
- `[JEHAN: category and tags]`, `[JEHAN: target age groups]` (section 4).
- `[JEHAN: deletion URL host]` (section 2.1).

## 8. Gaps between the code and these answers

Each item needs a code change or a decision before the forms can be fully true.

1. No privacy policy link inside the app. Apple 5.1.1(i): "within the app in an easily accessible manner". Google: "a privacy policy link or text within the app itself". The app's `src` has no such link. Needs a build once the URL exists.
2. Node labels outlive the account. A deleted account's labels stay stored with their nodes, shown to nobody, until a new owner names the node (server `backend/core/nodes.py:307-316`). The page says so (line 138). Google puts every declared data type in deletion scope. Fix on the server: delete the account's labels when it is deleted. Until then, an owner can clear a label before deleting (app `src/features/nodes/detail/LabelPrivacyCard.tsx:51`).
3. The admin event log can keep a customer's email. Granting data API access logs "Customer access granted to {account.email}" (server `backend/routes/admin_access.py:76-81`, the message at `:78`). The log is a buffer of 2,000 entries saved to a file (server `backend/routes/admin.py:62-63`, `:86-98`, `backend/config/constants.py:915`). Deleting the account only adds its own entry to that log (server `backend/services/accounts.py:94-140`), so the address stays until 2,000 newer entries push it out. The page says these records name the account "never by your email address" (line 144). It only affects accounts an administrator gave customer access. Fix: log the account id, as every other entry does.
4. Node events keep the account id. An owner's rename and privacy changes write `renamed`, `made_private` and `made_public` with the account id as actor (server `backend/services/owner_nodes.py:275-279`). Adding a radar by address writes `registered` the same way (server `backend/services/polled_registration.py:261`, `:313`). NodeEvent has no foreign key to the user, and deleting an account does not touch it (server `backend/core/nodes.py:397-423`, `actor` at `:413`; `backend/services/accounts.py:94-140`). The page's list of records that keep the id (lines 143-147) leaves these out. Fix: list them on the page, or blank the actor when the account is deleted. `[JEHAN: pick]`
5. The deletion URL host: the page says "on the web at retina.fm" (line 20). retina.fm is the separate landing site and has no /account. The server's hosts are towers, api, app and admin (server `docker-compose.prod.yml:55-60`), so the console and the deletion page are on `app.retina.fm` and nothing in the server serves the bare `retina.fm`. A `retina.fm/delete-account` address would need a redirect at the landing site. Fix: change the page's wording to app.retina.fm, or add the redirect.
6. Expired sign-in links have no time limit. An address typed on the sign-in form stays in the database with its link, used or not, until the next request for that address finds it expired. "Nothing else sweeps this table" (server `backend/core/auth.py:145-158`, `:264-274`). The privacy policy cannot give a retention period for it. Fix: sweep expired links on a timer.
7. Host access logs: nginx runs inside the server container and keeps an access log: client IP, time, request, status, referrer and user agent. Only the websocket paths use the path-only format without query strings (server `deploy/nginx-security.conf:70-74`, `deploy/nginx/snippets/ws.conf:10-11`). No volume keeps the log, so it lasts until a deploy replaces the container (server `deploy/deploy.sh:71`). The server's own log also holds the recipient address of a mail that could not be sent, whether it failed unexpectedly, is worth retrying, is undeliverable or was refused (server `backend/services/mail.py:463`, `:481`, `:483`, `:485`). A mail that was sent logs it at debug level only (`:468`). Cloudflare also sees all traffic. If these logs are kept beyond short-term security and operations, Apple's IP rule may call for a declaration. `[JEHAN: how long are host, container and Cloudflare logs kept?]`
8. Android push registers at first launch (section 2.4). It is declared as Required. Making it Optional needs a build.
9. Production's node registry is mirrored to the test and staging servers, and the mirror outlives a deletion. Every minute the sender pushes node claims, sessions and node events, with the owner as an email address (server `backend/services/registry_mirror.py:11-18`, `:20-35`, tables at `:116-119`, interval `backend/config/constants.py:517`). The receiver makes a verified account at the owner's email address if it has none (`registry_mirror.py:358-372`, calling `backend/core/users.py:638-675`). After a deletion on production, the sessions and claims there go at the next push, since production's keys for them disappear. The account row with the email address stays on those servers: the mirror only ever creates accounts, and nothing in that file deletes one. Node events there keep the account id, because node events are copied with their actor and never dropped (`registry_mirror.py:14-17`, `:118`). Neither the page nor the policy says so. This applies only while the mirror is on: the sender is inert unless the detection mirror has targets and REGISTRY_MIRROR is not "off" (`registry_mirror.py:11-12`). `[JEHAN: is the mirror on in production? A code fix is proposed: when an account is deleted on production, delete its account row on each receiver, and the page and policy list the copies until that ships.]`
