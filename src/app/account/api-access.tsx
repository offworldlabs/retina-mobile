import { Stack, useRouter } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';

import { useAuth } from '@/auth';
import { Button, Placeholder } from '@/components';
import { ApiAccessCard } from '@/features/account/ApiAccessCard';
import { ApiKeysCard } from '@/features/account/ApiKeysCard';
import { KeyboardScrollView } from '@/features/account/KeyboardScrollView';
import { useTheme } from '@/theme';

export default function ApiAccessScreen() {
  const router = useRouter();
  const { state } = useAuth();
  const { colors } = useTheme();

  let body;
  if (state.status === 'loading') {
    body = (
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
  } else {
    body = (
      // Under the header: no title or top inset, and no tab bar below to inset the bottom.
      <KeyboardScrollView topInset={false} bottomInset>
        {state.status === 'signed-out' ? (
          <>
            <Placeholder
              title="You are not signed in"
              description="Sign in with your email to manage your API access."
            />
            <Button label="Sign in" onPress={() => router.push('/sign-in')} />
          </>
        ) : (
          <>
            <ApiAccessCard email={state.email} />
            <ApiKeysCard email={state.email} />
          </>
        )}
      </KeyboardScrollView>
    );
  }

  return (
    <>
      {/* The screen opens from the Account tab; without a back title iOS shows the tab group's
          route name. */}
      <Stack.Screen
        options={{ headerShown: true, title: 'API access', headerBackTitle: 'Account' }}
      />
      {body}
    </>
  );
}
