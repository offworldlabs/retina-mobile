import { memo } from 'react';
import { Pressable, ScrollView, StyleSheet, View, type LayoutChangeEvent } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { detailTitle, markCaption } from '../format';
import { project } from '../geometry';
import { markKey } from '../MarkView';
import type { CameraPointing, SkyMark, Viewport } from '../types';
import { IDENTIFY_RADIUS_DEG, type IdentifyCandidate, type IdentifyKindLabel } from './rank';

/** What the panel says, and the screen reader hears, when no mark is near the centre. */
export const NOTHING_NEAR = 'Nothing near the centre of the view.';

/** One candidate as the panel lists it. */
export type IdentifyRow = {
  /** The mark's markKey, so a mark keeps its row, and its screen reader focus, across renewals. */
  key: string;
  /** Only its key is used on a press: the details sheet looks the current mark up by it. */
  mark: SkyMark;
  kindLabel: IdentifyKindLabel;
  name: string;
  caption: string | null;
  /** Whole degrees between the mark and the centre of the view. */
  degrees: number;
  /** The row's whole screen reader label, also what is announced while it is the top row. */
  label: string;
};

/** The rows for ranked candidates, in their order. A mark is named as its details sheet names it. */
export function identifyRows(candidates: readonly IdentifyCandidate[]): IdentifyRow[] {
  return candidates.map(({ mark, separationDeg, kindLabel }) => {
    const name = detailTitle(mark);
    const degrees = Math.round(separationDeg);
    const unit = degrees === 1 ? 'degree' : 'degrees';
    return {
      key: markKey(mark),
      mark,
      kindLabel,
      name,
      caption: markCaption(mark),
      degrees,
      label: `${kindLabel}, ${name}, ${degrees} ${unit} from the centre`,
    };
  });
}

/** Whether two lists show and say the same, whatever objects their marks are. */
export function sameRows(a: readonly IdentifyRow[], b: readonly IdentifyRow[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (row, index) =>
        row.key === b[index].key &&
        row.label === b[index].label &&
        row.caption === b[index].caption,
    )
  );
}

// Over the camera image, as the marks: fixed colours, white with a dark edge so the ring reads
// over a bright sky as well as a dark one.
const RING_COLOR = 'rgba(255, 255, 255, 0.85)';
const RING_EDGE = 'rgba(5, 11, 24, 0.55)';
const RING_WIDTH = 2;
const DOT = 4;
// Level and facing north: the ring's size does not depend on where the phone points.
const LEVEL: CameraPointing = { azimuth: 0, elevation: 0, roll: 0 };

/**
 * The ring around the centre of the view that holds what identify mode can name. Its radius is
 * where a mark IDENTIFY_RADIUS_DEG off the view axis lands, through the projection the marks use;
 * one focal length serves both screen axes (viewportOf), so every such mark lands on one circle.
 * It takes no touches and a screen reader skips it.
 */
export function IdentifyReticle({ view }: { view: Viewport }) {
  const edge = project({ azimuth: 0, elevation: IDENTIFY_RADIUS_DEG }, LEVEL, view);
  const radius = view.height / 2 - edge.y;
  return (
    <View
      testID="sky-identify-reticle"
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        position: 'absolute',
        left: view.width / 2 - radius,
        top: view.height / 2 - radius,
        width: 2 * radius,
        height: 2 * radius,
        borderRadius: radius,
        borderWidth: RING_WIDTH,
        borderColor: RING_COLOR,
        outlineWidth: 1,
        outlineColor: RING_EDGE,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: DOT,
          height: DOT,
          borderRadius: DOT / 2,
          backgroundColor: RING_COLOR,
          outlineWidth: 1,
          outlineColor: RING_EDGE,
        }}
      />
    </View>
  );
}

export type IdentifyPanelProps = {
  rows: readonly IdentifyRow[];
  onSelect: (mark: SkyMark) => void;
  onLayout?: (event: LayoutChangeEvent) => void;
};

/**
 * The candidates near the centre, most likely first, each a button that opens the mark's details;
 * or a line saying there is none. The text wraps at every size. Given less height than it needs, the
 * card shrinks and its list scrolls, so nothing is cut off.
 */
export const IdentifyPanel = memo(function IdentifyPanel({
  rows,
  onSelect,
  onLayout,
}: IdentifyPanelProps) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      testID="sky-identify"
      onLayout={onLayout}
      style={{
        flexShrink: 1,
        overflow: 'hidden',
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      <ScrollView
        style={{ flexGrow: 0 }}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.xs }}
        alwaysBounceVertical={false}
      >
        {rows.length === 0 ? (
          <ThemedText color="secondary">{NOTHING_NEAR}</ThemedText>
        ) : (
          <>
            <ThemedText variant="label" color="secondary" accessibilityRole="header">
              Near the centre
            </ThemedText>
            {rows.map((row, index) => (
              <Pressable
                key={row.key}
                testID={`sky-identify-${row.mark.kind}-${row.mark.id}`}
                accessibilityRole="button"
                accessibilityLabel={row.label}
                accessibilityHint="Shows its details"
                onPress={() => onSelect(row.mark)}
                style={({ pressed }) => ({
                  minHeight: 44,
                  justifyContent: 'center',
                  gap: spacing.xs,
                  paddingVertical: spacing.sm,
                  paddingHorizontal: spacing.md,
                  marginHorizontal: -spacing.md,
                  borderRadius: radius.sm,
                  borderTopWidth: index === 0 ? 0 : StyleSheet.hairlineWidth,
                  borderTopColor: colors.border,
                  backgroundColor: pressed ? colors.bgCardHover : undefined,
                })}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'baseline',
                    columnGap: spacing.md,
                  }}
                >
                  <ThemedText variant="label" color="secondary">
                    {row.kindLabel}
                  </ThemedText>
                  <ThemedText variant="heading" style={{ flexShrink: 1 }}>
                    {row.name}
                  </ThemedText>
                  <ThemedText variant="caption" color="secondary" style={{ marginLeft: 'auto' }}>
                    {`${row.degrees}° from centre`}
                  </ThemedText>
                </View>
                {row.caption === null ? null : (
                  <ThemedText variant="caption" color="secondary">
                    {row.caption}
                  </ThemedText>
                )}
              </Pressable>
            ))}
          </>
        )}
      </ScrollView>
    </View>
  );
});
