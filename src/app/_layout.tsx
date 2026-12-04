import { Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';

import { QueryProvider } from '@/api';
import { AuthProvider } from '@/auth';
import { PushProvider } from '@/features/push';
import { navigationThemes, useTheme } from '@/theme';

export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  const { scheme, colors } = useTheme();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.bgPrimary);
  }, [colors.bgPrimary]);

  return (
    <QueryProvider>
      <AuthProvider>
        <PushProvider>
          <ThemeProvider value={navigationThemes[scheme]}>
            <StatusBar style="auto" />
            <Stack screenOptions={{ headerShown: false }}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
              <Stack.Screen name="auth/link/[token]" options={{ presentation: 'modal' }} />
              <Stack.Screen name="auth/claim/[token]" options={{ presentation: 'modal' }} />
              {/* The node charts read sideways drags, so only the edge swipe goes back. */}
              <Stack.Screen name="nodes/[id]" options={{ fullScreenGestureEnabled: false }} />
              <Stack.Screen name="notifications" />
            </Stack>
          </ThemeProvider>
        </PushProvider>
      </AuthProvider>
    </QueryProvider>
  );
}
