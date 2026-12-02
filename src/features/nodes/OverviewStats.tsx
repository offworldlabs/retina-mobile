import { useRouter } from 'expo-router';
import { Pressable, useWindowDimensions, View, type ViewStyle } from 'react-native';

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
  const text = Math.max(
    ...tiles.flatMap(({ label, value }) => [
      ...label.split(' ').map((word) => word.length * LABEL_EM * labelSize),
      value.length * FIGURE_EM * valueSize,
    ]),
  );
  return { flexBasis: Math.ceil(text * fontScale) + chrome, minWidth: '45%', maxWidth: '100%' };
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
      <ThemedText variant="figure">{value}</ThemedText>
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
