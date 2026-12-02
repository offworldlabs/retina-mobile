import type { ReactNode } from 'react';
import { View } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

export type CardProps = {
  title: string;
  /**
   * Shown at the right of the title, such as a button for the whole card, or under it when the
   * two do not fit on one line.
   */
  action?: ReactNode;
  children?: ReactNode;
};

/** A titled card of the account screens. */
export function Card({ title, action, children }: CardProps) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      style={{
        padding: spacing.xl,
        gap: spacing.md,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      {/* The title takes the space the action leaves; at large text sizes, where both do not
          fit, the action wraps onto its own line instead of squeezing the title. */}
      <View
        style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.md }}
      >
        <ThemedText
          variant="heading"
          accessibilityRole="header"
          style={{ flexGrow: 1, flexShrink: 1 }}
        >
          {title}
        </ThemedText>
        {action}
      </View>
      {children}
    </View>
  );
}
