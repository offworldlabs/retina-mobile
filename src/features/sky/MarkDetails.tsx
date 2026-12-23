import { View } from 'react-native';

import { Button, ThemedText } from '@/components';
import { useTheme } from '@/theme';
import { detailRows, detailTitle } from './format';
import type { SkyMark } from './types';

export type MarkDetailsProps = { mark: SkyMark; closestRangeM: number | null; onClose: () => void };

export function MarkDetails({ mark, closestRangeM, onClose }: MarkDetailsProps) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      testID="sky-details"
      style={{
        gap: spacing.md,
        padding: spacing.lg,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      <ThemedText variant="heading" accessibilityRole="header">
        {detailTitle(mark)}
      </ThemedText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.xl }}>
        {detailRows(mark, closestRangeM).map((row) => (
          <ThemedText key={row.label} variant="body" color="secondary">
            {`${row.label}: ${row.value}`}
          </ThemedText>
        ))}
      </View>
      <Button
        label="Close details"
        variant="secondary"
        accessibilityLabel="Close details"
        onPress={onClose}
      />
    </View>
  );
}
