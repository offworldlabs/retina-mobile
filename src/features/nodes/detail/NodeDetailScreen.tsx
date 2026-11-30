import { useRouter } from 'expo-router';
import {
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  View,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { userMessage } from '@/api';
import { useAuth } from '@/auth';
import { Button, Placeholder, ThemedText } from '@/components';
import { Notice } from '@/features/network';
import { DEFAULT_SNR_HOURS, PerformancePanel, SnrPanel } from '@/features/nodes/charts';
import { useNodeDetail, useNodeSnr } from '@/features/nodes/hooks';
import { nodeName } from '@/features/nodes/model';
import { NodeRecords } from '@/features/nodes/records';
import { useTheme } from '@/theme';
import { Card } from './Card';
import { Figures, NoFiguresYet } from './Figures';
import { Heading, positionWarning } from './Heading';
import { KeyboardFrameContext, type KeyboardFrame } from './keyboard';
import { LabelPrivacyCard } from './LabelPrivacyCard';
import { NodeNotificationsCard } from './NodeNotificationsCard';
import { OwnershipCard, ReleasedCard, type Release } from './OwnershipCard';
import { RfCard } from './RfCard';

type Refresh = { refreshing: boolean; onRefresh: () => void };

/**
 * The page's scroll area with its own top row: the root stack draws no header. Taps on buttons go
 * through while the keyboard is up. On iOS the keyboard's height is added to the bottom inset, so
 * the content under it can still be scrolled to. Android draws edge to edge, so its window no
 * longer shrinks for the keyboard: the page takes the keyboard's height off its own bottom
 * instead. A form inside keeps its field and buttons clear of the keyboard with useKeyboardReveal,
 * which reads where the page is from here.
 */
function Frame({
  onBack,
  refresh,
  scrollRef,
  children,
}: {
  onBack: () => void;
  refresh?: Refresh;
  scrollRef: RefObject<ScrollViewInstance | null>;
  children: ReactNode;
}) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const android = Platform.OS === 'android';
  const frameRef = useRef<ViewInstance>(null);
  // The page's top in window coordinates, where the keyboard's top is given.
  const [frameTop, setFrameTop] = useState(0);
  const layoutListeners = useRef(new Set<() => void>());
  const keyboardFrame = useMemo<KeyboardFrame>(
    () => ({
      top: frameTop,
      topInset: insets.top,
      onScrollLayout: (listener) => {
        const listeners = layoutListeners.current;
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    }),
    [frameTop, insets.top],
  );
  return (
    <View
      ref={frameRef}
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
      onLayout={() => frameRef.current?.measureInWindow((_x, y) => setFrameTop(y))}
    >
      <KeyboardAvoidingView
        // The offset turns the page's own frame into window coordinates, where the keyboard is.
        behavior="padding"
        enabled={android}
        keyboardVerticalOffset={frameTop}
        style={{ flex: 1 }}
      >
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1, backgroundColor: colors.bgPrimary }}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          automaticallyAdjustKeyboardInsets
          // Android shrinks the page once the keyboard is up, which gives the scroll more room.
          onLayout={() => layoutListeners.current.forEach((listener) => listener())}
          refreshControl={
            refresh ? (
              <RefreshControl
                refreshing={refresh.refreshing}
                onRefresh={refresh.onRefresh}
                tintColor={colors.accent}
              />
            ) : undefined
          }
          contentContainerStyle={{
            padding: spacing.xl,
            gap: spacing.xl,
            paddingTop: spacing.xl + (android ? insets.top : 0),
            paddingBottom: spacing.xl + (android ? insets.bottom : 0),
            paddingLeft: spacing.xl + (android ? insets.left : 0),
            paddingRight: spacing.xl + (android ? insets.right : 0),
          }}
        >
          <KeyboardFrameContext.Provider value={keyboardFrame}>
            <View style={{ alignSelf: 'flex-start' }}>
              <Button label="Back" variant="secondary" onPress={onBack} />
            </View>
            {children}
          </KeyboardFrameContext.Provider>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

export function NodeDetailScreen({ nodeId }: { nodeId: string }): ReactElement {
  const router = useRouter();
  const { state } = useAuth();
  const { colors, spacing } = useTheme();
  const email = state.status === 'signed-in' ? state.email : null;
  const detail = useNodeDetail(nodeId ? email : null, nodeId);
  const [hours, setHours] = useState(DEFAULT_SNR_HOURS);
  const snr = useNodeSnr(detail.node ? email : null, nodeId, hours);
  const [release, setRelease] = useState<{ kind: Release; name: string } | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);

  const goBack = () => (router.canGoBack() ? router.back() : router.dismissTo('/(tabs)/nodes'));
  const toNodes = () => router.dismissTo('/(tabs)/nodes');
  const retry = () => void detail.refresh();

  if (state.status === 'loading') {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.bgPrimary,
        }}
      >
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }

  if (state.status === 'signed-out') {
    return (
      <Frame onBack={goBack} scrollRef={scrollRef}>
        <Placeholder
          title="Sign in to see your nodes"
          description="Your nodes, their status and recent activity appear here after you sign in."
        />
        <Button label="Sign in" onPress={() => router.push('/sign-in')} />
      </Frame>
    );
  }

  const refresh: Refresh = { refreshing: detail.refreshing, onRefresh: retry };
  const { node } = detail;

  if (release) {
    return (
      <Frame onBack={goBack} scrollRef={scrollRef} refresh={refresh}>
        <Heading title={release.name} node={null} />
        <ReleasedCard release={release.kind} onDone={toNodes} />
      </Frame>
    );
  }

  if (!node || detail.isLoading) {
    let content: ReactElement;
    if (detail.gone || !nodeId) {
      content = (
        <>
          <Heading title={nodeId} node={null} />
          <Card>
            <ThemedText variant="heading">Node not found</ThemedText>
            <Button label="Go to My Nodes" onPress={toNodes} />
          </Card>
        </>
      );
    } else if (detail.offline) {
      content = <Notice tone="warning" text="You are offline. Connect to see this node." />;
    } else if (detail.error) {
      content = (
        <View style={{ gap: spacing.lg }}>
          <Notice tone="warning" text={userMessage(detail.error)} />
          <Button label="Retry" onPress={retry} />
        </View>
      );
    } else {
      content = (
        <View style={{ alignItems: 'center', paddingVertical: spacing.xxl }}>
          <ActivityIndicator color={colors.accent} />
        </View>
      );
    }
    return (
      <Frame onBack={goBack} scrollRef={scrollRef} refresh={refresh}>
        {content}
      </Frame>
    );
  }

  const title = nodeName(node);
  const warning = positionWarning(node.position_status);
  return (
    <Frame onBack={goBack} scrollRef={scrollRef} refresh={refresh}>
      <Heading title={title} node={node} />
      {detail.offline ? (
        <Notice tone="warning" text="You are offline. Showing the last update." />
      ) : detail.error ? (
        <View style={{ gap: spacing.lg }}>
          <Notice tone="warning" text={userMessage(detail.error)} />
          <Button label="Retry" onPress={retry} />
        </View>
      ) : null}
      {warning ? <Notice tone="warning" text={warning} /> : null}
      {detail.analyticsError ? (
        <View style={{ gap: spacing.lg }}>
          <Notice
            tone="warning"
            text={`Could not load this node’s metrics: ${userMessage(detail.analyticsError)}`}
          />
          <Button label="Retry" onPress={retry} />
        </View>
      ) : null}
      {detail.analytics ? (
        <Figures analytics={detail.analytics} />
      ) : (
        !detail.analyticsError && <NoFiguresYet />
      )}
      <SnrPanel
        series={snr.series}
        hours={hours}
        onHoursChange={setHours}
        isLoading={snr.isLoading}
        error={snr.error}
      />
      {detail.analytics ? <PerformancePanel performance={detail.analytics.performance} /> : null}
      <RfCard node={node} />
      <LabelPrivacyCard
        node={node}
        email={state.email}
        scrollRef={scrollRef}
        onGone={() => setRelease({ kind: 'gone', name: title })}
      />
      <NodeNotificationsCard email={state.email} nodeId={nodeId} />
      <OwnershipCard node={node} onReleased={(kind) => setRelease({ kind, name: title })} />
      <NodeRecords
        report={detail.report}
        versions={detail.versions}
        events={detail.events}
        error={detail.recordsError}
        loading={detail.recordsLoading}
      />
    </Frame>
  );
}
