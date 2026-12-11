import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';

import { arrowAnchor, type Room } from './arrowAnchor';
import { ArrowHintView } from './ArrowHint';
import type { BodyCategory, BodyMark } from './bodies';
import { declutter, type LabelBox } from './declutter';
import { cardinalMarks, horizonLine, project, type ArrowHint } from './geometry';
import { labelSize, markKey, MarkLabel, MarkMarker, PILL_TEXT } from './MarkView';
import {
  unknownMark,
  type CameraPointing,
  type ObjectMark,
  type PlaneMark,
  type ScreenPoint,
  type SkyDirection,
  type SkyMark,
  type Viewport,
} from './types';

export type SkyOverlayProps = {
  view: Viewport;
  pointing: CameraPointing;
  planes: PlaneMark[];
  object: ObjectMark | null;
  /** The bodies to draw, each category's marks in their label order (brightest first). */
  bodies: readonly BodyMark[];
  hint: ArrowHint | null;
  selectedId: string | null;
  onSelect: (mark: SkyMark) => void;
  onBackgroundPress: () => void;
  room: Room;
};

// Over the camera image, as the mark pills: fixed colours, not theme colours.
const PATH_COLOR = '#fbbf24';
const LABEL_SHADOW = 'rgba(5, 11, 24, 0.8)';
/** The text box starts this far right of the marker's point. */
const LABEL_GAP = 16;
// Label priorities: each kind has its base and its marks take the band just below it, (base - 1,
// base], in their order, so the alerted object's text outranks every plane's, and every plane's
// outranks every body's.
const OBJECT_PRIORITY = 100;
const PLANE_PRIORITY = 50;
const BODY_PRIORITY: Record<BodyCategory, number> = {
  satellite: 45,
  balloon: 44,
  launch: 43,
  moon: 40,
  planet: 40,
  star: 30,
};

