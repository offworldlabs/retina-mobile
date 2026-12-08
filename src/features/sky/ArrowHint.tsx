import { Text, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';

export type ArrowHintViewProps = {
  angle: number;
  text: string;
  x: number;
  y: number;
  bounds: { width: number; height: number };
};

const CHEVRON = 40;
const MAX_WIDTH = 240;
const MARGIN = 8;

// The arrow sits over the camera image, so it keeps its own dark pill and white text in both
// colour schemes instead of the theme colours.
export function ArrowHintView({ angle, text, x, y, bounds }: ArrowHintViewProps) {
  const width = Math.max(0, Math.min(MAX_WIDTH, bounds.width - 2 * MARGIN));
  const left = Math.max(MARGIN, Math.min(x - width / 2, bounds.width - width - MARGIN));
  return (
    <View
      testID="sky-arrow"
      accessible
      accessibilityRole="text"
      accessibilityLabel={text}
      pointerEvents="none"
      style={{ position: 'absolute', left, top: y - CHEVRON / 2, width }}
    >
      <Svg
        width={CHEVRON}
        height={CHEVRON}
        viewBox="0 0 40 40"
        style={{
          position: 'absolute',
          left: x - left - CHEVRON / 2,
          top: 0,
          transform: [{ rotate: `${angle}deg` }],
        }}
      >
        <Polygon
          points="20,3 36,35 20,27 4,35"
          fill="#ffffff"
          stroke="rgba(5, 11, 24, 0.72)"
          strokeWidth={2}
          strokeLinejoin="round"
        />
      </Svg>
      <View
        style={{
          marginTop: CHEVRON + 4,
          alignSelf: 'center',
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 8,
          backgroundColor: 'rgba(5, 11, 24, 0.72)',
        }}
      >
        <Text
          maxFontSizeMultiplier={1.6}
          style={{ color: '#ffffff', fontSize: 14, fontWeight: '600', textAlign: 'center' }}
        >
          {text}
        </Text>
      </View>
    </View>
  );
}
