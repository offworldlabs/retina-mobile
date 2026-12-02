import { Pressable } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

/**
 * The row on My nodes that opens the notification settings. When the heading and the chevron do
 * not fit on one line (large text sizes), the chevron moves to the end of the next line.
 */
export function NotificationsEntry({ onPress }: { onPress: () => void }) {
  const { colors, spacing, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Notifications"
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: spacing.lg,
        paddingHorizontal: spacing.xl,
        paddingVertical: spacing.lg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? colors.bgCardHover : colors.bgCard,
      })}
    >
      <ThemedText variant="heading">Notifications</ThemedText>
      {/* The auto margin keeps the chevron at the end edge, also on a line of its own. */}
      <ThemedText
        variant="heading"
        color="secondary"
        accessibilityElementsHidden
        style={{ marginStart: 'auto' }}
      >
        ›
      </ThemedText>
    </Pressable>
  );
}