const decorative = {
  pointerEvents: 'none',
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

type Placed = {
  mark: SkyMark;
  key: string;
  x: number;
  y: number;
  label: { x: number; y: number; width: number; height: number; shown: boolean };
};

/** The label priority of the mark at `place` (from 0) among the `count` marks of its kind. */
function priorityOf(mark: SkyMark, place: number, count: number): number {
  switch (mark.kind) {
    case 'object':
      return OBJECT_PRIORITY;
    case 'plane':
      return PLANE_PRIORITY - place / count;
    case 'body':
      return BODY_PRIORITY[mark.category] - place / count;
    default:
      return unknownMark(mark);
  }
}

/** The bodies split by category, in the order given, each category where it first appears. */
function byCategory(bodies: readonly BodyMark[]): BodyMark[][] {
  const groups = new Map<BodyCategory, BodyMark[]>();
  for (const body of bodies) {
    const group = groups.get(body.category);
    if (group === undefined) groups.set(body.category, [body]);
    else group.push(body);
  }
  return [...groups.values()];
}

/** Marks whose point is on screen, each with its text box placed so no two boxes overlap. */
function placeMarks(
  view: Viewport,
  pointing: CameraPointing,
  planes: PlaneMark[],
  object: ObjectMark | null,
  bodies: readonly BodyMark[],
  fontScale: number,
): Placed[] {
  // Drawn in this order: the bodies under the planes, so a plane takes the tap where it overlaps a
  // body, and the object last, so its marker is on top and takes the tap where a plane overlaps
  // it. The text boxes are placed by priority, not by this order.
  const groups: SkyMark[][] = [...byCategory(bodies), planes, object === null ? [] : [object]];
  const entries = groups.flatMap((group) =>
    group.map((mark, place) => ({ mark, priority: priorityOf(mark, place, group.length) })),
  );

  const drawn = entries.flatMap(({ mark, priority }) => {
    const point = project(mark, pointing, view);
    return point.inView ? [{ mark, priority, point, size: labelSize(mark, fontScale) }] : [];
  });
  // Only these boxes move; the marker stays on its point.
  const boxes: LabelBox[] = drawn.map(({ mark, priority, point, size }) => ({
    id: markKey(mark),
    x: point.x + LABEL_GAP,
    y: point.y - size.height / 2,
    width: size.width,
    height: size.height,
    priority,
  }));
  const placed = declutter(boxes, { width: view.width, height: view.height });
  return drawn.map(({ mark, point, size }, index) => ({
    mark,
    key: markKey(mark),
    x: point.x,
    y: point.y,
    label: { ...size, x: placed[index].x, y: placed[index].y, shown: placed[index].shown },
  }));
}

/** Runs of consecutive on-screen points of the path; a point off screen or behind ends a run. */
function visibleRuns(path: SkyDirection[], pointing: CameraPointing, view: Viewport) {
  const runs: ScreenPoint[][] = [];
  let run: ScreenPoint[] = [];
  const close = () => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  for (const direction of path) {
    const point = project(direction, pointing, view);
    if (point.inView) run.push(point);
    else close();
  }
  close();
  return runs;
}

/**
 * The sky drawn over the backdrop: the horizon and compass letters, the object's path ahead, the
 * marks of the planes, the object and the bodies with their text boxes, and the arrow towards an
 * object out of view.
 */
export function SkyOverlay({
  view,
  pointing,
  planes,
  object,
  bodies,
  hint,
  selectedId,
  onSelect,
  onBackgroundPress,
  room,
}: SkyOverlayProps) {
  const { fontScale } = useWindowDimensions();
  const scene = useMemo(() => {
    if (view.width <= 0 || view.height <= 0) return null;
    return {
      marks: placeMarks(view, pointing, planes, object, bodies, fontScale),
      horizon: horizonLine(pointing, view),
      cardinals: cardinalMarks(pointing, view),
      runs: object === null ? [] : visibleRuns(object.path, pointing, view),
    };
  }, [view, pointing, planes, object, bodies, fontScale]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {scene === null ? null : (
        <>
          <Pressable
            accessible={false}
            importantForAccessibility="no"
            onPress={onBackgroundPress}
            style={StyleSheet.absoluteFill}
          />
          <Svg
            width={view.width}
            height={view.height}
            style={StyleSheet.absoluteFill}
            {...decorative}
          >
            {scene.horizon === null ? null : (
              <Line
                testID="sky-horizon"
                x1={scene.horizon.from.x}
                y1={scene.horizon.from.y}
                x2={scene.horizon.to.x}
                y2={scene.horizon.to.y}
                stroke={PILL_TEXT}
                strokeOpacity={0.6}
                strokeWidth={1}
              />
            )}
            {scene.runs.map((run, index) => (
              <Polyline
                key={index}
                points={run.map((point) => `${point.x},${point.y}`).join(' ')}
                fill="none"
                stroke={PATH_COLOR}
                strokeWidth={3}
                strokeDasharray="1 8"
                strokeLinecap="round"
              />
            ))}
          </Svg>
          {scene.cardinals.map(({ label, point }) => (
            <View
              key={label}
              {...decorative}
              style={{
                position: 'absolute',
                left: point.x - 16,
                top: point.y - 10,
                width: 32,
                height: 20,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                maxFontSizeMultiplier={1.6}
                style={{
                  color: PILL_TEXT,
                  fontSize: 12,
                  textShadowColor: LABEL_SHADOW,
                  textShadowRadius: 3,
                }}
              >
                {label}
              </Text>
            </View>
          ))}
          {scene.marks.map(({ mark, key, label }) =>
            label.shown ? (
              <MarkLabel
                key={key}
                mark={mark}
                x={label.x}
                y={label.y}
                width={label.width}
                height={label.height}
                onSelect={onSelect}
              />
            ) : null,
          )}
          {scene.marks.map(({ mark, key, x, y }) => (
            <MarkMarker
              key={key}
              mark={mark}
              x={x}
              y={y}
              selected={key === selectedId}
              onSelect={onSelect}
            />
          ))}
          {hint !== null && object !== null ? (
            <ArrowHintView
              angle={hint.angle}
              text={hint.text}
              {...arrowAnchor(hint.angle, view, room)}
              bounds={{ width: view.width, height: view.height }}
            />
          ) : null}
        </>
      )}
    </View>
  );
}
