import { useIsFocused, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  ScrollView,
  Switch,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, ThemedText } from '@/components';
import { useAppActive } from '@/features/map/useLiveAircraft';
import { useTheme } from '@/theme';

import { type Room } from './arrowAnchor';
import { CameraBackdrop } from './CameraBackdrop';
import { objectSpeech, readoutText, summaryText } from './format';
import { viewportOf } from './geometry';
import {
  IdentifyPanel,
  IdentifyReticle,
  identifyRows,
  NOTHING_NEAR,
  sameRows,
} from './identify/IdentifyPanel';
import { identifyCandidates } from './identify/rank';
import { MarkDetails } from './MarkDetails';
import { markKey, PILL_TEXT } from './MarkView';
import { SkyNotes } from './SkyNotes';
import { SkyOverlay } from './SkyOverlay';
import { StatusBarScrim } from './StatusBarScrim';
import type { CameraPointing, SkyMark } from './types';
import { useCameraAccess } from './useCameraAccess';
import { useDeviceAttitude } from './useDeviceAttitude';
import { useManualLook } from './useManualLook';
import { useObserver } from './useObserver';
import { useScreenReader } from './useScreenReader';
import { useSkyBodies } from './useSkyBodies';
import { summariseView, useSkyMarks, type ViewSummary } from './useSkyMarks';

export type SkyScreenProps = { alertId: string | null };

// Behind the camera image, so it is the same dark sky in both colour schemes.
const CANVAS_BASE = '#050B18';
// Opaque, so a mark label passing under a HUD pill is covered, not drawn through its text.
const HUD_BACKGROUND = 'rgb(5, 11, 24)';
/** Between the arrow's centre and whatever it must clear: the controls, the notes, the edges. */
const ARROW_CLEARANCE = 48;
/** How far the arrow's text pill starts below its centre. */
const ARROW_TEXT_OFFSET = 24;
const SUMMARY_INTERVAL_MS = 5_000;
/** How often identify mode's list may change: quick enough to follow the phone, calm enough to read. */
const IDENTIFY_INTERVAL_MS = 500;
// After whatever the screen reader is saying, never over it. From iOS 17 a low priority one is
// also dropped once newer speech has started; Android has a single kind of announcement.
const POLITE = { queue: true, priority: 'low' } as const;
const SENSORS_LABEL = 'Use motion sensors';
const NO_VIEW: ViewSummary = {
  planesInView: 0,
  drawn: [],
  satellitesInView: 0,
  bodies: [],
  objectInView: false,
  hint: null,
};
/**
 * The least room kept between the two stacks of controls at the default text size: a 44 point
 * identify row with the panel's padding and border, and a gap above and below the panel. It grows
 * with the text, up to a third of the canvas.
 */
const SKY_ROOM = 86;
/** How far one press of a look button turns the manual view. */
const LOOK_STEP = 15;
const LOOKS = [
  { label: 'Look left', azimuth: -LOOK_STEP, elevation: 0 },
  { label: 'Look right', azimuth: LOOK_STEP, elevation: 0 },
  { label: 'Look up', azimuth: 0, elevation: LOOK_STEP },
  { label: 'Look down', azimuth: 0, elevation: -LOOK_STEP },
] as const;

/**
 * The value, passed on at once when nothing was passed on in the last `intervalMs`, otherwise once
 * `intervalMs` has passed since the last one. A value `same` as the one shown is not passed on.
 * Nothing is pending while inactive or after unmount.
 */
