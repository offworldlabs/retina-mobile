import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Line, Polyline } from 'react-native-svg';

import { arrowAnchor, type Room } from './arrowAnchor';
import { ArrowHintView } from './ArrowHint';
import { declutter, type LabelBox } from './declutter';
import { cardinalMarks, horizonLine, project, type ArrowHint } from './geometry';
import { labelSize, markKey, MarkLabel, MarkMarker, PILL_TEXT } from './MarkView';
import type {
  CameraPointing,
  ObjectMark,
  PlaneMark,
  ScreenPoint,
  SkyDirection,
  SkyMark,
  Viewport,
} from './types';

export type SkyOverlayProps = {
  view: Viewport;
  pointing: CameraPointing;
  planes: PlaneMark[];
  object: ObjectMark | null;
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
const OBJECT_PRIORITY = 100;
const PLANE_PRIORITY = 50;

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

/** Marks whose point is on screen, each with its text box placed so no two boxes overlap. */
function placeMarks(
  view: Viewport,
  pointing: CameraPointing,
  planes: PlaneMark[],
  object: ObjectMark | null,
  fontScale: number,
): Placed[] {
  const entries: { mark: SkyMark; priority: number }[] = planes.map((mark, index) => ({
    mark,
    priority: PLANE_PRIORITY - index,
  }));
  // Last, so its marker is drawn on top and takes the tap where a plane overlaps it; its text
  // still comes first because the priority decides that, not the order.
  if (object !== null) entries.push({ mark: object, priority: OBJECT_PRIORITY });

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
 * marks with their text boxes, and the arrow towards an object out of view.
 */
export function SkyOverlay({
  view,
  pointing,
  planes,
  object,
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
      marks: placeMarks(view, pointing, planes, object, fontScale),
      horizon: horizonLine(pointing, view),
      cardinals: cardinalMarks(pointing, view),
      runs: object === null ? [] : visibleRuns(object.path, pointing, view),
    };
  }, [view, pointing, planes, object, fontScale]);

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
