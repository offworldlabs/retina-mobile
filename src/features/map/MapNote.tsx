import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

// Capped as the status chip is: at the accessibility sizes a banner at full size would cover the
// map, the controls on it included.
const NOTE_MAX_FONT_SCALE = 2;

/** A short line over the map, in the look of a network notice. */
export function MapNote({ text }: { text: string }) {
  const { colors, spacing, radius } = useTheme();
  // A live region reads out on Android only; iOS is told.
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityLiveRegion="polite"
      style={{
        padding: spacing.lg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
        shadowColor: colors.shadow,
        shadowOpacity: 1,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 2 },
        elevation: 3,
      }}
    >
      <ThemedText variant="label" maxFontSizeMultiplier={NOTE_MAX_FONT_SCALE}>
        {text}
      </ThemedText>
    </View>
  );
}