function useThrottled<T>(
  value: T,
  active: boolean,
  intervalMs: number,
  same: (a: T, b: T) => boolean = Object.is,
): T {
  const [shown, setShown] = useState(value);
  const shownAt = useRef<number | null>(null);

  useEffect(() => {
    if (!active || same(value, shown)) return;
    const show = () => {
      shownAt.current = Date.now();
      setShown(value);
    };
    const wait = shownAt.current === null ? 0 : shownAt.current + intervalMs - Date.now();
    if (wait <= 0) {
      show();
      return;
    }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [value, shown, active, intervalMs, same]);

  return shown;
}

/**
 * How far each stack of controls may reach from its edge within `room`: as far as it needs while
 * both fit, otherwise half of `room` each, a stack that needs less leaving the rest to the other.
 */
function stackLimits(room: number, top: number, bottom: number) {
  const half = room / 2;
  return { top: Math.max(half, room - bottom), bottom: Math.max(half, room - top) };
}

/**
 * The controls along one edge of the sky view, clear of that edge's safe area inset. Without a
 * `limit` they lie over the sky, which takes the touches between them. With one, the points they
 * may take from the edge, inset included, they scroll in a band no taller than that, which a new
 * `startKey` scrolls back to its start and which takes every touch on it, gaps included.
 * `onHeight` gets the height they need, inset included.
 */
function ControlStack({
  edge,
  limit,
  startKey,
  onHeight,
  children,
}: {
  edge: 'top' | 'bottom';
  limit: number | null;
  startKey?: string | null;
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const scroll = useRef<ScrollViewInstance>(null);
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0 });
  }, [startKey]);

  const top = edge === 'top';
  const inset = top ? insets.top : insets.bottom;
  const from = (offset: number) => (top ? { top: offset } : { bottom: offset });
  const padFrom = (padding: number) => (top ? { paddingTop: padding } : { paddingBottom: padding });
  const sides = {
    paddingLeft: insets.left + spacing.lg,
    paddingRight: insets.right + spacing.lg,
    gap: spacing.md,
  };
  if (limit === null) {
    return (
      <View
        pointerEvents="box-none"
        onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          ...from(0),
          left: 0,
          right: 0,
          ...padFrom(inset + spacing.lg),
          ...sides,
        }}
      >
        {children}
      </View>
    );
  }
  return (
    <ScrollView
      ref={scroll}
      onContentSizeChange={(_, height) => onHeight(height + inset)}
      alwaysBounceVertical={false}
      style={{ position: 'absolute', ...from(inset), left: 0, right: 0, maxHeight: limit - inset }}
      contentContainerStyle={{ ...padFrom(spacing.lg), ...sides }}
    >
      {children}
    </ScrollView>
  );
}

/** Text over the camera image, on its own dark pill: it must read in light mode too. */
function PillText({
  text,
  testID,
  liveRegion,
}: {
  text: string;
  testID: string;
  liveRegion?: 'polite';
}) {
  const { spacing, radius } = useTheme();
  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="text"
      accessibilityLabel={text}
      accessibilityLiveRegion={liveRegion}
      style={{
        alignSelf: 'flex-start',
        paddingHorizontal: spacing.lg,
        paddingVertical: spacing.sm,
        borderRadius: radius.md,
        backgroundColor: HUD_BACKGROUND,
      }}
    >
      <ThemedText variant="label" style={{ color: PILL_TEXT }}>
        {text}
      </ThemedText>
    </View>
  );
}

function SensorsCard({
  on,
  missing,
  onChange,
}: {
  on: boolean;
  missing: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      style={{
        gap: spacing.xs,
        padding: spacing.lg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      <View
        style={{
          minHeight: 44,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          alignContent: 'stretch',
          justifyContent: 'space-between',
          gap: spacing.lg,
        }}
      >
        {/* The switch carries the label for a screen reader, so the text beside it is not read twice. */}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ flexShrink: 1 }}
        >
          <ThemedText>{SENSORS_LABEL}</ThemedText>
        </View>
        <Switch
          accessibilityLabel={SENSORS_LABEL}
          value={on}
          disabled={missing}
          onValueChange={onChange}
          trackColor={{ false: colors.borderStrong, true: colors.accent }}
        />
      </View>
      {missing ? (
        <ThemedText variant="caption" color="secondary">
          Motion sensors are not available. Drag to look around.
        </ThemedText>
      ) : null}
    </View>
  );
}

/** Buttons that turn the manual view: a screen reader's own gestures never reach the drag. */
function LookButtons({ onLook }: { onLook: (azimuth: number, elevation: number) => void }) {
  const { spacing } = useTheme();
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
      {LOOKS.map(({ label, azimuth, elevation }) => (
        <Button
          key={label}
          label={label}
          variant="secondary"
          onPress={() => onLook(azimuth, elevation)}
        />
      ))}
    </View>
  );
}

/**
 * Identify mode: the marks near the centre of the view, and the top one, or that there is none,
 * announced each time it changes. While the pointing streams in, the list shows its first change at
 * once and then at most one every 500 ms. It is mounted only while identify mode is on, so turning
 * it on starts from what is near the centre now and announces that.
 */
function Identify({
  marks,
  pointing,
  active,
  onSelect,
  onLayout,
}: {
  marks: readonly SkyMark[];
  pointing: CameraPointing;
  active: boolean;
  onSelect: (mark: SkyMark) => void;
  onLayout: (event: LayoutChangeEvent) => void;
}) {
  const rows = useMemo(() => identifyRows(identifyCandidates(marks, pointing)), [marks, pointing]);
  const shown = useThrottled(rows, active, IDENTIFY_INTERVAL_MS, sameRows);
  const top = shown.length === 0 ? null : shown[0];
  // The key of the top row last announced, null for none near; undefined before the first.
  const announced = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const key = top === null ? null : top.key;
    if (!active || announced.current === key) return;
    announced.current = key;
    AccessibilityInfo.announceForAccessibilityWithOptions(
      top === null ? NOTHING_NEAR : top.label,
      POLITE,
    );
  }, [active, top]);
  return <IdentifyPanel rows={shown} onSelect={onSelect} onLayout={onLayout} />;
}

