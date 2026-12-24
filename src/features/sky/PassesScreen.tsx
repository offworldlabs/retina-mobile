import { useIsFocused } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactElement } from 'react';
import { ActivityIndicator, FlatList, Linking, Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, ThemedText } from '@/components';
import { useAppActive } from '@/features/map/useLiveAircraft';
import { Notice } from '@/features/network/Notice';
import { useTheme } from '@/theme';

import { compassWord } from './format';
import type { SatelliteElements } from './satellites/elements';
import { PASS_HOURS, visiblePasses, type SatellitePass } from './satellites/passes';
import type { Observer } from './types';
import { useObserver } from './useObserver';
import { useSatellites } from './useSatellites';
import { useSkySources } from './useSkySources';

// The watch corrects the place by metres; passes change visibly only kilometres away.
const MOVE_DEG = 0.05;
const MINUTE_MS = 60_000;
// How often the clock looks for a new minute; between turns a look renders nothing.
const CLOCK_LOOK_MS = 10_000;
// A list this old is searched again from now, so its 48 hours keep up with the clock.
const RENEW_MS = 30 * 60_000;

const LOCATION_NOTE = 'Allow location to see passes for your place.';
const NO_FIX_NOTE = 'Could not get your location.';
const NO_SATELLITES_NOTE = 'Satellites are not available right now.';
const SATELLITES_OFF_NOTE = 'Satellites are turned off on this server.';
const FAILED_NOTE = 'Could not work out the passes.';
const EMPTY_TEXT = `No visible passes in the next ${PASS_HOURS} hours`;

/** What one row shows, and what a screen reader says for it. */
type PassRow = {
  key: string;
  name: string;
  start: string;
  direction: string;
  height: string;
  brightness: string;
  label: string;
};

/** The passes of one search, for the inputs it ran with; null when the search failed. */
type Found = {
  elements: readonly SatelliteElements[];
  place: Observer;
  attempt: number;
  /** When the search started, in ms since the epoch. */
  from: number;
  passes: SatellitePass[] | null;
};

const isAbort = (error: unknown) => error instanceof Error && error.name === 'AbortError';

/** Degrees between two longitudes, the short way round, so crossing 180 is not a jump. */
const lonApart = (a: number, b: number) => Math.abs(((((a - b) % 360) + 540) % 360) - 180);

/**
 * The place the passes are worked out for: the first fix, then a later fix only once it is more
 * than MOVE_DEG from it in latitude or longitude, so the watch's small corrections never start a
 * new search. It is held while there is no fix, for the next fix to be compared with.
 */
function useSteadyPlace(observer: Observer | null): Observer | null {
  const [place, setPlace] = useState(observer);
  if (
    observer !== null &&
    (place === null ||
      Math.abs(observer.lat - place.lat) > MOVE_DEG ||
      lonApart(observer.lon, place.lon) > MOVE_DEG)
  ) {
    setPlace(observer);
    return observer;
  }
  return place;
}

/** The time rounded down to the minute, in ms since the epoch: one value for the whole minute. */
const currentMinute = () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS;

/** Looks for a new minute every CLOCK_LOOK_MS; React renders only when the minute has moved. */
function followMinutes(onLook: () => void): () => void {
  const timer = setInterval(onLook, CLOCK_LOOK_MS);
  return () => clearInterval(timer);
}

// No timer: the minute is read again only when something else renders.
const holdMinute = () => () => {};

/**
 * The current minute in ms since the epoch, moving on within CLOCK_LOOK_MS of each turn while
 * `running`. Nothing ticks otherwise. Every render reads the minute afresh, so a start, or a render
 * that a late look has not caught up with, never shows an old one. React reads the time itself,
 * outside this hook's code, so the React Compiler cannot keep an old reading on the render's
 * other inputs.
 */
function useMinuteClock(running: boolean): number {
  return useSyncExternalStore(running ? followMinutes : holdMinute, currentMinute);
}

/** The latest end among the passes over by `nowMs`; -Infinity while none is over. */
function lastEnd(passes: readonly SatellitePass[], nowMs: number): number {
  let last = -Infinity;
  for (const pass of passes) {
    const end = pass.end.getTime();
    if (end <= nowMs && end > last) last = end;
  }
  return last;
}

