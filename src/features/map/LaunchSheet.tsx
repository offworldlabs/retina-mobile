import type { ReactNode } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import type { SkyLaunch } from '@/api';
import { ThemedText } from '@/components';
import { distanceText } from '@/features/sky/format';
import type { LaunchPad } from '@/features/sky/launches/launchMarks';
import { launchStatusText, launchTimeText } from '@/features/sky/launches/launchTime';
import { useTheme } from '@/theme';

// The card grows with its list up to this share of the window, then the list scrolls, so the
// controls at the top of the map stay in reach at every text size.
const MAX_CARD_SHARE = 0.6;

function LaunchRow({ launch, first }: { launch: SkyLaunch; first: boolean }) {
  const { colors, spacing } = useTheme();
  const rocket = launch.rocket?.trim();
  return (
    // One element for a screen reader, read in the order shown.
    <View
      testID={`map-launch-${launch.id}`}
      accessible
      style={{
        gap: spacing.xs,
        paddingTop: first ? 0 : spacing.lg,
        borderTopWidth: first ? 0 : 1,
        borderTopColor: colors.border,
      }}
    >
      <ThemedText variant="heading">{launch.name}</ThemedText>
      {/* Only as exact as Launch Library 2 knows it: a clock time for a launch known to the
          minute, "around" its time for one known to the hour, otherwise the day, week, month,
          quarter, half or year in words. */}
      <ThemedText variant="body">{launchTimeText(launch)}</ThemedText>
      <ThemedText variant="body" color="secondary">
        {launchStatusText(launch.status)}
      </ThemedText>
      {rocket ? (
        <ThemedText variant="body" color="secondary">
          Rocket: {rocket}
        </ThemedText>
      ) : null}
    </View>
  );
}

export type LaunchSheetProps = {
  /** Null for no card. */
  pad: LaunchPad | null;
  onClose: () => void;
  /** Shown at the bottom of the card, under a hairline. */
  footer?: ReactNode;
};

/**
 * A launch pad's card, laid out as the satellite's: the pad's name, where it is and how far from
 * the phone, then each launch listed from it, soonest first, with its time, status and rocket.
 * Every line wraps, whatever the text size; a list taller than the card scrolls under the name.
 */
export function LaunchSheet({ pad, onClose, footer }: LaunchSheetProps) {
  const { colors, spacing, radius } = useTheme();
  const { height } = useWindowDimensions();
  if (pad === null) return null;
  const where = pad.locationName?.trim();
  const away = `${distanceText(pad.distanceKm * 1000)} away`;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg }}
    >
      <View
        testID="map-launch-sheet"
        accessibilityLabel="Launch pad details"
        accessibilityViewIsModal={false}
        style={{
          maxHeight: Math.round(height * MAX_CARD_SHARE),
          gap: spacing.lg,
          padding: spacing.xl,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.bgCard,
          shadowColor: colors.shadow,
          shadowOpacity: 1,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 6,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.lg }}>
          <ThemedText variant="title" style={{ flex: 1 }}>
            {pad.name}
          </ThemedText>
          <Pressable
            testID="map-launch-close"
            accessibilityRole="button"
            accessibilityLabel="Close"
            hitSlop={spacing.xl}
            onPress={onClose}
          >
            <ThemedText variant="figure" color="secondary">
              ×
            </ThemedText>
          </Pressable>
        </View>
        <ScrollView
          style={{ flexShrink: 1, flexGrow: 0 }}
          contentContainerStyle={{ gap: spacing.lg }}
        >
          <ThemedText variant="body" color="secondary">
            {where ? `${where} (${away})` : away}
          </ThemedText>
          {pad.launches.map((launch, i) => (
            <LaunchRow key={launch.id} launch={launch} first={i === 0} />
          ))}
        </ScrollView>
        {footer && (
          <View
            style={{
              borderTopWidth: 1,
              borderTopColor: colors.border,
              paddingTop: spacing.sm,
            }}
          >
            {footer}
          </View>
        )}
      </View>
    </View>
  );
}
