import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/theme';

/**
 * Page-coloured band over the status bar area. A screen without a header draws edge to edge, so
 * this keeps scrolled content from showing under the clock and battery icons.
 */
export function StatusBarBackdrop() {
  const { colors } = useTheme();
  const { top } = useSafeAreaInsets();
  if (top <= 0) return null;
  return (
    <View
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: top,
        backgroundColor: colors.bgPrimary,
      }}
    />
  );
}
