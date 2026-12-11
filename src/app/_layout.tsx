import { Stack, ThemeProvider } from 'expo-router';
// Marked deprecated in expo-router 58, with no replacement named yet.
import { getFocusedRouteNameFromRoute } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { QueryProvider } from '@/api';
import { AuthProvider } from '@/auth';
import { AlertLocationProvider } from '@/features/alerts';
import { useKeepScreenAcrossRemount } from '@/features/navigation/keptScreen';
import { PushProvider } from '@/features/push';
import { navigationThemes, useTheme } from '@/theme';

export const unstable_settings = { anchor: '(tabs)' };

/** The tab bar labels by route name. iOS writes the title of the screen underneath on a pushed
 * screen's back button, and a screen without a title is titled with its route name, "(tabs)". */
const TAB_TITLES: Partial<Record<string, string>> = {
  index: 'Map',
  nodes: 'My nodes',
  aircraft: 'Aircraft',
  account: 'Account',
};

export default function RootLayout() {
  const { scheme, colors } = useTheme();
  useKeepScreenAcrossRemount();

  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(colors.bgPrimary);
  }, [colors.bgPrimary]);

  return (
    <QueryProvider>
      <AuthProvider>
        <PushProvider>
          <AlertLocationProvider>
            <ThemeProvider value={navigationThemes[scheme]}>
              <StatusBar style="auto" />
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen
                  name="(tabs)"
                  // Until the tabs keep a state of their own, the first tab shows.
                  options={({ route }) => ({
                    title: TAB_TITLES[getFocusedRouteNameFromRoute(route) ?? 'index'] ?? 'Back',
                  })}
                />
                <Stack.Screen name="sign-in" options={{ presentation: 'modal' }} />
                <Stack.Screen name="auth/link/[token]" options={{ presentation: 'modal' }} />
                <Stack.Screen name="auth/claim/[token]" options={{ presentation: 'modal' }} />
                <Stack.Screen name="auth/email/[token]" options={{ presentation: 'modal' }} />
                {/* The node charts read sideways drags, so only the edge swipe goes back. */}
                <Stack.Screen name="nodes/[id]" options={{ fullScreenGestureEnabled: false }} />
                <Stack.Screen name="notifications" />
                {/* The sky view reads sideways drags, so only the edge swipe goes back. Its
                    backdrop is always dark, so the status bar is light. iOS asks the screen
                    for it and never reads StatusBar. On Android a screen's style would apply
                    to every later screen too, so there the sky view's StatusBar sets it. */}
                <Stack.Screen
                  name="sky"
                  options={{
                    title: 'Sky view',
                    fullScreenGestureEnabled: false,
                    statusBarStyle: Platform.OS === 'ios' ? 'light' : undefined,
                  }}
                />
                <Stack.Screen
                  name="sky-passes"
                  options={{ headerShown: true, title: 'Satellite passes' }}
                />
                {/* Titled here, so the back button reads "Account", then "Anomaly alerts". */}
                <Stack.Screen
                  name="account/alerts"
                  options={{ headerShown: true, title: 'Anomaly alerts' }}
                />
                <Stack.Screen
                  name="account/alerts-place"
                  options={{ headerShown: true, title: 'Choose a place' }}
                />
              </Stack>
            </ThemeProvider>
          </AlertLocationProvider>
        </PushProvider>
      </AuthProvider>
    </QueryProvider>
  );
}
