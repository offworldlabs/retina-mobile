import { useSyncExternalStore, type ReactNode } from 'react';
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';

import type { SkyBalloon } from '@/api';
import { ThemedText } from '@/components';
import {
  balloonClimbText,
  balloonHeightText,
  reportAgeText,
} from '@/features/sky/balloons/balloonText';
import { useTheme } from '@/theme';

// The card grows up to this share of the window, then its lines scroll under the serial and Close.
const MAX_CARD_SHARE = 0.6;

// The age of the last report is written in whole minutes; the card looks at the clock this often
// while it is open, so the line moves on within this long of each minute.
const AGE_LOOK_MS = 5000;

function followClock(onLook: () => void): () => void {
  const timer = setInterval(onLook, AGE_LOOK_MS);
  return () => clearInterval(timer);
}

// No timer while no card is open.
const holdClock = () => () => {};

/** The age of a report now, read by React itself so it is never a reading kept from an old render. */
const ageNow = (time: string) => reportAgeText(time, new Date());

/**
 * How long ago `time` was reported, renewed while `time` is given. The age is the value React
 * compares, so it renders again only when the words change.
 */
function useReportAge(time: string | null): string | null {
  return useSyncExternalStore(time === null ? holdClock : followClock, () =>
    time === null ? null : ageNow(time),
  );
}

export type BalloonSheetProps = {
  /** Null for no card. */
  balloon: SkyBalloon | null;
  /** The credit the answer with the balloons asks to show, word for word. */
  attribution: string | null;
  onClose: () => void;
  /** Shown at the bottom of the card, under a hairline. */
  footer?: ReactNode;
};

/**
 * A weather balloon's card, laid out as the satellite's: its serial, what it is, its height above
 * sea level, whether it is rising or falling, how long ago it last reported, and the data's
 * credit. Every line wraps, whatever the text size; lines that outgrow the card scroll under the
 * serial and Close.
 */
export function BalloonSheet({ balloon, attribution, onClose, footer }: BalloonSheetProps) {
  const { colors, spacing, radius } = useTheme();
  const { height } = useWindowDimensions();
  const age = useReportAge(balloon?.time ?? null);
  if (balloon === null) return null;
  const kind = balloon.type?.trim();
  return (
    <View
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.lg }}
    >
      <View
        testID="map-balloon-sheet"
        accessibilityLabel="Weather balloon details"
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
            {balloon.serial}
          </ThemedText>
          <Pressable
            testID="map-balloon-close"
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
        {/* Keyed by the serial: another balloon's lines start at the top, while new reports of the
            same balloon keep the place the lines were scrolled to. */}
        <ScrollView
          key={balloon.serial}
          style={{ flexShrink: 1, flexGrow: 0 }}
          contentContainerStyle={{ gap: spacing.md }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            {/* The ring as the map draws it; the line beside it says what it is in words. */}
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={{
                width: spacing.lg,
                height: spacing.lg,
                borderRadius: spacing.lg / 2,
                borderWidth: 2,
                borderColor: colors.textPrimary,
                backgroundColor: colors.bgCard,
              }}
            />
            <ThemedText variant="body" style={{ flexShrink: 1 }}>
              {kind ? `Weather balloon, ${kind}` : 'Weather balloon'}
            </ThemedText>
          </View>
          <ThemedText variant="body">
            Height above sea level: {balloonHeightText(balloon.alt_m)}
          </ThemedText>
          <ThemedText variant="body">
            Vertical speed: {balloonClimbText(balloon.vel_v_ms)}
          </ThemedText>
          <ThemedText variant="body">Last report: {age}</ThemedText>
          {attribution ? (
            <ThemedText testID="map-balloon-attribution" variant="caption" color="secondary">
              {attribution}
            </ThemedText>
          ) : null}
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
