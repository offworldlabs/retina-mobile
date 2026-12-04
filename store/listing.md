# RETINA store listing texts

Written against the app as of retina-mobile commit 2133439. Every feature named below was read in that commit's `src/`. Counts are `len()` of the exact text in each block (characters as the stores count them, newlines as one), and the keywords field is also given in UTF-8 bytes.

## App Store

### App name

```text
RETINA
```

Count: 6 characters. Limit: 30 characters.

Trademark note: Apple's trademark list names "Retina" as a registered mark for displays (checked 2026-12-02), and Apple's rules for third parties bar its marks inside a product name, so "RETINA" may draw an objection from App Review. The list is non-exhaustive, so this is a risk and not a ruling.

Alternative names, each is Jehan's call (neither contains the word, neither carries the brand):

- [JEHAN: decide] Passive Radar Network (21 characters)
- [JEHAN: decide] Passive Radar Nodes (19 characters)

The subtitle and keywords below are written for the name RETINA. With either alternative, use this subtitle so the words do not repeat the name:

```text
Aircraft map and node alerts
```

Count: 28 characters. Limit: 30 characters.

### Subtitle

```text
Passive radar aircraft map
```

Count: 26 characters. Limit: 30 characters.

### Promotional text

```text
A community-powered passive radar network. Watch the aircraft it tracks on a map, and get an alert when one of your own nodes goes offline or comes back.
```

Count: 153 characters. Limit: 170 characters.

### Description

```text
RETINA is a community-powered passive radar network. Each node is a small receiver, hosted by a member of the community, that listens for ordinary broadcast signals reflected off aircraft. The network combines what many nodes detect into aircraft tracks. This app shows those tracks and helps node owners look after their nodes.

The map
The map shows the aircraft the network is tracking, with markers for the nodes. Tap an aircraft to see its altitude, ground speed, track and source, and which nodes saw it. Tap a node marker to see the nodes at that site and whether they are online. Switch between a light, muted, dark or OpenStreetMap basemap. The map works without signing in.

Aircraft search
Search by callsign or hex code and filter by flight level, minimum speed, type or anomalies only. Tap a result to show it on the map. Search covers the aircraft in the map's view. Accounts with data API access can search the whole network and see an aircraft's recent track history.

Your nodes
Sign in to see your nodes, which of them are online, and your totals for detections and tracks. Each node page has a signal strength history chart, detection and bearing charts, a panel on what the node detects, its RF configuration and a history of recorded changes. To claim a new node, confirm the link we email to the address you entered in its setup. You can give a node a label that only you see, and choose whether its location shows on the public map.

Alerts
Turn on push notifications to hear when one of your nodes goes offline or comes back online. You can mute each node separately.

Account
Sign in with a link sent to your email. There is no password. A link works once and expires after 15 minutes. In the Account tab you can set a display name, change your sign-in address, see the devices you are signed in on and sign them out, and delete your account. With data API access you can also create and revoke keys.

RETINA follows your phone's light or dark setting. Map data © OpenStreetMap contributors and © CARTO.
```

Count: 2028 characters. Limit: 4000 characters.

### Keywords

```text
flight,plane,tracker,adsb,node,receiver,signal,detection,sky,airspace,alerts,network,drone
```

Count: 90 characters, 90 bytes. Limit: 100 bytes.

Comma separated, no spaces after commas, no word from the name and none from the subtitle.

## Google Play

### App name

```text
RETINA
```

Count: 6 characters. Limit: 30 characters.

### Short description

```text
Aircraft map from a community-powered passive radar network, with node alerts.
```

Count: 78 characters. Limit: 80 characters.

### Full description

```text
RETINA is a community-powered passive radar network. Each node is a small receiver, hosted by a member of the community, that listens for ordinary broadcast signals reflected off aircraft. The network combines what many nodes detect into aircraft tracks. This app shows those tracks and helps node owners look after their nodes.

The map
The map shows the aircraft the network is tracking, with markers for the nodes. Tap an aircraft to see its altitude, ground speed, track and source, and which nodes saw it. Tap a node marker to see the nodes at that site and whether they are online. Switch between a light, muted, dark or OpenStreetMap basemap. The map works without signing in.

Aircraft search
Search by callsign or hex code and filter by flight level, minimum speed, type or anomalies only. Tap a result to show it on the map. Search covers the aircraft in the map's view. Accounts with data API access can search the whole network and see an aircraft's recent track history.

Your nodes
Sign in to see your nodes, which of them are online, and your totals for detections and tracks. Each node page has a signal strength history chart, detection and bearing charts, a panel on what the node detects, its RF configuration and a history of recorded changes. To claim a new node, confirm the link we email to the address you entered in its setup. You can give a node a label that only you see, and choose whether its location shows on the public map.

Alerts
Turn on push notifications to hear when one of your nodes goes offline or comes back online. You can mute each node separately.

Account
Sign in with a link sent to your email. There is no password. A link works once and expires after 15 minutes. In the Account tab you can set a display name, change your sign-in address, see the devices you are signed in on and sign them out, and delete your account. With data API access you can also create and revoke keys.

RETINA follows your phone's light or dark setting. Map data © OpenStreetMap contributors and © CARTO.
```

Count: 2028 characters. Limit: 4000 characters.

## Fields Jehan fills

- App Store support URL: [JEHAN: URL with real contact information]
- App Store marketing URL (optional): [JEHAN: URL or leave empty]
- Privacy policy URL, both stores: [JEHAN: public URL of the app's privacy policy]
- App Store copyright: [JEHAN: year and legal owner of the app]
- Google Play contact email: [JEHAN: support address for Play users]
- Google Play website and phone (optional): [JEHAN: or leave empty]
- What's New: not available for a first version, nothing to write now.
