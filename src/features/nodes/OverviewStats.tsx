import { useRouter } from 'expo-router';
import { Platform, Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';

import type { OwnerAnalytics, OwnerNode, OwnerSummary } from '@/api';
import { ThemedText } from '@/components';
import { nodeName, nodeStatus, positionProblem, summaryFor } from './model';
import { useTheme, type TypeVariant } from '@/theme';

const POSITION_EXPLANATION =
  'Detections from this node are counted and archived. It needs a position before they can be placed on the map or contribute to solves.';

/** Frame detections of one node: the frame metric, else the detection area's count. */
export function detectionCount(summary: OwnerSummary | null): number {
  return summary?.metrics?.total_detections || summary?.detection_area?.n_detections || 0;
}

export function trackCount(summary: OwnerSummary | null): number {
  return summary?.metrics?.total_tracks || 0;
}

/** How wide a character of the system font runs at most, as a share of the font
 *  size: a bold figure digit 0.66, a letter of a label word up to 0.69 (the capitals
 *  of SNR). Widths counted from these stay at or above what the labels and values
 *  shown here take on screen. */
const FIGURE_EM = 0.67;
export const LABEL_EM = 0.7;

/**
 * Title 1's size in points at each iOS text size above the default, where it is 28,
 * keyed by the font scale React Native reports for that size: Apple HIG, Typography,
 * Dynamic Type sizes, and the size multipliers of React Native's RCTAccessibilityManager.
 */
const TITLE1_POINTS: readonly (readonly [fontScale: number, points: number])[] = [
  [1.118, 30],
  [1.235, 32],
  [1.353, 34],
  [1.786, 38],
  [2.143, 43],
  [2.643, 48],
  [3.143, 53],
  [3.571, 58],
];

/**
 * How many times its default size a tile value shows at `fontScale`. On iOS a value
 * grows as Title 1 does (`TileValue`): 58 / 28 at the largest size, where plain text
 * grows 3.571 times. A scale between two sizes counts as the larger one, and one past
 * the table as itself. Android keeps its own scaling, counted at the font scale.
 */
function valueScale(fontScale: number): number {
  if (Platform.OS !== 'ios' || fontScale <= 1) return fontScale;
  const points = TITLE1_POINTS.find(([scale]) => scale >= fontScale)?.[1];
  return points === undefined ? fontScale : points / 28;
}

/**
 * How a grid's tiles size when the text is larger than the default: each starts as
 * wide as the longest label word and the widest whole value of the grid need at that
 * size, so tiles that no longer fit two to a row stack one per row instead of
 * breaking a word or a number. A tile still takes at least the default share of the
 * row and never more than the row. At the default size or smaller, nothing changes.
 * `chrome` is a tile's side paddings and borders together.
 */
export function useTileSizing(
  tiles: readonly { label: string; value: string }[],
  labelVariant: TypeVariant,
  chrome: number,
): ViewStyle | null {
  const { fontScale } = useWindowDimensions();
  const { type } = useTheme();
  if (fontScale <= 1) return null;
  const labelSize = type[labelVariant].fontSize ?? 0;
  const valueSize = type.figure.fontSize ?? 0;
  const figureScale = valueScale(fontScale);
  const text = Math.max(
    ...tiles.flatMap(({ label, value }) => [
      ...label.split(' ').map((word) => word.length * LABEL_EM * labelSize * fontScale),
      value.length * FIGURE_EM * valueSize * figureScale,
    ]),
  );
  return { flexBasis: Math.ceil(text) + chrome, minWidth: '45%', maxWidth: '100%' };
}

/** A tile's value. Above the default text size it grows on iOS as the Title 1 text style does. */
export function TileValue({ value }: { value: string }) {
  const { fontScale } = useWindowDimensions();
  // At the default size or smaller it renders as plain figure text, exactly as before.
  return (
    <ThemedText variant="figure" dynamicTypeRamp={fontScale > 1 ? 'title1' : undefined}>
      {value}
    </ThemedText>
  );
}

function StatCard({
  title,
  value,
  sizing,
}: {
  title: string;
  value: string;
  sizing: ViewStyle | null;
}) {
  const { colors, spacing, radius } = useTheme();
  return (
    <View
      style={{
        flexGrow: 1,
        flexBasis: '45%',
        ...sizing,
        padding: spacing.xl,
        gap: spacing.sm,
        borderRadius: radius.md,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: colors.bgCard,
      }}
    >
      <ThemedText variant="label" color="secondary">
        {title}
      </ThemedText>
      <TileValue value={value} />
    </View>
  );
}

function AttentionRow({ node, problem }: { node: OwnerNode; problem: string }) {
  const router = useRouter();
  const { spacing } = useTheme();
  const { fontScale } = useWindowDimensions();
  const name = nodeName(node);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}, ${problem}`}
      onPress={() => router.push({ pathname: '/nodes/[id]', params: { id: node.node_id } })}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        gap: spacing.xs,
        paddingVertical: spacing.md,
      }}
    >
      <ThemedText variant="heading" numberOfLines={fontScale > 1 ? undefined : 1}>
        {name}
      </ThemedText>
      <ThemedText variant="caption" color="warning">
        {problem}
      </ThemedText>
    </Pressable>
  );
}

/** The owner's figures across all nodes, and the nodes whose position is missing. */
export function OverviewStats({
  nodes,
  analytics,
}: {
  nodes: readonly OwnerNode[];
  analytics: OwnerAnalytics | null;
}) {
  const { colors, spacing, radius } = useTheme();
  const online = nodes.filter((node) => nodeStatus(node.status).tone === 'online').length;
  const summaries = nodes.map((node) => summaryFor(analytics, node.node_ref));
  const detections = summaries.reduce((sum, summary) => sum + detectionCount(summary), 0);
  const tracks = summaries.reduce((sum, summary) => sum + trackCount(summary), 0);
  const attention = nodes.flatMap((node) => {
    const problem = positionProblem(node.position_status);
    return problem ? [{ node, problem }] : [];
  });
  const tiles = [
    { label: 'Nodes Online', value: `${online} / ${nodes.length}` },
    { label: 'Frame Detections', value: detections.toLocaleString() },
    { label: 'Tracks', value: tracks.toLocaleString() },
  ];
  const sizing = useTileSizing(tiles, 'label', 2 * spacing.xl + 2);
  return (
    <>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.lg }}>
        {tiles.map(({ label, value }) => (
          <StatCard key={label} title={label} value={value} sizing={sizing} />
        ))}
      </View>
      {attention.length > 0 && (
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
          <ThemedText variant="heading" accessibilityRole="header">
            Needs Attention
          </ThemedText>
          <ThemedText variant="caption" color="secondary">
            {POSITION_EXPLANATION}
          </ThemedText>
          {attention.map(({ node, problem }) => (
            <AttentionRow key={node.node_id} node={node} problem={problem} />
          ))}
        </View>
      )}
    </>
  );
}