/**
 * The visible passes over `place` for `elements` from now on, searched in slices off the render
 * path while `active`. A search runs again for another element set, another place or a retry, and
 * once the list it keeps started RENEW_MS ago, with the old list on screen until the new one
 * replaces it; a failure waits for a retry. A pass leaves the list with the first minute that
 * starts at or after its end, within CLOCK_LOOK_MS of that turn.
 * Losing focus, going to the background or unmounting aborts the search under way, and nothing it
 * returns afterwards reaches the state. `passes` is undefined until the search for the current
 * inputs ends, and again while a search runs with every kept pass over; null when it failed.
 */
function usePasses(
  active: boolean,
  elements: readonly SatelliteElements[],
  place: Observer | null,
): { passes: SatellitePass[] | null | undefined; retry: () => void } {
  const nowMs = useMinuteClock(active);
  const [attempt, setAttempt] = useState(0);
  const [found, setFound] = useState<Found | null>(null);
  const current =
    found !== null &&
    found.elements === elements &&
    found.place === place &&
    found.attempt === attempt
      ? found
      : null;
  const due = current === null || (current.passes !== null && nowMs - current.from >= RENEW_MS);

  useEffect(() => {
    if (!active || !due || place === null || elements.length === 0) return;
    const controller = new AbortController();
    const from = new Date();
    const inputs = { elements, place, attempt, from: from.getTime() };
    visiblePasses(elements, place, { from, signal: controller.signal }).then(
      (passes) => {
        if (!controller.signal.aborted) setFound({ ...inputs, passes });
      },
      (error: unknown) => {
        if (controller.signal.aborted || isAbort(error)) return;
        setFound({ ...inputs, passes: null });
      },
    );
    return () => controller.abort();
  }, [active, due, elements, place, attempt]);

  // A pass under way stays. Filtered by the latest end passed rather than by the minute, the list
  // keeps its identity, and its rows their formatting, until one more pass ends.
  const kept = current?.passes;
  const over = kept ? lastEnd(kept, nowMs) : -Infinity;
  const left = useMemo(
    () => (kept && over > -Infinity ? kept.filter((pass) => pass.end.getTime() > over) : kept),
    [kept, over],
  );
  // With every kept pass over, "none left" waits for the new search.
  const passes = left?.length === 0 && due ? undefined : left;
  return { passes, retry: () => setAttempt((count) => count + 1) };
}

function magnitudeText(magnitude: number): string {
  const text = magnitude.toFixed(1);
  // Just below zero rounds to "-0.0", which is zero.
  return text === '-0.0' ? '0.0' : text;
}

function rowsOf(passes: readonly SatellitePass[]): PassRow[] {
  // The phone's time zone, on a 24-hour clock. The words are English like the rest of the app,
  // and each part is formatted on its own, so the line reads the same in every region.
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', options);
  const clock = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const weekday = format({ weekday: 'short' });
  const weekdayWord = format({ weekday: 'long' });
  const day = format({ day: 'numeric' });
  const month = format({ month: 'short' });
  const monthWord = format({ month: 'long' });
  return passes.map((pass) => {
    const time = clock.format(pass.start);
    const date = day.format(pass.start);
    const from = compassWord(pass.startAzimuth);
    const to = compassWord(pass.endAzimuth);
    const elevation = Math.round(pass.maxElevation);
    const brightness =
      pass.magnitude === null ? 'brightness unknown' : `magnitude ${magnitudeText(pass.magnitude)}`;
    return {
      key: `${pass.noradId}-${pass.start.getTime()}`,
      name: pass.name,
      start: `${time}, ${weekday.format(pass.start)} ${date} ${month.format(pass.start)}`,
      direction: `from ${from} to ${to}`,
      height: `max elevation ${elevation}°`,
      brightness,
      label:
        `${pass.name}, starts ${time} ${weekdayWord.format(pass.start)} ${date} ` +
        `${monthWord.format(pass.start)}, from ${from} to ${to}, ` +
        `maximum elevation ${elevation} degrees, ${brightness}`,
    };
  });
}

function openSettings() {
  void Linking.openSettings();
}

function Action({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button label={label} variant="secondary" accessibilityLabel={label} onPress={onPress} />;
}

function Spinner({ label }: { label: string }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl }}>
      <ActivityIndicator color={colors.accent} accessibilityLabel={label} />
    </View>
  );
}

function Gap() {
  const { spacing } = useTheme();
  return <View style={{ height: spacing.md }} />;
}

/** One pass, read out as a single item; every line wraps at large text sizes. */
function PassCard({ row }: { row: PassRow }) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      testID="satellite-pass"
      accessible
      accessibilityLabel={row.label}
      style={{
        gap: spacing.xs,
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.lg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      <ThemedText variant="heading">{row.name}</ThemedText>
      <ThemedText>{row.start}</ThemedText>
      <ThemedText color="secondary">{row.direction}</ThemedText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg }}>
        <ThemedText color="secondary">{row.height}</ThemedText>
        <ThemedText color="secondary">{row.brightness}</ThemedText>
      </View>
    </View>
  );
}