/**
 * The sky view: the camera, the aircraft, the alerted object and the visible satellites labelled
 * over it, and controls.
 */
export function SkyScreen({ alertId }: SkyScreenProps) {
  const router = useRouter();
  const { spacing, radius, type } = useTheme();
  const insets = useSafeAreaInsets();

  // Leaving the screen or backgrounding the app stops the sensors, the location, the polling and
  // the satellites' clock.
  const focused = useIsFocused();
  const foreground = useAppActive();
  const active = focused && foreground;

  const place = useObserver(active);
  const attitude = useDeviceAttitude(active);
  const camera = useCameraAccess(active);
  const manual = useManualLook();
  const screenReader = useScreenReader();
  const marks = useSkyMarks(place.observer, active, alertId);
  const bodies = useSkyBodies(place.observer, active);

  // The user's choice, once made, replaces the default: on when the sensors work and no screen
  // reader is on, since dragging is the way to look around with one.
  const [choice, setChoice] = useState<boolean | null>(null);
  const missing = attitude.sensors === 'missing';
  const sensorsOn = !missing && (choice ?? (attitude.sensors === 'ready' && !screenReader));
  const pointing = sensorsOn && attitude.pointing ? attitude.pointing : manual.pointing;

  const [size, setSize] = useState({ width: 0, height: 0 });
  // The heights the two stacks of controls need, and whether they scroll in bands.
  const [topNeed, setTopNeed] = useState(0);
  const [bottomNeed, setBottomNeed] = useState(0);
  const [banded, setBanded] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [identifying, setIdentifying] = useState(false);
  const [panelHeight, setPanelHeight] = useState(0);

  const view = useMemo(
    () => (size.width > 0 && size.height > 0 ? viewportOf(size.width, size.height) : null),
    [size],
  );
  const summary = useMemo(
    () =>
      view ? summariseView(marks.planes, marks.object, bodies.marks, pointing, view) : NO_VIEW,
    [view, marks.planes, marks.object, bodies.marks, pointing],
  );
  // One throttle for both counts, so the live region speaks at most once in 5 s.
  const summaryLine = useThrottled(
    summaryText(summary.planesInView, summary.satellitesInView),
    active,
    SUMMARY_INTERVAL_MS,
  );

  // The same array until a mark moves, so identify mode ranks anew only for a new pointing or mark.
  const everyMark = useMemo<SkyMark[]>(
    () => [...(marks.object ? [marks.object] : []), ...marks.planes, ...bodies.marks],
    [marks.object, marks.planes, bodies.marks],
  );
  const selected =
    selectedKey === null ? null : (everyMark.find((mark) => markKey(mark) === selectedKey) ?? null);
  const select = useCallback((mark: SkyMark) => setSelectedKey(markKey(mark)), []);
  const deselect = useCallback(() => setSelectedKey(null), []);
  const onPanelLayout = useCallback(
    (event: LayoutChangeEvent) => setPanelHeight(event.nativeEvent.layout.height),
    [],
  );

  const { fontScale } = useWindowDimensions();
  // The stacks leave SKY_ROOM, grown with the text, between them. Once they need more than the rest
  // of the canvas, each scrolls in a band. A band also takes the sky's touches in its stack's gaps,
  // so they leave the bands once they fit with a line to spare: not at the exact fit, or a readout
  // that wraps onto a line more or fewer would move the controls in and out of their bands.
  const stackRoom = size.height - Math.min(size.height / 3, SKY_ROOM * fontScale);
  // One line of the controls' text at this text size: what the stacks must spare to leave bands.
  const spareLine = type.body.lineHeight! * fontScale;
  const need = topNeed + bottomNeed;
  const bands = size.height > 0 && (need > stackRoom || (banded && need > stackRoom - spareLine));
  if (bands !== banded) setBanded(bands);
  const limits = bands ? stackLimits(stackRoom, topNeed, bottomNeed) : null;
  // What each stack takes from its edge, as the identify panel and the arrows see it.
  const topHeight = limits === null ? topNeed : Math.min(topNeed, limits.top);
  const bottomHeight = limits === null ? bottomNeed : Math.min(bottomNeed, limits.bottom);
  // The arrow's text hangs below its chevron, so the bottom needs the text's height (two lines at
  // the scaled font size) as well; the other edges only need the chevron's.
  const arrowTextHeight = Math.ceil(2 * 14 * 1.25 * Math.min(fontScale, 1.6) + 12);
  // The stacks' heights include the top and bottom insets.
  // The identify panel sits a gap above the bottom stack.
  const panelRoom = identifying ? panelHeight + spacing.md : 0;
  const room: Room = {
    top: topHeight + ARROW_CLEARANCE,
    bottom: bottomHeight + panelRoom + ARROW_TEXT_OFFSET + arrowTextHeight + 8,
    left: insets.left + ARROW_CLEARANCE,
    right: insets.right + ARROW_CLEARANCE,
  };

  const onCanvasLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((previous) =>
      previous.width === width && previous.height === height ? previous : { width, height },
    );
  };
  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };
  const toggleSensors = (value: boolean) => {
    // Dragging then starts from where the phone was pointing.
    if (!value && attitude.pointing) manual.lookAt(attitude.pointing);
    setChoice(value);
  };
  const lookBy = (azimuth: number, elevation: number) =>
    manual.lookAt({
      azimuth: pointing.azimuth + azimuth,
      elevation: pointing.elevation + elevation,
    });
  const speakObject = () =>
    AccessibilityInfo.announceForAccessibility(
      objectSpeech(marks.object, summary.hint?.text ?? null),
    );

  return (
    <View
      testID="sky-canvas"
      onLayout={onCanvasLayout}
      style={{ flex: 1, backgroundColor: CANVAS_BASE }}
      {...(sensorsOn ? null : manual.handlers)}
    >
      {/* Android takes the light status bar from here; iOS takes it from the root layout. */}
      <StatusBar style="light" />
      <CameraBackdrop active={active}>
        {/* Under the marks, so a mark near the top edge is drawn over it. */}
        <StatusBarScrim />
        {view ? (
          <SkyOverlay
            view={view}
            pointing={pointing}
            planes={summary.drawn}
            object={marks.object}
            bodies={summary.bodies}
            hint={summary.hint}
            selectedId={selected === null ? null : selectedKey}
            onSelect={select}
            onBackgroundPress={deselect}
            room={room}
          />
        ) : null}
      </CameraBackdrop>
      {identifying && view ? <IdentifyReticle view={view} /> : null}

      <ControlStack edge="top" limit={limits?.top ?? null} onHeight={setTopNeed}>
        <View
          pointerEvents="box-none"
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: spacing.md,
          }}
        >
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.sm,
              borderRadius: radius.md,
              backgroundColor: HUD_BACKGROUND,
            }}
          >
            <ThemedText variant="heading" accessibilityRole="header" style={{ color: PILL_TEXT }}>
              Sky view
            </ThemedText>
          </View>
          <Button
            label="Close"
            variant="secondary"
            accessibilityLabel="Close sky view"
            onPress={close}
          />
        </View>
        <PillText testID="sky-readout" text={readoutText(pointing)} />
        <PillText testID="sky-summary" text={summaryLine} liveRegion="polite" />
        <SkyNotes
          planesNote={marks.planesNote}
          bodyNotes={bodies.notes}
          objectNote={marks.objectNote}
          location={place.status}
          onRequestLocation={() => void place.request()}
          camera={camera.state}
          onRequestCamera={() => void camera.request()}
          calibration={sensorsOn && (attitude.headingAccuracy === 'poor' || !attitude.trueNorth)}
        />
        {alertId !== null ? (
          <View style={{ alignSelf: 'flex-start' }}>
            <Button
              label="Where is the object"
              variant="secondary"
              accessibilityLabel="Where is the object"
              onPress={speakObject}
            />
          </View>
        ) : null}
      </ControlStack>

      {/* Between the two stacks, in the safe area, resting on the bottom one. Read after the top
          stack and before the controls, as it is seen. */}
      {identifying ? (
        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            top: topHeight + spacing.md,
            bottom: bottomHeight + spacing.md,
            left: 0,
            right: 0,
            paddingLeft: insets.left + spacing.lg,
            paddingRight: insets.right + spacing.lg,
            justifyContent: 'flex-end',
          }}
        >
          <Identify
            marks={everyMark}
            pointing={pointing}
            active={active}
            onSelect={select}
            onLayout={onPanelLayout}
          />
        </View>
      ) : null}

      {/* A newly selected mark's details open at the top of the bottom band, so it scrolls there. */}
      <ControlStack
        edge="bottom"
        limit={limits?.bottom ?? null}
        startKey={selectedKey}
        onHeight={setBottomNeed}
      >
        {selected === null ? null : (
          <MarkDetails mark={selected} closestRangeM={marks.closestRangeM} onClose={deselect} />
        )}
        {screenReader && !sensorsOn ? <LookButtons onLook={lookBy} /> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          <Button
            label="Passes"
            variant="secondary"
            accessibilityLabel="Satellite passes"
            onPress={() => router.push('/sky-passes')}
          />
          <Button
            label="Identify"
            variant={identifying ? 'primary' : 'secondary'}
            accessibilityLabel="Identify a light"
            accessibilityState={{ selected: identifying }}
            onPress={() => setIdentifying((on) => !on)}
          />
        </View>
        <SensorsCard on={sensorsOn} missing={missing} onChange={toggleSensors} />
      </ControlStack>
    </View>
  );
}
