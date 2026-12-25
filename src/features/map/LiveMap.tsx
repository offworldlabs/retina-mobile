import {
  Camera,
  GeoJSONSource,
  Images,
  Layer,
  Map as MapView,
  type CameraRef,
  type LngLatBounds,
  type MapRef,
  type PressEventWithFeatures,
} from '@maplibre/maplibre-react-native';
import * as Location from 'expo-location';
import { useIsFocused } from 'expo-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Linking,
  type NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { useIsOffline, type SkyBalloon } from '@/api';
import { useAuth } from '@/auth';
import { ThemedText } from '@/components';
import { cartoApiKey } from '@/config/env';
import { useSearchAccess } from '@/features/aircraft/access';
import { joinTrack, NO_TRACK, trackLine, type TrackLine } from '@/features/aircraft/track';
import { currentPlace, readLocationPermission } from '@/features/alerts/location';
import { useBalloons } from '@/features/sky/balloons/useBalloons';
import { useLaunches } from '@/features/sky/launches/useLaunches';
import { satrecFor, type SatelliteElements } from '@/features/sky/satellites/elements';
import { look } from '@/features/sky/satellites/orbit';
import { satelliteGroundPoints } from '@/features/sky/satellites/satelliteMarks';
import type { Observer } from '@/features/sky/types';
import { useSatellites } from '@/features/sky/useSatellites';
import { useSkySources } from '@/features/sky/useSkySources';
import { useTheme, type Palette } from '@/theme';

import { AircraftSheet, type HistoryControls } from './AircraftSheet';
import { BalloonSheet } from './BalloonSheet';
import {
  BASEMAPS,
  BASEMAP_LABELS,
  DEFAULT_BASEMAP,
  basemapAttribution,
  basemapStyle,
  loadBasemapChoice,
  saveBasemapChoice,
  type BasemapId,
} from './basemap';
import { ControlIcon } from './ControlIcon';
import { feedBoxOf, type FeedBox, type LiveAircraft } from './feed';
import {
  clearMapNote,
  finishMapFocus,
  INITIAL_VIEW,
  pendingMapNote,
  setLastMapBox,
  useMapFocus,
  useMapNote,
  type PendingMapFocus,
} from './link';
import { LaunchSheet } from './LaunchSheet';
import type { LiveFeedState } from './liveFeed';
import { MapNote } from './MapNote';
import { NodeSheet } from './NodeSheet';
import { nodesAtSite, useMapNodes } from './nodes';
import { nearestFeature } from './pick';
import { SatelliteSheet, satelliteColor, type SatelliteCard } from './SatelliteSheet';
import { SkyButton } from './SkyButton';
import {
  balloonCollection,
  launchPadCollection,
  launchPadsOnMap,
  satelliteCollection,
  type BalloonCollection,
  type LaunchPadCollection,
  type SatelliteCollection,
} from './skyLayers';
import { useAppActive, useLiveAircraft } from './useLiveAircraft';
import { useSmoothedAircraft } from './useSmoothedAircraft';
import { DEFAULT_HISTORY_WINDOW_S, historyWindows, useTrackHistory } from './useTrackHistory';

const AIRCRAFT_ICON = 'aircraft';
// The icon is a distance field (white, with the distance to the outline in its alpha), so the
// layer can colour it for the theme and ring it with a halo that keeps it readable on every
// basemap.
const MAP_IMAGES = {
  [AIRCRAFT_ICON]: { source: require('../../../assets/images/map/aircraft.png'), sdf: true },
};

// Layer ids, top to bottom. Sources are re-added in no fixed order when the basemap's style
// reloads, so each layer names the one it sits under instead of relying on the order it was first
// added in. A layer waits for the one it names to exist, and the layers of the sky objects
// (satellites, balloons, launch pads) exist only for a signed-in user with something to show, so no
// other layer names them: each of their sources is anchored to a layer that is always there, the
// balloons right under the aircraft, the satellites right over the nodes and the launch pads right
// over the track, and its own layers name each other from there.
const AIRCRAFT_LAYER = 'aircraft-icons';
const SELECTED_LAYER = 'aircraft-selected';
const BALLOONS_LAYER = 'balloon-dots';
const BALLOON_SELECTED_LAYER = 'balloon-selected';
const SATELLITES_LAYER = 'satellite-dots';
const SATELLITE_SELECTED_LAYER = 'satellite-selected';
const NODES_LAYER = 'node-dots';
const LAUNCH_PAD_CENTRES_LAYER = 'launch-pad-centres';
const LAUNCH_PADS_LAYER = 'launch-pad-rings';
const LAUNCH_PAD_SELECTED_LAYER = 'launch-pad-selected';
const TRACK_LAYER = 'aircraft-track-line';

// A request to open an aircraft flies in to at least this zoom, close enough to tell it from its
// neighbours, in about a second.
const FOCUS_ZOOM = 9.5;
const FOCUS_FLIGHT_MS = 1000;
// How long the card waits for the feed to show an aircraft it was asked to open.
const FINDING_TIMEOUT_MS = 10_000;
// How long a note another screen asked for stays over the map.
const NOTE_SHOWN_MS = 8000;
// A note with an action stays longer: the line is read, then the button reached and pressed, which
// takes a screen reader's user several swipes, and nothing takes the note off the map but its time.
const NOTE_WITH_ACTION_SHOWN_MS = 20_000;

