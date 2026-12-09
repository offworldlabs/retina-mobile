import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { alertSettingsQuery, type AlertSettings } from '@/api';
import { useAuth } from '@/auth';
import { Button, Placeholder, ThemedText } from '@/components';
import { Card } from '@/features/account/Card';
import { KeyboardScrollView } from '@/features/account/KeyboardScrollView';
import { errorTextOf } from '@/features/account/model';
import { Notice } from '@/features/network';
import { useTheme } from '@/theme';

import { AlertSwitchCard } from './AlertSwitchCard';
import { BackgroundAlertsCard } from './BackgroundAlertsCard';
import { DistanceCard } from './DistanceCard';
import { LOCATION_USE_TEXT } from './model';
import { useAlertActions } from './useAlertActions';
import { WhereFromCard } from './WhereFromCard';

function Spinner({ label }: { label: string }) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: spacing.xxl }}>
      <ActivityIndicator color={colors.accent} accessibilityLabel={label} />
    </View>
  );
}

/** Everything the screen offers once the server has said alerts are available. */
function Controls({ email, settings }: { email: string; settings: AlertSettings }) {
  const alerts = useAlertActions(email, settings);
  if (!alerts) return null;
  return (
    <>
      <AlertSwitchCard alerts={alerts} />
      <WhereFromCard alerts={alerts} />
      <BackgroundAlertsCard view={alerts.view} />
      <DistanceCard alerts={alerts} />
      <Card title="Your location">
        <ThemedText>{LOCATION_USE_TEXT[alerts.view.mode]}</ThemedText>
      </Card>
    </>
  );
}

function SignedIn({ email }: { email: string }) {
  const query = useQuery(alertSettingsQuery(email));
  const { data } = query;

  let body;
  if (data === undefined) {
    body =
      query.isError && !query.isFetching ? (
        <>
          <Notice tone="warning" text={errorTextOf(query.error)} />
          <Button label="Retry" onPress={() => void query.refetch()} />
        </>
      ) : (
        <Spinner label="Loading alert settings" />
      );
  } else if (!data.available) {
    body = <Notice text="Anomaly alerts are not switched on for this server." />;
  } else {
    body = <Controls key={email} email={email} settings={data} />;
  }

  return (
    <>
      <ThemedText>Get a notification when an anomalous object is detected near you.</ThemedText>
      {body}
    </>
  );
}

/** The one screen where anomaly alerts are switched on and off and told where from. */
export function AlertSettingsScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const { colors } = useTheme();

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

  return (
    // Under the header: no title or top inset, and no tab bar below to inset the bottom.
    <KeyboardScrollView topInset={false} bottomInset>
      {state.status === 'signed-out' ? (
        <>
          <Placeholder
            title="Sign in to manage anomaly alerts."
            description="Your alert settings are kept on your account."
          />
          <Button label="Sign in" onPress={() => router.push('/sign-in')} />
        </>
      ) : (
        <SignedIn email={state.email} />
      )}
    </KeyboardScrollView>
  );
}