/**
 * The visible satellite passes of the next 48 hours over the phone's place, worked out on the
 * phone, earliest first. Only the focused screen, with the app in the foreground, locates, loads
 * elements or searches. When the server has satellites switched off and none are held from before,
 * it says only that, and does not locate.
 */
export function PassesScreen() {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const android = Platform.OS === 'android';

  // Leaving the screen or backgrounding the app stops the location, the satellites and the search.
  const focused = useIsFocused();
  const foreground = useAppActive();
  const active = focused && foreground;
  const satellites = useSatellites(active);
  const sources = useSkySources(active);
  const noElements = satellites.elements.length === 0;
  const off = noElements && sources.satellites === 'off';
  const location = useObserver(active && !off);
  const place = useSteadyPlace(location.observer);
  // Without a fix nothing is searched or shown; the held place returns with the next fix.
  const search = usePasses(active, satellites.elements, location.observer ? place : null);
  const rows = useMemo(() => (search.passes ? rowsOf(search.passes) : []), [search.passes]);

  const requestLocation = () => void location.request();
  const notes: ReactElement[] = [];
  if (location.status === 'denied' || location.status === 'blocked') {
    notes.push(
      <Notice key="location" text={LOCATION_NOTE} tone="warning" />,
      location.status === 'denied' ? (
        <Action key="location-action" label="Allow location" onPress={requestLocation} />
      ) : (
        <Action key="location-action" label="Open settings" onPress={openSettings} />
      ),
    );
  } else if (location.status === 'unavailable') {
    notes.push(
      <Notice key="location" text={NO_FIX_NOTE} tone="warning" />,
      <Action key="location-action" label="Try again" onPress={requestLocation} />,
    );
  }
  // An answer without satellites may only mean that the server has them switched off, so it is not
  // an outage until the server has said. A failed or limited request is one either way.
  const undecided =
    sources.unknownBecause === 'asking' &&
    (satellites.status === 'unavailable' || satellites.status === 'ready');
  const loadingElements =
    noElements &&
    !off &&
    (satellites.status === 'idle' || satellites.status === 'loading' || undecided);
  if (off) {
    notes.push(<Notice key="satellites" text={SATELLITES_OFF_NOTE} />);
  } else if (satellites.note !== null && !loadingElements) {
    notes.push(<Notice key="satellites" text={satellites.note} />);
  } else if (noElements && !loadingElements) {
    notes.push(<Notice key="satellites" text={NO_SATELLITES_NOTE} />);
  }

  let body: ReactElement | undefined;
  if (location.status === 'locating' && (!noElements || loadingElements)) {
    body = <Spinner label="Finding your location" />;
  } else if (location.status === 'ready' && loadingElements) {
    body = <Spinner label="Loading satellites" />;
  } else if (location.status === 'ready' && !noElements) {
    if (search.passes === undefined) {
      body = <Spinner label="Finding passes" />;
    } else if (search.passes === null) {
      body = (
        <View style={{ gap: spacing.md }}>
          <Notice text={FAILED_NOTE} tone="warning" />
          <Action label="Try again" onPress={search.retry} />
        </View>
      );
    } else {
      body = <ThemedText color="secondary">{EMPTY_TEXT}</ThemedText>;
    }
  }

  return (
    <>
      {/* On Android the sky view under this screen keeps its light status bar mounted; this
          one, mounted later, wins while the list is open. iOS takes the style per screen. */}
      <StatusBar style="auto" />
      <FlatList
        style={{ flex: 1, backgroundColor: colors.bgPrimary }}
        contentInsetAdjustmentBehavior="automatic"
        // Under the header: no top inset, and no tab bar below to inset the bottom.
        contentContainerStyle={{
          padding: spacing.xl,
          paddingBottom: spacing.xl + (android ? insets.bottom : 0),
          paddingLeft: spacing.xl + (android ? insets.left : 0),
          paddingRight: spacing.xl + (android ? insets.right : 0),
        }}
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={({ item }) => <PassCard row={item} />}
        ItemSeparatorComponent={Gap}
        ListHeaderComponent={
          notes.length > 0 ? (
            <View style={{ gap: spacing.md, paddingBottom: spacing.xl }}>{notes}</View>
          ) : undefined
        }
        ListEmptyComponent={body}
      />
    </>
  );
}
