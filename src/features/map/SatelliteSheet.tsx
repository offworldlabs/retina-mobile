import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme, type Palette } from '@/theme';

import type { SatelliteProps } from './skyLayers';

/** The selected satellite at the map's latest step, with its height above the ground in km. */
export type SatelliteCard = SatelliteProps & { heightKm: number | null };

export type SatelliteSheetProps = {
  /** Null for no card. */
  satellite: SatelliteCard | null;
  onClose: () => void;
  /** Shown at the bottom of the card, under a hairline. */
  footer?: ReactNode;
};

/**
 * The colour of a satellite's dot on the map and on its card: bright while it can be seen from the
 * phone's place, muted when it cannot or that is unknown.
 */
export function satelliteColor(colors: Palette, visible: boolean | null): string {
  return visible === true ? colors.warning : colors.textSecondary;
}

function visibilityLine(visible: boolean | null): string {
  if (visible === null) return 'Visibility needs your location';
  return visible ? 'Visible from your place now' : 'Not visible from your place now';
}

/**
 * A satellite's card, laid out as the node's: its name, whether it can be seen from the phone's
 * place now, and its height above the ground, all following the map's steps. Every line wraps,
 * whatever the text size.
 */
export function SatelliteSheet({ satellite, onClose, footer }: SatelliteSheetProps) {
  const { colors, spacing, radius } = useTheme();
  if (satellite === null) return null;
  const { name, visible, heightKm } = satellite;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg }}
    >
      <View
        accessibilityLabel="Satellite details"
        accessibilityViewIsModal={false}
        style={{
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
            {name}
          </ThemedText>
          <Pressable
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
        <View style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            {/* The dot as the map draws it; the line beside it says the same in words. */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                width: spacing.md,
                height: spacing.md,
                borderRadius: spacing.md / 2,
                backgroundColor: satelliteColor(colors, visible),
              }}
            />
            {/* Read out when it changes, as the satellite rises, sets or leaves the sunlight; the
                height changes every step and is left out of it. */}
            <ThemedText variant="body" accessibilityLiveRegion="polite" style={{ flexShrink: 1 }}>
              {visibilityLine(visible)}
            </ThemedText>
          </View>
          {heightKm !== null && (
            <ThemedText variant="body">
              Height above the ground: {Math.round(heightKm)} km
            </ThemedText>
          )}
        </View>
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
