import { useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { useAuth } from '@/auth';
import { Button, Placeholder } from '@/components';
import { PlacePicker } from '@/features/alerts/PlacePicker';
import { useTheme } from '@/theme';

// The header and its title come from the root layout.
export default function AlertsPlaceScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const { colors, spacing } = useTheme();

  if (state.status === 'signed-in') return <PlacePicker email={state.email} />;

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
    <View
      style={{
        flex: 1,
        gap: spacing.xl,
        padding: spacing.xl,
        backgroundColor: colors.bgPrimary,
      }}
    >
      <Placeholder title="You are not signed in" description="Sign in to choose a place." />
      <Button label="Sign in" onPress={() => router.push('/sign-in')} />
    </View>
  );
}