// The satellites move on in steps of this long while the map is on screen.
const SATELLITE_STEP_MS = 5000;
// A last known place younger than this stands in for a new fix: which satellites can be seen
// barely changes over the ground a phone covers in that time.
const PLACE_MAX_AGE_MS = 10 * 60_000;
// The point below a satellite and its height do not depend on the place it is seen from; only
// whether it can be seen does. Without the phone's place they are worked out for this one, and
// whether it can be seen is left unknown.
const ANY_PLACE: Observer = { lat: 0, lon: 0 };
const NO_ELEMENTS: readonly SatelliteElements[] = [];
const NO_BALLOONS: readonly SkyBalloon[] = [];

// The states of a balloon or launch source in which its own note is shown over the map: the server
// has no copy (`available` false), asks to wait, or the request failed. Signed out, idle, loading
// and a source the server has switched off say nothing.
const SOURCE_DOWN: ReadonlySet<string> = new Set(['unavailable', 'limited', 'error']);

const CONTROL_SIZE = 44;

// The overlays follow the system text size up to these scales, so every standard size (iOS goes
// to 1.35x) shows in full. Past them, at the accessibility sizes (iOS goes to 3.57x), a chip or a
// credit at full size would cover the map it sits on. The status, the one reading on the screen,
// may double; the credit stops at one and a half, still larger than any text at the default size.
const CHIP_MAX_FONT_SCALE = 2;
const CREDIT_MAX_FONT_SCALE = 1.5;

function sameBox(a: FeedBox | null, b: FeedBox | null): boolean {
  if (a === null || b === null) return a === b;
  return a.every((edge, i) => edge === b[i]);
}

/** The basemap after `current` on the switch. */
function nextBasemap(current: BasemapId): BasemapId {
  return BASEMAPS[(BASEMAPS.indexOf(current) + 1) % BASEMAPS.length];
}

type SourcePressEvent = NativeSyntheticEvent<PressEventWithFeatures>;

/**
 * What a tap has opened, one card at a time: an aircraft's, a node's, a satellite's, a weather
 * balloon's or a launch pad's.
 */
type Selection =
  | { kind: 'aircraft'; id: string }
  | { kind: 'node'; ref: string }
  | { kind: 'satellite'; id: string }
  | { kind: 'balloon'; serial: string }
  | { kind: 'launchPad'; key: string }
  | null;

/** An aircraft another screen asked the map to open, until the feed shows it. */
type Finding = { hex: string; callsign: string | null };

/** Every key the selected aircraft is known by, for its history: its id, the keys of the entry
 *  shown for it, and the hex it was asked for while it is being found. */
function historyHexes(
  id: string | null,
  aircraft: LiveAircraft | undefined,
  finding: Finding | null,
): string[] {
  if (id === null) return [];
  const keys = [id, aircraft?.hex, aircraft?.adsb_hex, aircraft?.predecessor_hex, finding?.hex];
  return [...new Set(keys.filter((key): key is string => !!key))];
}

/** A #rrggbb colour at `alpha` opacity; any other colour as it is. */
function withAlpha(color: string, alpha: number): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!match) return color;
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * The `key` property of the pressed feature nearest the finger, or null when none carries one.
 * The hitbox is 44 points wide and can hold several features, listed in draw order; the one
 * nearest the finger is the one it meant.
 */
function nearestPressed(
  event: SourcePressEvent,
  key: 'id' | 'ref' | 'serial' | 'key',
): string | null {
  const { lngLat, features } = event.nativeEvent;
  const named = features.filter((feature) => {
    const value: unknown = feature.properties?.[key];
    return typeof value === 'string' && value !== '';
  });
  const value: unknown = nearestFeature(lngLat, named)?.properties?.[key];
  return typeof value === 'string' ? value : null;
}

function openLink(url: string) {
  Linking.openURL(url).catch(() => {
    // No app can open it; the credit stays on screen as text.
  });
}

const now = () => new Date();

/**
 * The moment the satellites are placed at, renewed every SATELLITE_STEP_MS while `running`. Nothing
 * ticks otherwise, and a start reads the time at once, since the stored one is as old as the pause.
 */
function useSatelliteClock(running: boolean): Date {
  const [clock, setClock] = useState(() => ({ running, at: now() }));
  let current = clock;
  if (clock.running !== running) {
    current = { running, at: now() };
    setClock(current);
  }

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setClock({ running: true, at: now() }), SATELLITE_STEP_MS);
    return () => clearInterval(timer);
  }, [running]);

  return current.at;
}

/** The phone's last known place when it is recent enough; null without one or on any failure. */
async function recentPlace(): Promise<Observer | null> {
  try {
    const known = await Location.getLastKnownPositionAsync({ maxAge: PLACE_MAX_AGE_MS });
    return known === null ? null : { lat: known.coords.latitude, lon: known.coords.longitude };
  } catch {
    return null;
  }
}

/**
 * The phone's place, read each time `active` turns on, and only when the location permission is
 * already granted: the map never asks for it. A recent last known place does, else one new fix.
 * Null without the permission or a fix. The place is never stored or logged; it leaves the phone
 * only in the body of the weather balloons request, while the server has them switched on.
 */
function useGrantedPlace(active: boolean): Observer | null {
  const [place, setPlace] = useState<Observer | null>(null);
  useEffect(() => {
    if (!active) return;
    let open = true;
    const locate = async () => {
      if ((await readLocationPermission()) !== 'granted') {
        if (open) setPlace(null);
        return;
      }
      const fix = (await recentPlace()) ?? (await currentPlace());
      // Without a new fix the last place, if any, stays.
      if (open && fix !== null) setPlace({ lat: fix.lat, lon: fix.lon });
    };
    void locate();
    return () => {
      open = false;
    };
  }, [active]);
  return place;
}

