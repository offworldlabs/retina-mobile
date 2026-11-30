import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  notificationSettingsQuery,
  updateNotificationSettings,
  userMessage,
  type NotificationSettings,
} from '@/api';
import { useAuth } from '@/auth';
import { Button, Placeholder, ThemedText } from '@/components';
import { Notice } from '@/features/network';
import { Card } from '@/features/nodes/detail/Card';
import { usePush } from '@/features/push';
import { useTheme } from '@/theme';
import { SwitchRow } from './SwitchRow';
import { useOptimisticSave } from './useOptimisticSave';

type Field = 'node_offline' | 'node_online';

/** The page's scroll area with a Back row and the title: the root stack draws no header. */
function Frame({ onBack, children }: { onBack: () => void; children: ReactNode }) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const android = Platform.OS === 'android';
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{
        padding: spacing.xl,
        gap: spacing.xl,
        paddingTop: spacing.xl + (android ? insets.top : 0),
        paddingBottom: spacing.xl + (android ? insets.bottom : 0),
        paddingLeft: spacing.xl + (android ? insets.left : 0),
        paddingRight: spacing.xl + (android ? insets.right : 0),
      }}
    >
      <View style={{ alignSelf: 'flex-start' }}>
        <Button label="Back" variant="secondary" onPress={onBack} />
      </View>
      <ThemedText variant="title" accessibilityRole="header">
        Notifications
      </ThemedText>
      {children}
    </ScrollView>
  );
}

/** Whether this phone may show notifications, and how to change that. */
function PhoneCard() {
  const { available, permission, request, openSettings } = usePush();
  const [asking, setAsking] = useState(false);

  const ask = async () => {
    setAsking(true);
    try {
      await request();
    } finally {
      setAsking(false);
    }
  };
  const allow = (variant: 'primary' | 'secondary') => (
    <Button label="Allow notifications" variant={variant} disabled={asking} onPress={ask} />
  );

  return (
    <Card title="This phone">
      {available ? null : <Notice tone="warning" text="Push isn't set up in this build." />}
      {permission.status === 'undetermined' ? (
        <>
          <ThemedText>
            Allow notifications to hear when a node goes offline or comes back.
          </ThemedText>
          {allow('primary')}
        </>
      ) : null}
      {permission.status === 'denied' ? (
        <>
          <ThemedText>Notifications are off for RETINA.</ThemedText>
          <ThemedText color="secondary">
            {Platform.OS === 'android'
              ? 'Tap Open settings, then Notifications, and turn on All RETINA notifications.'
              : 'Tap Open settings, then Notifications, and turn on Allow Notifications.'}
          </ThemedText>
          <Button label="Open settings" onPress={openSettings} />
          {permission.canAskAgain ? allow('secondary') : null}
        </>
      ) : null}
      {permission.status === 'granted' ? (
        <ThemedText>Notifications are on for this phone.</ThemedText>
      ) : null}
    </Card>
  );
}

/** The account's two switches, read from the server and saved to it. */
function AccountCard({ email }: { email: string }) {
  const options = notificationSettingsQuery(email);
  const query = useQuery(options);
  const { saving, failed, save } = useOptimisticSave<NotificationSettings>(options.queryKey);
  const [touched, setTouched] = useState<Field | null>(null);
  const { data } = query;

  const toggle = (field: Field) => (value: boolean) => {
    setTouched(field);
    void save(
      (current) => ({ ...current, [field]: value }),
      () => updateNotificationSettings({ [field]: value }),
    );
  };
  const row = (field: Field, label: string) => (
    <SwitchRow
      label={label}
      value={data?.[field] ?? false}
      disabled={!data || saving}
      failed={failed && touched === field}
      onChange={toggle(field)}
    />
  );

  return (
    <Card title="Notify me when">
      {query.isError && !data ? (
        <>
          <Notice tone="warning" text={userMessage(query.error)} />
          <Button label="Retry" onPress={() => void query.refetch()} />
        </>
      ) : (
        <>
          {row('node_offline', 'A node goes offline')}
          {row('node_online', 'A node is back online')}
          {data && !data.push_enabled ? (
            <Notice text="The server isn't sending push notifications yet." />
          ) : null}
        </>
      )}
    </Card>
  );
}

export function NotificationSettingsScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const { colors } = useTheme();

  const goBack = () => (router.canGoBack() ? router.back() : router.dismissTo('/(tabs)/nodes'));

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
      <Frame onBack={goBack}>
        <Placeholder
          title="Sign in to manage notifications."
          description="Your notification settings are kept on your account."
        />
        <Button label="Sign in" onPress={() => router.push('/sign-in')} />
      </Frame>
    );
  }

  return (
    <Frame onBack={goBack}>
      <PhoneCard />
      <AccountCard email={state.email} />
      <ThemedText variant="caption" color="secondary">
        To mute one node, open it from My nodes.
      </ThemedText>
    </Frame>
  );
}
