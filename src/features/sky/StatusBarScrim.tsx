import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// The dark sky's colour, so the band cannot be seen over the dark sky. At this strength white
// text over a white camera image keeps a contrast above 4.5:1.
const SHADE = 'rgba(5, 11, 24, 0.6)';
const CLEAR = 'rgba(5, 11, 24, 0)';

/**
 * A dark band behind the status bar, so its white clock and icons read over a bright camera
 * image. It keeps its full strength over the icons and fades out at its lower edge. It takes no
 * touches and a screen reader skips it.
 */
export function StatusBarScrim() {
  const { top } = useSafeAreaInsets();
  if (top <= 0) return null;
  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: top,
        backgroundImage: `linear-gradient(to bottom, ${SHADE} 0%, ${SHADE} 70%, ${CLEAR} 100%)`,
      }}
    />
  );
}