/**
 * The satellites of `elements` on the map: the point below each at the latest step, moved on while
 * `drawn`, whether each can be seen from the phone's `place` (unknown without it), and the height
 * of one above the ground at that step.
 */
function useMapSatellites(
  elements: readonly SatelliteElements[],
  drawn: boolean,
  place: Observer | null,
) {
  const at = useSatelliteClock(drawn);
  const points = useMemo(
    () => satelliteGroundPoints(elements, place ?? ANY_PLACE, at),
    [elements, place, at],
  );
  const placeKnown = place !== null;
  const collection = useMemo(() => satelliteCollection(points, placeKnown), [points, placeKnown]);
  const cardOf = (id: string | null): SatelliteCard | null => {
    const point = id === null ? undefined : points.find((candidate) => candidate.id === id);
    if (point === undefined) return null;
    const row = elements.find((candidate) => candidate.NORAD_CAT_ID === point.noradId);
    const satrec = row === undefined ? null : satrecFor(row);
    const seen = satrec === null ? null : look(satrec, place ?? ANY_PLACE, at);
    return {
      id: point.id,
      name: point.name,
      visible: placeKnown ? point.visible : null,
      heightKm: seen?.heightKm ?? null,
    };
  };
  return { collection, cardOf };
}

type ChipState = { label: string; tone: keyof Palette; count: number | null; clipped: boolean };

function chipState(feed: LiveFeedState, offline: boolean): ChipState {
  if (offline) return { label: 'Offline', tone: 'error', count: null, clipped: false };
  switch (feed.status) {
    case 'connecting':
      return { label: 'Connecting…', tone: 'textMuted', count: null, clipped: false };
    case 'live':
      return { label: 'Live', tone: 'success', count: feed.count, clipped: feed.clipped };
    case 'fallback':
      return {
        label: 'Slow connection',
        tone: 'warning',
        count: feed.count,
        clipped: feed.clipped,
      };
    case 'paused':
      return { label: 'Paused', tone: 'textMuted', count: null, clipped: false };
  }
}

function StatusChip({ state }: { state: ChipState }) {
  const { colors, spacing, radius } = useTheme();
  return (
    // Never wider than the space between the corner controls: what does not fit on one line goes
    // on the next, the count as a whole under the state, the state's words wrapping only when
    // even the state alone is too wide.
    <View
      style={{
        maxWidth: '100%',
        alignItems: 'center',
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'center',
          alignItems: 'center',
          columnGap: spacing.sm,
        }}
      >
        <View
          style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}
        >
          <View
            style={{
              width: spacing.md,
              height: spacing.md,
              borderRadius: spacing.md / 2,
              backgroundColor: colors[state.tone],
            }}
          />
          {/* Only the state is a live region: the count changes every second and would be read
              out every second. */}
          <ThemedText
            variant="label"
            accessibilityLiveRegion="polite"
            maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
            style={{ flexShrink: 1 }}
          >
            {state.label}
          </ThemedText>
        </View>
        {state.count !== null && (
          <ThemedText
            variant="label"
            color="secondary"
            maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
            style={{ flexShrink: 1 }}
          >
            · {state.count} aircraft
          </ThemedText>
        )}
      </View>
      {state.clipped && (
        <ThemedText
          variant="caption"
          color="secondary"
          accessibilityLiveRegion="polite"
          maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
          style={{ textAlign: 'center' }}
        >
          Zoom in to see every aircraft
        </ThemedText>
      )}
    </View>
  );
}

