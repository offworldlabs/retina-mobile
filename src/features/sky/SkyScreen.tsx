import { useIsFocused, useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Switch,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button, ThemedText } from '@/components';
import { useAppActive } from '@/features/map/useLiveAircraft';
import { useTheme } from '@/theme';

import { type Room } from './arrowAnchor';
import { CameraBackdrop } from './CameraBackdrop';
import { objectSpeech, readoutText, summaryText } from './format';
import { viewportOf } from './geometry';
import { MarkDetails } from './MarkDetails';
import { markKey, PILL_BACKGROUND, PILL_TEXT } from './MarkView';
import { SkyNotes } from './SkyNotes';
import { SkyOverlay } from './SkyOverlay';
import { StatusBarScrim } from './StatusBarScrim';
import type { SkyMark } from './types';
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
/** Between the arrow's centre and whatever it must clear: the controls, the notes, the edges. */
const ARROW_CLEARANCE = 48;
/** How far the arrow's text pill starts below its centre. */
const ARROW_TEXT_OFFSET = 24;
const SUMMARY_INTERVAL_MS = 5_000;
const SENSORS_LABEL = 'Use motion sensors';
const NO_VIEW: ViewSummary = {
  planesInView: 0,
  drawn: [],
  satellitesInView: 0,
  bodies: [],
  objectInView: false,
  hint: null,
};
/** How far one press of a look button turns the manual view. */
const LOOK_STEP = 15;
const LOOKS = [
  { label: 'Look left', azimuth: -LOOK_STEP, elevation: 0 },
  { label: 'Look right', azimuth: LOOK_STEP, elevation: 0 },
  { label: 'Look up', azimuth: 0, elevation: LOOK_STEP },
  { label: 'Look down', azimuth: 0, elevation: -LOOK_STEP },
] as const;

/**
 * The value, passed on at once when nothing was passed on in the last 5 s, otherwise once 5 s
 * have passed since the last one. Nothing is pending while inactive or after unmount.
 */
function useThrottled<T>(value: T, active: boolean): T {
  const [shown, setShown] = useState(value);
  const shownAt = useRef<number | null>(null);

  useEffect(() => {
    if (!active || value === shown) return;
    const show = () => {
      shownAt.current = Date.now();
      setShown(value);
    };
    const wait = shownAt.current === null ? 0 : shownAt.current + SUMMARY_INTERVAL_MS - Date.now();
    if (wait <= 0) {
      show();
      return;
    }
    const timer = setTimeout(show, wait);
    return () => clearTimeout(timer);
  }, [value, shown, active]);

  return shown;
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
        backgroundColor: PILL_BACKGROUND,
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
 * The sky view: the camera, the aircraft, the alerted object and the visible satellites labelled
 * over it, and controls.
 */
export function SkyScreen({ alertId }: SkyScreenProps) {
  const router = useRouter();
  const { spacing, radius } = useTheme();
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
  const [topHeight, setTopHeight] = useState(0);
  const [bottomHeight, setBottomHeight] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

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
  );

  const everyMark: SkyMark[] = [
    ...(marks.object ? [marks.object] : []),
    ...marks.planes,
    ...bodies.marks,
  ];
  const selected =
    selectedKey === null ? null : (everyMark.find((mark) => markKey(mark) === selectedKey) ?? null);
  const select = useCallback((mark: SkyMark) => setSelectedKey(markKey(mark)), []);
  const deselect = useCallback(() => setSelectedKey(null), []);

  // The arrow's text hangs below its chevron, so the bottom needs the text's height (two lines at
  // the scaled font size) as well; the other edges only need the chevron's.
  const { fontScale } = useWindowDimensions();
  const arrowTextHeight = Math.ceil(2 * 14 * 1.25 * Math.min(fontScale, 1.6) + 12);
  // The stacks' padding already holds the top and bottom insets, so their heights include them.
  const room: Room = {
    top: topHeight + ARROW_CLEARANCE,
    bottom: bottomHeight + ARROW_TEXT_OFFSET + arrowTextHeight + 8,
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

      <View
        pointerEvents="box-none"
        onLayout={(event) => setTopHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          paddingTop: insets.top + spacing.lg,
          paddingLeft: insets.left + spacing.lg,
          paddingRight: insets.right + spacing.lg,
          gap: spacing.md,
        }}
      >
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
              backgroundColor: PILL_BACKGROUND,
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
      </View>

      <View
        pointerEvents="box-none"
        onLayout={(event) => setBottomHeight(event.nativeEvent.layout.height)}
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          paddingBottom: insets.bottom + spacing.lg,
          paddingLeft: insets.left + spacing.lg,
          paddingRight: insets.right + spacing.lg,
          gap: spacing.md,
        }}
      >
        {selected === null ? null : (
          <MarkDetails mark={selected} closestRangeM={marks.closestRangeM} onClose={deselect} />
        )}
        {screenReader && !sensorsOn ? <LookButtons onLook={lookBy} /> : null}
        <View style={{ alignSelf: 'flex-start' }}>
          <Button
            label="Passes"
            variant="secondary"
            accessibilityLabel="Satellite passes"
            onPress={() => router.push('/sky-passes')}
          />
        </View>
        <SensorsCard on={sensorsOn} missing={missing} onChange={toggleSensors} />
      </View>
    </View>
  );
}
