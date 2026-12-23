import { Pressable, View } from 'react-native';

import { ThemedText } from '@/components';

import { markLabel, objectCaption, planeCaption, planeName } from './format';
import type { SkyMark } from './types';

// The marks sit over the camera image, which is bright in light mode too, so they keep their own
// dark pills and white text in both colour schemes instead of the theme colours.
export const PILL_BACKGROUND = 'rgba(5, 11, 24, 0.72)';
export const PILL_TEXT = '#ffffff';
const OBJECT_COLOR = '#fbbf24';
const RING_FILL = 'rgba(5, 11, 24, 0.35)';

/** The smallest touch target, centred on the mark's point. */
const HIT = 44;
// Even sizes, so the ring's centre falls exactly on the middle of the hit target.
const PLANE_RING = 14;
const OBJECT_RING = 22;

// The text box next to the marker. Its drawn size is the estimate below, so the box that the
// declutter moves is the box that is drawn.
const FONT_SIZE = 12;
const LINE_HEIGHT = 16;
const PAD_X = 8;
const PAD_Y = 4;
const CHAR_WIDTH = 0.6;
const MAX_TEXT_SCALE = 1.6;

/** The same key for a mark in the overlay and on the screen: `${kind}:${id}`. */
export const markKey = (mark: SkyMark) => `${mark.kind}:${mark.id}`;

function labelLines(mark: SkyMark): string[] {
  if (mark.kind === 'plane') return [planeName(mark), planeCaption(mark)];
  const caption = objectCaption(mark);
  return caption === null ? ['Alerted object'] : ['Alerted object', caption];
}

/** The text box of a mark in points: characters times an average width, plus the padding. */
export function labelSize(mark: SkyMark, fontScale: number): { width: number; height: number } {
  const lines = labelLines(mark);
  const scale = Math.min(fontScale, MAX_TEXT_SCALE);
  const characters = Math.max(...lines.map((line) => line.length));
  return {
    width: Math.ceil(characters * CHAR_WIDTH * FONT_SIZE * scale + 2 * PAD_X),
    height: Math.ceil(lines.length * LINE_HEIGHT * scale + 2 * PAD_Y),
  };
}

type MarkerProps = {
  mark: SkyMark;
  x: number;
  y: number;
  selected: boolean;
  onSelect: (mark: SkyMark) => void;
};

/** The mark's accessible element: a 44 x 44 target with the ring centred on the point (x, y). */
export function MarkMarker({ mark, x, y, selected, onSelect }: MarkerProps) {
  const object = mark.kind === 'object';
  const size = object ? OBJECT_RING : PLANE_RING;
  const border = (object ? 3 : 2) + (selected ? 2 : 0);
  return (
    <Pressable
      testID={object ? 'sky-object' : `sky-plane-${mark.id}`}
      accessibilityRole="button"
      accessibilityLabel={markLabel(mark)}
      accessibilityState={{ selected }}
      onPress={() => onSelect(mark)}
      style={{
        position: 'absolute',
        left: x - HIT / 2,
        top: y - HIT / 2,
        width: HIT,
        height: HIT,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          borderWidth: border,
          borderColor: object ? OBJECT_COLOR : PILL_TEXT,
          backgroundColor: RING_FILL,
        }}
      />
    </Pressable>
  );
}

type LabelProps = {
  mark: SkyMark;
  x: number;
  y: number;
  width: number;
  height: number;
  onSelect: (mark: SkyMark) => void;
};

/** The text pill beside a marker, for touch only: the screen reader reads the marker instead. */
export function MarkLabel({ mark, x, y, width, height, onSelect }: LabelProps) {
  return (
    <Pressable
      testID={mark.kind === 'object' ? 'sky-label-object' : `sky-label-plane-${mark.id}`}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPress={() => onSelect(mark)}
      style={{
        position: 'absolute',
        left: x,
        top: y,
        width,
        height,
        paddingHorizontal: PAD_X,
        paddingVertical: PAD_Y,
        borderRadius: 6,
        backgroundColor: PILL_BACKGROUND,
      }}
    >
      {labelLines(mark).map((line, index) => (
        <ThemedText
          key={index}
          variant="caption"
          numberOfLines={1}
          maxFontSizeMultiplier={MAX_TEXT_SCALE}
          style={{ color: PILL_TEXT, fontSize: FONT_SIZE, lineHeight: LINE_HEIGHT }}
        >
          {line}
        </ThemedText>
      ))}
    </Pressable>
  );
}
