import type { ConfigContext, ExpoConfig } from 'expo/config';

// Bundle id and Android package.
const APP_ID = 'retina.fm';

type AppEnv = 'development' | 'preview' | 'production';

const API_BASE_URLS: Record<AppEnv, { ios: string; android: string }> = {
  development: { ios: 'http://localhost:18422', android: 'http://10.0.2.2:18422' },
  preview: { ios: 'https://test-app.retina.fm', android: 'https://test-app.retina.fm' },
  production: { ios: 'https://app.retina.fm', android: 'https://app.retina.fm' },
};

function resolveAppEnv(value: string | undefined): AppEnv {
  const appEnv = value ?? 'development';
  if (appEnv !== 'development' && appEnv !== 'preview' && appEnv !== 'production') {
    throw new Error(`APP_ENV must be one of development, preview, production (got "${appEnv}")`);
  }
  return appEnv;
}

const appEnv = resolveAppEnv(process.env.APP_ENV);
const apiOverride = appEnv === 'development' ? process.env.RETINA_API_URL : undefined;
const apiBaseUrl = apiOverride ? { ios: apiOverride, android: apiOverride } : API_BASE_URLS[appEnv];

function appLinkHost(baseUrl: string): string | undefined {
  const url = new URL(baseUrl);
  return url.protocol === 'https:' ? url.hostname : undefined;
}

// CARTO basemap key. Tile requests come from the device, so the key ships in the app
// bundle the same way the web map ships its key in the page. Only a key scoped to
// basemap tiles may be used here. Without one, CARTO serves watermarked tiles.
const cartoApiKey = process.env.EXPO_PUBLIC_CARTO_API_KEY?.trim() ?? '';

// Push needs the EAS project id (to get Expo push tokens) and, on Android, the Firebase
// config file. Both come from the build env only; nothing is kept in the repo.
const easProjectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID?.trim();
const googleServicesFile = process.env.GOOGLE_SERVICES_JSON?.trim();

const iosLinkHost = apiOverride ? undefined : appLinkHost(apiBaseUrl.ios);
const androidLinkHost = apiOverride ? undefined : appLinkHost(apiBaseUrl.android);

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'RETINA',
  slug: 'retina',
  scheme: 'retina',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  platforms: ['ios', 'android'],
  icon: './assets/images/icon.png',
  ios: {
    bundleIdentifier: APP_ID,
    icon: './assets/expo.icon',
    ...(iosLinkHost && { associatedDomains: [`applinks:${iosLinkHost}`] }),
  },
  android: {
    package: APP_ID,
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    permissions: ['android.permission.HIGH_SAMPLING_RATE_SENSORS'],
    blockedPermissions: ['android.permission.ACTIVITY_RECOGNITION'],
    ...(googleServicesFile && { googleServicesFile }),
    ...(androidLinkHost && {
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            { scheme: 'https', host: androidLinkHost, pathPrefix: '/auth/link' },
            { scheme: 'https', host: androidLinkHost, pathPrefix: '/auth/claim' },
            { scheme: 'https', host: androidLinkHost, pathPrefix: '/auth/email' },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
    }),
  },
  plugins: [
    'expo-router',
    '@maplibre/maplibre-react-native',
    ['expo-secure-store', { faceIDPermission: false }],
    [
      'expo-splash-screen',
      {
        backgroundColor: '#f1f5f9',
        image: './assets/images/splash-icon.png',
        imageWidth: 76,
        dark: { backgroundColor: '#0d1b2a' },
      },
    ],
    ['expo-notifications', { defaultChannel: 'node-status', color: '#3b82f6' }],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'RETINA uses your location while the app is open, to alert you when an unusual object is near you or heading your way. It is deleted after 6 hours without an update, when alerts are turned off, when you sign out and when you delete your account. If your phone is offline when you sign out, the 6 hours apply. A place you save as fixed is kept until you change it, turn alerts off or delete your account. The sky view, the satellite passes and the map also use your location while open, to show the aircraft, alerted object, satellites, stars, weather balloons and rocket launch sites around you, and do not store it.',
        locationAlwaysAndWhenInUsePermission:
          "RETINA uses your location to alert you to unusual objects near you, also while the app is closed if you turn on 'Alert me when the app is closed'. It is deleted after 6 hours without an update, or when you turn alerts off, sign out or delete your account. If your phone is offline when you sign out, the 6 hours apply.",
        locationAlwaysPermission: false,
        motionUsagePermission: false,
        locationFullAccuracyPermission: false,
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: false,
      },
    ],
    [
      'expo-camera',
      {
        cameraPermission:
          'RETINA uses the camera only while the sky view is open, to show the sky behind the labels. No photo or video is taken, stored or sent.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: false,
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
    reactCompiler: true,
  },
  extra: {
    appEnv,
    apiBaseUrl,
    cartoApiKey,
    ...(easProjectId && { eas: { projectId: easProjectId } }),
  },
});
