import { Pressable } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

/** The row on My nodes that opens the notification settings. */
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
      <ThemedText variant="heading" color="secondary" accessibilityElementsHidden>
        ›
      </ThemedText>
    </Pressable>
  );
}