function BasemapButton({ basemap, onPress }: { basemap: BasemapId; onPress: () => void }) {
  const { colors } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Basemap: ${BASEMAP_LABELS[basemap]}`}
      accessibilityHint="Shows the next basemap"
      onPress={onPress}
      style={({ pressed }) => ({
        width: CONTROL_SIZE,
        height: CONTROL_SIZE,
        borderRadius: CONTROL_SIZE / 2,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.bgCardHover : colors.bgCard,
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      })}
    >
      <ControlIcon name={{ ios: 'square.3.layers.3d', android: 'layers' }} />
    </Pressable>
  );
}

/** The basemap's credit, with each provider's name opening its terms. */
function Attribution({ basemap, style }: { basemap: BasemapId; style?: ViewStyle }) {
  const { colors, spacing, radius } = useTheme();
  const { text, links } = basemapAttribution(basemap);
  const pieces: { text: string; url?: string }[] = [];
  let rest = text;
  for (const link of links) {
    const at = rest.indexOf(link.label);
    if (at < 0) continue;
    if (at > 0) pieces.push({ text: rest.slice(0, at) });
    pieces.push({ text: link.label, url: link.url });
    rest = rest.slice(at + link.label.length);
  }
  if (rest) pieces.push({ text: rest });
  return (
    <View
      style={[
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          paddingHorizontal: spacing.sm,
          paddingVertical: 2,
          borderRadius: radius.sm,
          overflow: 'hidden',
        },
        style,
      ]}
    >
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgCard, opacity: 0.85 }]} />
      {pieces.map(({ text: label, url }, i) =>
        url ? (
          <Pressable
            key={i}
            accessibilityRole="link"
            hitSlop={spacing.md}
            onPress={() => openLink(url)}
          >
            <ThemedText
              variant="micro"
              maxFontSizeMultiplier={CREDIT_MAX_FONT_SCALE}
              style={{ color: colors.textPrimary, textDecorationLine: 'underline' }}
            >
              {label}
            </ThemedText>
          </Pressable>
        ) : (
          <ThemedText
            key={i}
            variant="micro"
            color="secondary"
            maxFontSizeMultiplier={CREDIT_MAX_FONT_SCALE}
          >
            {label}
          </ThemedText>
        ),
      )}
    </View>
  );
}

type AircraftSourceProps = {
  feed: LiveFeedState;
  /** Whether the map screen is focused; aircraft move between frames only then. */
  active: boolean;
  /** The id of the aircraft whose card is open, ringed on the map. */
  selectedId: string | null;
  onPress: (event: SourcePressEvent) => void;
};

/**
 * The aircraft as one GeoJSON source, at the positions smoothed between the feed's frames. It is
 * a component of its own so that each smoothing step re-renders this source alone, not the screen
 * around it.
 */
const AircraftSource = memo(function AircraftSource({
  feed,
  active,
  selectedId,
  onPress,
}: AircraftSourceProps) {
  const { colors } = useTheme();
  const collection = useSmoothedAircraft(feed, active);
  return (
    <GeoJSONSource id="aircraft" data={collection} onPress={onPress}>
      <Layer
        id={SELECTED_LAYER}
        type="circle"
        beforeId={AIRCRAFT_LAYER}
        filter={['==', ['get', 'id'], selectedId ?? '']}
        paint={{
          'circle-radius': 20,
          'circle-color': colors.accent,
          'circle-opacity': 0.22,
          'circle-stroke-color': colors.accent,
          'circle-stroke-width': 2,
        }}
      />
      <Layer
        id={AIRCRAFT_LAYER}
        type="symbol"
        layout={{
          'icon-image': AIRCRAFT_ICON,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.75, 10, 1.1],
          'icon-rotate': ['coalesce', ['get', 'track'], 0],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        }}
        paint={{
          'icon-color': colors.accent,
          'icon-halo-color': colors.bgCard,
          'icon-halo-width': 1.5,
        }}
      />
    </GeoJSONSource>
  );
});

/**
 * The selected aircraft's track as one line under the nodes and the aircraft, fading from its
 * oldest point to its newest as the web map's does. A component of its own, so the track
 * changing re-renders this source alone.
 */
const TrackSource = memo(function TrackSource({ track }: { track: TrackLine }) {
  const { colors } = useTheme();
  return (
    <GeoJSONSource id="aircraft-track" data={track} lineMetrics>
      <Layer
        id={TRACK_LAYER}
        type="line"
        beforeId={NODES_LAYER}
        layout={{ 'line-join': 'round', 'line-cap': 'round' }}
        paint={{
          'line-width': 3,
          'line-gradient': [
            'interpolate',
            ['linear'],
            ['line-progress'],
            0,
            withAlpha(colors.warning, 0.1),
            1,
            withAlpha(colors.warning, 1),
          ],
        }}
      />
    </GeoJSONSource>
  );
});

type SatelliteSourceProps = {
  collection: SatelliteCollection;
  /** The id of the satellite whose card is open, ringed on the map. */
  selectedId: string | null;
  onPress: (event: SourcePressEvent) => void;
};

/**
 * The satellites as one GeoJSON source over the nodes and under the aircraft: a dot at the point
 * below each, the ones that can be seen from the phone's place now larger, brighter and drawn over
 * the rest. A component of its own, so a step of the satellites re-renders this source alone.
 */
const SatelliteSource = memo(function SatelliteSource({
  collection,
  selectedId,
  onPress,
}: SatelliteSourceProps) {
  const { colors } = useTheme();
  // Each property below sizes, colours or orders a dot by whether it can be seen now; null, an
  // unknown place, counts as not seen.
  return (
    <GeoJSONSource id="satellites" data={collection} onPress={onPress}>
      <Layer
        id={SATELLITE_SELECTED_LAYER}
        type="circle"
        afterId={NODES_LAYER}
        filter={['==', ['get', 'id'], selectedId ?? '']}
        paint={{
          'circle-radius': 16,
          'circle-color': colors.accent,
          'circle-opacity': 0.22,
          'circle-stroke-color': colors.accent,
          'circle-stroke-width': 2,
        }}
      />
      <Layer
        id={SATELLITES_LAYER}
        type="circle"
        afterId={SATELLITE_SELECTED_LAYER}
        layout={{ 'circle-sort-key': ['case', ['==', ['get', 'visible'], true], 1, 0] }}
        paint={{
          'circle-radius': ['case', ['==', ['get', 'visible'], true], 7, 4],
          'circle-color': [
            'case',
            ['==', ['get', 'visible'], true],
            satelliteColor(colors, true),
            satelliteColor(colors, false),
          ],
          'circle-opacity': ['case', ['==', ['get', 'visible'], true], 1, 0.75],
          // A ring in the card's background, as the aircraft's halo, keeps a dot readable on every
          // basemap.
          'circle-stroke-color': colors.bgCard,
          'circle-stroke-width': ['case', ['==', ['get', 'visible'], true], 2, 1.5],
        }}
      />
    </GeoJSONSource>
  );
});

type BalloonSourceProps = {
  collection: BalloonCollection;
  /** The serial of the balloon whose card is open, ringed on the map. */
  selectedSerial: string | null;
  onPress: (event: SourcePressEvent) => void;
};

/**
 * The weather balloons as one GeoJSON source over the satellites and under the aircraft: a small
 * ring at each balloon's last report, in the text colour around the card's, so it reads apart from
 * the filled dots of the satellites and nodes on every basemap. A component of its own, so the
 * screen re-rendering leaves this source alone.
 */
const BalloonSource = memo(function BalloonSource({
  collection,
  selectedSerial,
  onPress,
}: BalloonSourceProps) {
  const { colors } = useTheme();
  return (
    <GeoJSONSource id="balloons" data={collection} onPress={onPress}>
      <Layer
        id={BALLOON_SELECTED_LAYER}
        type="circle"
        beforeId={BALLOONS_LAYER}
        filter={['==', ['get', 'serial'], selectedSerial ?? '']}
        paint={{
          'circle-radius': 14,
          'circle-color': colors.accent,
          'circle-opacity': 0.22,
          'circle-stroke-color': colors.accent,
          'circle-stroke-width': 2,
        }}
      />
      <Layer
        id={BALLOONS_LAYER}
        type="circle"
        beforeId={SELECTED_LAYER}
        paint={{
          'circle-radius': 5,
          'circle-color': colors.bgCard,
          'circle-stroke-color': colors.textPrimary,
          'circle-stroke-width': 2.5,
        }}
      />
    </GeoJSONSource>
  );
});

type LaunchPadSourceProps = {
  collection: LaunchPadCollection;
  /** The key of the pad whose card is open, ringed on the map. */
  selectedKey: string | null;
  onPress: (event: SourcePressEvent) => void;
};

/**
 * The launch pads near the phone as one GeoJSON source on the ground, over the track and under the
 * nodes: a red ring with a red centre at each pad, larger than any dot and the only red mark on
 * the map. A component of its own, so the screen re-rendering leaves this source alone.
 */
const LaunchPadSource = memo(function LaunchPadSource({
  collection,
  selectedKey,
  onPress,
}: LaunchPadSourceProps) {
  const { colors } = useTheme();
  return (
    <GeoJSONSource id="launch-pads" data={collection} onPress={onPress}>
      <Layer
        id={LAUNCH_PAD_SELECTED_LAYER}
        type="circle"
        afterId={TRACK_LAYER}
        filter={['==', ['get', 'key'], selectedKey ?? '']}
        paint={{
          'circle-radius': 18,
          'circle-color': colors.accent,
          'circle-opacity': 0.22,
          'circle-stroke-color': colors.accent,
          'circle-stroke-width': 2,
        }}
      />
      <Layer
        id={LAUNCH_PADS_LAYER}
        type="circle"
        afterId={LAUNCH_PAD_SELECTED_LAYER}
        paint={{
          'circle-radius': 8,
          'circle-color': colors.bgCard,
          'circle-stroke-color': colors.error,
          'circle-stroke-width': 3,
        }}
      />
      <Layer
        id={LAUNCH_PAD_CENTRES_LAYER}
        type="circle"
        afterId={LAUNCH_PADS_LAYER}
        paint={{ 'circle-radius': 3, 'circle-color': colors.error }}
      />
    </GeoJSONSource>
  );
});

/**
 * One source's short line over the map while it is down (no copy on the server, rate limited, or
 * failed), under the controls with the other notes, for as long as that lasts. It takes no touches.
 */
function SourceNote({ text, testID }: { text: string; testID: string }) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="polite"
      style={{
        alignSelf: 'center',
        maxWidth: '100%',
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      }}
    >
      <ThemedText
        variant="caption"
        color="secondary"
        maxFontSizeMultiplier={CHIP_MAX_FONT_SCALE}
        style={{ textAlign: 'center' }}
      >
        {text}
      </ThemedText>
    </View>
  );
}

/**
 * The live map: every aircraft in view from the live feed, drawn by one GeoJSON source and moved
 * smoothly between frames, over the public nodes and the basemap the theme or the user picked.
 * A tap opens the card of the aircraft nearest the finger or, with no aircraft under it, of the
 * node nearest it; an aircraft and a node under one finger open the aircraft. The card stays on
 * its aircraft through the server's renames. Tapping the map elsewhere closes the card, and so does
 * Back on Android. Another screen can ask it to open an aircraft (link.ts): the camera flies there
 * and its card opens. The selected aircraft's track is drawn under it: its trail from the feed and,
 * for an account with the data API, its history. A signed-in user also sees the point below each
 * satellite, moved on every few seconds while the map is on screen; a tap on one with no aircraft
 * over it opens its card instead. With the location permission already granted, the same user also
 * sees the weather balloons near the phone and the launch pads within 1000 km of it, each opening
 * its own card, for the sources the server has switched on; a short line for each of the two says
 * when it is down.
 */
export function LiveMap() {
  const { scheme, colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const foreground = useAppActive();
  const offline = useIsOffline();
  const access = useSearchAccess();
  const { state: auth } = useAuth();
  const signedIn = auth.status === 'signed-in';
  // The sky objects are for a signed-in user, and asked for only while the map is on screen: the
  // satellites at once, the balloons and the launches only once the server says it has them on.
  const skyActive = focused && foreground && signedIn;
  const sources = useSkySources(skyActive);
  const loaded = useSatellites(skyActive);
  const elements = signedIn ? loaded.elements : NO_ELEMENTS;
  const satellitesDrawn = skyActive && elements.length > 0;
  // The phone's place is read once for all of them, only when the permission is already granted,
  // and only while one of them needs it: satellites to draw, or balloons or launches switched on.
  const needsPlace = satellitesDrawn || sources.balloons === 'on' || sources.launches === 'on';
  const place = useGrantedPlace(needsPlace);
  const satellites = useMapSatellites(elements, satellitesDrawn, place);
  const balloons = useBalloons(place, skyActive);
  // Without the place no pad can be measured, so the launches are not asked for either.
  const launches = useLaunches(skyActive && place !== null);
  const shownBalloons = place === null ? NO_BALLOONS : balloons.balloons;
  const balloonLayer = useMemo(() => balloonCollection(shownBalloons), [shownBalloons]);
  const pads = useMemo(() => launchPadsOnMap(launches.launches, place), [launches.launches, place]);
  const padLayer = useMemo(() => launchPadCollection(pads), [pads]);
  const balloonNote = SOURCE_DOWN.has(balloons.status) ? balloons.note : null;
  const launchNote = SOURCE_DOWN.has(launches.status) ? launches.note : null;
  const mapRef = useRef<MapRef>(null);
  const cameraRef = useRef<CameraRef>(null);
  // The zoom the map settled at last, for a focus request to fly in from.
  const zoomRef = useRef(INITIAL_VIEW.zoom ?? 0);
  const [mapLoaded, setMapLoaded] = useState(false);

  // The basemap follows the theme until one is picked by hand, and a pick is kept on the device
  // across restarts. Cycling back onto the theme's own default hands it back to the theme and
  // forgets the pick, so one stray tap does not stop it following. Undefined while the saved
  // pick is read: the map waits for it, so it never opens on the theme's basemap only to swap.
  const [handPicked, setHandPicked] = useState<BasemapId | null | undefined>(undefined);
  useEffect(() => {
    let mounted = true;
    const restore = (choice: BasemapId | null) => {
      if (mounted) setHandPicked(choice);
    };
    // The read is not meant to fail; if it ever does, the map still opens, on the theme's own.
    loadBasemapChoice().then(restore, () => restore(null));
    return () => {
      mounted = false;
    };
  }, []);
  const themeBasemap = DEFAULT_BASEMAP[scheme];
  const basemap = handPicked ?? themeBasemap;
  const cycleBasemap = () => {
    const next = nextBasemap(basemap);
    const pick = next === themeBasemap ? null : next;
    setHandPicked(pick);
    // The device's store writes in the order it is asked, so quick taps leave the last pick.
    void saveBasemapChoice(pick);
  };
  const mapStyle = useMemo(() => basemapStyle(basemap, cartoApiKey, scheme), [basemap, scheme]);

  // The server sends nothing until it has a box, so the first one goes as soon as the map has
  // a view, and every settled pan or zoom after that sends the new one.
  const [box, setBox] = useState<FeedBox | null>(null);
  const showBounds = ([west, south, east, north]: LngLatBounds) => {
    const next = feedBoxOf({ north, south, east, west });
    setBox((current) => (sameBox(current, next) ? current : next));
  };
  const readBounds = () => {
    mapRef.current?.getBounds().then(showBounds, () => {
      // The map is not ready yet; its first region change brings the bounds instead.
    });
  };

  // Other screens read the box the feed was last given (link.ts).
  useEffect(() => setLastMapBox(box), [box]);

  // The map hands a tap to one source only, the one with a feature under the finger whose layer is
  // drawn on top. From the top the layers are the aircraft's, the balloons', the satellites', the
  // nodes' and the launch pads', so an aircraft under the finger opens the aircraft whatever else
  // is there, a balloon opens before a satellite, and a satellite and a node open the satellite.
  // Each press stops there: passed on, the map's own press would close the card it just opened.
  // The presses of the memoized sources above keep one identity so they do not re-render for them.
  const [selection, setSelection] = useState<Selection>(null);
  const tappedId = selection?.kind === 'aircraft' ? selection.id : null;
  const feed = useLiveAircraft(box, focused, tappedId);
  const nodes = useMapNodes(focused);

  // An aircraft is selected by the id it had when tapped, read through the feed's identity on every
  // render, so the ring and the card follow it when the server's ids for it turn out to be one
  // aircraft. The id it resolves to is kept from then on, so the selection outlives the old id.
  const selectedId = tappedId === null ? null : (feed.idFor?.(tappedId) ?? tappedId);
  if (selectedId !== null && selectedId !== tappedId) {
    setSelection({ kind: 'aircraft', id: selectedId });
  }
  const selectedAircraft = selectedId === null ? undefined : feed.aircraft.get(selectedId);
  const selectedRef = selection?.kind === 'node' ? selection.ref : null;
  const selectedSatelliteId = selection?.kind === 'satellite' ? selection.id : null;
  const satelliteCard = satellites.cardOf(selectedSatelliteId);
  // A satellite's card closes once its satellite is off the map: signed out, or no longer in the
  // element sets.
  if (selectedSatelliteId !== null && satelliteCard === null) {
    setSelection(null);
  }
  const selectedSerial = selection?.kind === 'balloon' ? selection.serial : null;
  const selectedBalloon =
    selectedSerial === null
      ? null
      : (shownBalloons.find((balloon) => balloon.serial === selectedSerial) ?? null);
  const selectedPadKey = selection?.kind === 'launchPad' ? selection.key : null;
  const selectedPad =
    selectedPadKey === null ? null : (pads.find((pad) => pad.key === selectedPadKey) ?? null);
  // A balloon's or a pad's card closes, as a satellite's, once it is off the map: signed out, the
  // place no longer known, the balloon gone from the answer, or no launch listed from the pad.
  if (
    (selectedSerial !== null && selectedBalloon === null) ||
    (selectedPadKey !== null && selectedPad === null)
  ) {
    setSelection(null);
  }

  // A focus request opens the card on the hex it names and waits for the feed to show it, which
  // ends as soon as the feed does, the card closes or another pick is made, or at the timeout,
  // after which the card says the aircraft is not in view.
  const [finding, setFinding] = useState<Finding | null>(null);
  if (finding !== null && (selectedId === null || selectedAircraft !== undefined)) {
    setFinding(null);
  }
  // The alert a focus request came from, while the card is still on the aircraft it opened on: a
  // rename keeps it, any other pick or closing the card drops it.
  const [skyAlertId, setSkyAlertId] = useState<string | null>(null);
  const selectAircraft = useCallback((event: SourcePressEvent) => {
    event.stopPropagation();
    const id = nearestPressed(event, 'id');
    if (id === null) return;
    setSelection({ kind: 'aircraft', id });
    setFinding(null);
    setSkyAlertId(null);
  }, []);
  const selectNode = (event: SourcePressEvent) => {
    event.stopPropagation();
    const ref = nearestPressed(event, 'ref');
    if (ref === null) return;
    setSelection({ kind: 'node', ref });
    setFinding(null);
    setSkyAlertId(null);
  };
  const selectSatellite = useCallback((event: SourcePressEvent) => {
    event.stopPropagation();
    const id = nearestPressed(event, 'id');
    if (id === null) return;
    setSelection({ kind: 'satellite', id });
    setFinding(null);
    setSkyAlertId(null);
  }, []);
  const selectBalloon = useCallback((event: SourcePressEvent) => {
    event.stopPropagation();
    const serial = nearestPressed(event, 'serial');
    if (serial === null) return;
    setSelection({ kind: 'balloon', serial });
    setFinding(null);
    setSkyAlertId(null);
  }, []);
  const selectLaunchPad = useCallback((event: SourcePressEvent) => {
    event.stopPropagation();
    const key = nearestPressed(event, 'key');
    if (key === null) return;
    setSelection({ kind: 'launchPad', key });
    setFinding(null);
    setSkyAlertId(null);
  }, []);
  const closeCard = useCallback(() => {
    setSelection(null);
    setFinding(null);
    setSkyAlertId(null);
  }, []);

  // Android's Back closes the open card first. With none open it is left to the system, and under
  // another tab or screen, where the map stays mounted, to that screen. The newest handler is asked
  // first, so this one, added as a card opens, comes before the navigator's.
  const cardOpen = selection !== null;
  useEffect(() => {
    if (!cardOpen || !focused) return;
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      closeCard();
      return true;
    });
    return () => back.remove();
  }, [cardOpen, focused, closeCard]);

  // Applied once each, by number, and only on screen: with the map focused, loaded and in the
  // foreground. One made meanwhile waits, and a newer one replaces it.
  const focusRequest = useMapFocus();
  const [focusApplied, setFocusApplied] = useState<PendingMapFocus | null>(null);
  if (
    focusRequest !== null &&
    focusRequest.seq !== focusApplied?.seq &&
    focused &&
    foreground &&
    mapLoaded
  ) {
    setFocusApplied(focusRequest);
    setSelection({ kind: 'aircraft', id: focusRequest.hex });
    setFinding({ hex: focusRequest.hex, callsign: focusRequest.callsign });
    setSkyAlertId(focusRequest.alertId ?? null);
  }
  useEffect(() => {
    if (focusApplied === null) return;
    finishMapFocus(focusApplied.seq);
    // A note offering the sky view for an alert is about an object the map no longer looks for.
    if (pendingMapNote()?.alertId !== undefined) clearMapNote();
    cameraRef.current?.flyTo({
      center: [focusApplied.lon, focusApplied.lat],
      zoom: Math.max(zoomRef.current, FOCUS_ZOOM),
      duration: FOCUS_FLIGHT_MS,
      easing: 'fly',
    });
  }, [focusApplied]);

  // The wait runs only on screen, afresh each time the map comes back.
  useEffect(() => {
    if (finding === null || !focused || !foreground) return;
    const timer = setTimeout(() => setFinding(null), FINDING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [finding, focused, foreground]);

  // A note, as the wait above, runs only on screen, afresh each time the map comes back.
  const note = useMapNote();
  const withAction = note?.alertId !== undefined;
  useEffect(() => {
    if (note === null || !focused || !foreground) return;
    const timer = setTimeout(clearMapNote, withAction ? NOTE_WITH_ACTION_SHOWN_MS : NOTE_SHOWN_MS);
    return () => clearTimeout(timer);
  }, [note, withAction, focused, foreground]);

  // An open card covers the bottom of the map, where the note sits: a note with an action closes it
  // as it first appears, so the button can be reached. A plain note is left under it as before.
  const [actionNoteSeen, setActionNoteSeen] = useState<number | null>(null);
  if (note?.alertId !== undefined && note.seq !== actionNoteSeen) {
    setActionNoteSeen(note.seq);
    closeCard();
  }

  // History for an account with the data API, over a span it may ask for.
  const maxSpanS = access.kind === 'entitled' ? access.maxHistorySpanS : undefined;
  const windows = useMemo(
    () => (maxSpanS === undefined ? [] : historyWindows(maxSpanS)),
    [maxSpanS],
  );
  const [pickedWindow, setPickedWindow] = useState(DEFAULT_HISTORY_WINDOW_S);
  const windowS: number | undefined = windows.includes(pickedWindow)
    ? pickedWindow
    : windows[windows.length - 1];
  const history = useTrackHistory({
    id: selectedId,
    hexes: historyHexes(selectedId, selectedAircraft, finding),
    windowS: windowS ?? DEFAULT_HISTORY_WINDOW_S,
    entitled: windowS !== undefined,
    active: focused && foreground,
  });
  const historyControls: HistoryControls | null =
    windowS === undefined
      ? null
      : {
          windows,
          windowS,
          onWindow: setPickedWindow,
          status: history.status,
          truncated: history.truncated,
        };

  const hasAircraft = selectedId !== null;
  const historyPoints = history.points;
  const trail = feed.trail;
  const track = useMemo(
    () => (hasAircraft ? trackLine(joinTrack(historyPoints ?? [], trail)) : NO_TRACK),
    [hasAircraft, historyPoints, trail],
  );
  const site = useMemo(
    () => (selectedRef === null ? [] : nodesAtSite(nodes.nodes, selectedRef)),
    [nodes.nodes, selectedRef],
  );

  // Until the saved basemap is known, only the screen's background shows: no map to open on the
  // wrong basemap, and no switch to tap before the saved pick lands.
  if (handPicked === undefined) {
    return <View style={{ flex: 1, backgroundColor: colors.bgPrimary }} />;
  }

  const cardFooter = <Attribution basemap={basemap} style={{ paddingHorizontal: 0 }} />;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      <MapView
        ref={mapRef}
        style={{ flex: 1 }}
        mapStyle={mapStyle}
        attribution={false}
        logo={false}
        touchPitch={false}
        compass
        compassPosition={{
          // Under the basemap button. The map reads whole points here.
          top: Math.round(insets.top + spacing.lg + CONTROL_SIZE + spacing.lg),
          right: Math.round(insets.right + spacing.lg),
        }}
        onDidFinishLoadingMap={() => {
          setMapLoaded(true);
          readBounds();
        }}
        onRegionDidChange={(event) => {
          // Android leaves the bounds out of the event when it cannot build the visible region.
          const { bounds, zoom } = event.nativeEvent;
          if (Array.isArray(bounds) && bounds.length === 4) showBounds(bounds);
          if (Number.isFinite(zoom)) zoomRef.current = zoom;
        }}
        onPress={closeCard}
      >
        <Camera ref={cameraRef} initialViewState={INITIAL_VIEW} />
        <Images images={MAP_IMAGES} />
        <TrackSource track={track} />
        {padLayer.features.length > 0 && (
          <LaunchPadSource
            collection={padLayer}
            selectedKey={selectedPadKey}
            onPress={selectLaunchPad}
          />
        )}
        <GeoJSONSource id="nodes" data={nodes.collection} onPress={selectNode}>
          <Layer
            id={NODES_LAYER}
            type="circle"
            beforeId={SELECTED_LAYER}
            paint={{
              'circle-radius': 6,
              'circle-color': [
                'case',
                ['==', ['get', 'online'], true],
                colors.success,
                colors.textMuted,
              ],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 2,
            }}
          />
        </GeoJSONSource>
        {satellites.collection.features.length > 0 && (
          <SatelliteSource
            collection={satellites.collection}
            selectedId={selectedSatelliteId}
            onPress={selectSatellite}
          />
        )}
        {balloonLayer.features.length > 0 && (
          <BalloonSource
            collection={balloonLayer}
            selectedSerial={selectedSerial}
            onPress={selectBalloon}
          />
        )}
        <AircraftSource
          feed={feed}
          active={focused}
          selectedId={selectedId}
          onPress={selectAircraft}
        />
      </MapView>

      {/* The status bar sits over the map, whose tiles can be light in the dark theme. */}
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: insets.top,
          backgroundColor: colors.bgPrimary,
          opacity: 0.75,
        }}
      />

      <SafeAreaView pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <View pointerEvents="box-none" style={{ flex: 1, padding: spacing.lg }}>
          <View
            pointerEvents="box-none"
            style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}
          >
            {focused ? (
              <SkyButton />
            ) : (
              <View pointerEvents="none" style={{ width: CONTROL_SIZE }} />
            )}
            <View pointerEvents="box-none" style={{ flex: 1, alignItems: 'center' }}>
              <StatusChip state={chipState(feed, offline)} />
            </View>
            <BasemapButton basemap={basemap} onPress={cycleBasemap} />
          </View>
          <View
            pointerEvents="box-none"
            style={{ flex: 1, justifyContent: 'flex-end', gap: spacing.md }}
          >
            {balloonNote !== null && <SourceNote testID="map-note-balloons" text={balloonNote} />}
            {launchNote !== null && <SourceNote testID="map-note-launches" text={launchNote} />}
            {note !== null && <MapNote text={note.text} alertId={note.alertId} />}
            {selection === null && <Attribution basemap={basemap} />}
          </View>
          <AircraftSheet
            id={selectedId}
            aircraft={selectedAircraft}
            nodesByRef={nodes.byRef}
            onClose={closeCard}
            finding={finding}
            alertId={skyAlertId}
            history={historyControls}
            footer={cardFooter}
          />
          <NodeSheet nodeRef={selectedRef} site={site} onClose={closeCard} footer={cardFooter} />
          <SatelliteSheet satellite={satelliteCard} onClose={closeCard} footer={cardFooter} />
          <BalloonSheet
            balloon={selectedBalloon}
            attribution={balloons.attribution}
            onClose={closeCard}
            footer={cardFooter}
          />
          <LaunchSheet pad={selectedPad} onClose={closeCard} footer={cardFooter} />
        </View>
      </SafeAreaView>
    </View>
  );
}
