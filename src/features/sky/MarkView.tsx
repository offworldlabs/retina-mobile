import { Pressable, View } from 'react-native';

import { ThemedText } from '@/components';

import type { BodyCategory } from './bodies';
import { markLabel, objectCaption, planeCaption, planeName } from './format';
import { unknownMark, type SkyMark } from './types';

// The marks sit over the camera image, which is bright in light mode too, so they keep their own
// dark pills and white text in both colour schemes instead of the theme colours.
export const PILL_BACKGROUND = 'rgba(5, 11, 24, 0.72)';
export const PILL_TEXT = '#ffffff';
const OBJECT_COLOR = '#fbbf24';
// Cyan, apart from the white planes and the amber object: 13.6:1 against the #050B18 canvas.
const SATELLITE_COLOR = '#67e8f9';
// The Moon, planets and stars are shown only once the sky is dark, so their contrast is taken
// against the #050B18 canvas, and the figure in brackets is the CIEDE2000 difference from the
// nearest other mark colour.
// Pale moonlight yellow, 18.3:1 (white plane 17.4, amber object 21.3).
const MOON_COLOR = '#fef9c3';
// Warm coral, 9.8:1 (amber object 26.3), kept clear of the object's amber.
const PLANET_COLOR = '#ff9e7a';
// Blue-white, 16.0:1 (white plane 11.1); the size tells a star from a plane.
const STAR_COLOR = '#e0e7ff';
// Light green for a weather balloon, 14.0:1, clear of the cyan satellite and the amber object.
const BALLOON_COLOR = '#86efac';
// Light magenta for a rocket launch, 11.2:1, apart from the coral planet and the blue-white star.
const LAUNCH_COLOR = '#f0abfc';
const RING_FILL = 'rgba(5, 11, 24, 0.35)';

/** The smallest touch target, centred on the mark's point. */
const HIT = 44;
// Even sizes, so the ring's centre falls exactly on the middle of the hit target.
const PLANE_RING = 14;
const OBJECT_RING = 22;

type MarkerShape = { size: number; border: number; color: string; diamond: boolean };

// A satellite is a diamond, so it reads apart from the round plane and object rings by shape as
// well as colour; its 12-point side spans 17 points corner to corner. The Moon is the largest body
// ring and still smaller than the object's, a planet is between, and a star is the smallest ring,
// so a sky full of stars stays behind the rest. A balloon is a planet-sized ring in its own green,
// and a launch is a larger ring in magenta, so it stands out from the other bodies.
const BODY_MARKERS: Record<BodyCategory, MarkerShape> = {
  satellite: { size: 12, border: 2, color: SATELLITE_COLOR, diamond: true },
  moon: { size: 18, border: 3, color: MOON_COLOR, diamond: false },
  planet: { size: 12, border: 2, color: PLANET_COLOR, diamond: false },
  star: { size: 8, border: 2, color: STAR_COLOR, diamond: false },
  balloon: { size: 12, border: 2, color: BALLOON_COLOR, diamond: false },
  launch: { size: 14, border: 3, color: LAUNCH_COLOR, diamond: false },
};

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
  switch (mark.kind) {
    case 'plane':
      return [planeName(mark), planeCaption(mark)];
    case 'object': {
      const caption = objectCaption(mark);
      return caption === null ? ['Alerted object'] : ['Alerted object', caption];
    }
    case 'body':
      return [mark.name, mark.caption];
    default:
      return unknownMark(mark);
  }
}

/**
 * The marker's test id and look: a white ring for a plane, a wider amber one for the object, and
 * a cyan diamond for a satellite.
 */
function markerOf(mark: SkyMark): MarkerShape & { testID: string } {
  switch (mark.kind) {
    case 'plane':
      return {
        testID: `sky-plane-${mark.id}`,
        size: PLANE_RING,
        border: 2,
        color: PILL_TEXT,
        diamond: false,
      };
    case 'object':
      return {
        testID: 'sky-object',
        size: OBJECT_RING,
        border: 3,
        color: OBJECT_COLOR,
        diamond: false,
      };
    case 'body':
      return { testID: `sky-body-${mark.id}`, ...BODY_MARKERS[mark.category] };
    default:
      return unknownMark(mark);
  }
}

function labelTestId(mark: SkyMark): string {
  switch (mark.kind) {
    case 'plane':
      return `sky-label-plane-${mark.id}`;
    case 'object':
      return 'sky-label-object';
    case 'body':
      return `sky-label-body-${mark.id}`;
    default:
      return unknownMark(mark);
  }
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

/** The mark's accessible element: a 44 x 44 target with the marker centred on the point (x, y). */
export function MarkMarker({ mark, x, y, selected, onSelect }: MarkerProps) {
  const { testID, size, border, color, diamond } = markerOf(mark);
  return (
    <Pressable
      testID={testID}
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
          borderRadius: diamond ? 2 : size / 2,
          borderWidth: border + (selected ? 2 : 0),
          borderColor: color,
          backgroundColor: RING_FILL,
          ...(diamond ? { transform: [{ rotate: '45deg' }] } : null),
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
      testID={labelTestId(mark)}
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
