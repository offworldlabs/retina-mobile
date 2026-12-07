import { useQuery } from '@tanstack/react-query';
import { Pressable, View } from 'react-native';

import { alertSettingsQuery } from '@/api/anomalyAlerts';
import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { alertsViewOf, summaryOf } from './model';

/**
 * The row on the Account tab that opens the anomaly alert settings, with the current state under
 * the title. The summary stays empty while the settings load or when they could not be read. When
 * the text and the chevron do not fit on one line (large text sizes), the chevron moves to the end
 * of the next line.
 */
export function AlertsEntry({ email, onPress }: { email: string; onPress: () => void }) {
  const { colors, spacing, radius } = useTheme();
  const { data } = useQuery(alertSettingsQuery(email));
  const summary = summaryOf(alertsViewOf(data, 'unknown'));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Anomaly alerts"
      accessibilityValue={summary ? { text: summary } : undefined}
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
      <View style={{ flexShrink: 1 }}>
        <ThemedText variant="heading">Anomaly alerts</ThemedText>
        {summary ? <ThemedText color="secondary">{summary}</ThemedText> : null}
      </View>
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
