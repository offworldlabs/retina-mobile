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

type PrivacyManifest = NonNullable<NonNullable<ExpoConfig['ios']>['privacyManifests']>;
type CollectedDataType = NonNullable<PrivacyManifest['NSPrivacyCollectedDataTypes']>[number];

/** Data the server keeps on the account, used only to run the app and never to track. */
function keptForAppFunctionality(type: string): CollectedDataType {
  return {
    NSPrivacyCollectedDataType: type,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  };
}

// What the app sends to the RETINA server that the server keeps against the account. The app's
// own code calls no required-reason API: the native template declares React Native's, and every
// library that calls one ships its own manifest, which CocoaPods merges into the app's.
const PRIVACY_MANIFEST: PrivacyManifest = {
  NSPrivacyTracking: false,
  NSPrivacyTrackingDomains: [],
  NSPrivacyCollectedDataTypes: [
    // The sign-in address, a new one when it changes, and the address that confirms a deletion.
    keptForAppFunctionality('NSPrivacyCollectedDataTypeEmailAddress'),
    // The display name the account gives itself.
    keptForAppFunctionality('NSPrivacyCollectedDataTypeName'),
    // The account id and the session the app signs in with, which the server keeps a hash of.
    keptForAppFunctionality('NSPrivacyCollectedDataTypeUserID'),
    // The device's Expo push token, and the network (a /24 or /48) and system each session
    // signed in from, which the account's device list shows.
    keptForAppFunctionality('NSPrivacyCollectedDataTypeDeviceID'),
    // The labels an owner gives their nodes and the names they give their API keys.
    keptForAppFunctionality('NSPrivacyCollectedDataTypeOtherUserContent'),
    // Where the phone is, or the fixed place chosen instead, which anomaly alerts are sent for.
    keptForAppFunctionality('NSPrivacyCollectedDataTypePreciseLocation'),
  ],
};

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'RETINA',
  slug: 'retina',
  scheme: 'retina',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'automatic',
  platforms: ['ios', 'android'],
  // The icons and splash images are generated from assets/icon/retina-icon.svg by `npm run icons`.
  icon: './assets/images/icon.png',
  ios: {
    bundleIdentifier: APP_ID,
    icon: './assets/retina.icon',
    ...(iosLinkHost && { associatedDomains: [`applinks:${iosLinkHost}`] }),
    privacyManifests: PRIVACY_MANIFEST,
    // HTTPS through the system and the Keychain are the only encryption the app uses, both
    // exempt, so uploads skip the export compliance questions.
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: APP_ID,
    adaptiveIcon: {
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    permissions: ['android.permission.HIGH_SAMPLING_RATE_SENSORS'],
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
    // Permissions the template and the libraries ask for that no feature of the app uses. What
    // stays: INTERNET and ACCESS_NETWORK_STATE for the API, the map tiles and the offline check;
    // for push POST_NOTIFICATIONS, WAKE_LOCK, c2dm RECEIVE, and VIBRATE, which a notification
    // needs to vibrate before Android 8; the location permissions for alerts and the sky view;
    // and RECEIVE_BOOT_COMPLETED, which keeps alerts while the app is closed on after a reboot.
    blockedPermissions: [
      // The step counter in expo-sensors, which the sky view does not use.
      'android.permission.ACTIVITY_RECOGNITION',
      // Declared by expo-network and MapLibre, read by neither.
      'android.permission.ACCESS_WIFI_STATE',
      // Shared storage: the app keeps nothing outside its own sandbox.
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      // Drawing over other apps, which only the development menu does.
      'android.permission.SYSTEM_ALERT_WINDOW',
      // Secure store's biometric unlock, which no stored value asks for.
      'android.permission.USE_BIOMETRIC',
      'android.permission.USE_FINGERPRINT',
      // The Play install referrer (expo-application), which the app never reads.
      'com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE',
      // Launcher badge counts (ShortcutBadger in expo-notifications); the app sets no badge.
      'android.permission.READ_APP_BADGE',
      'com.anddoes.launcher.permission.UPDATE_COUNT',
      'com.htc.launcher.permission.READ_SETTINGS',
      'com.htc.launcher.permission.UPDATE_SHORTCUT',
      'com.huawei.android.launcher.permission.CHANGE_BADGE',
      'com.huawei.android.launcher.permission.READ_SETTINGS',
      'com.huawei.android.launcher.permission.WRITE_SETTINGS',
      'com.majeur.launcher.permission.UPDATE_BADGE',
      'com.oppo.launcher.permission.READ_SETTINGS',
      'com.oppo.launcher.permission.WRITE_SETTINGS',
      'com.sec.android.provider.badge.permission.READ',
      'com.sec.android.provider.badge.permission.WRITE',
      'com.sonyericsson.home.permission.BROADCAST_BADGE',
      'com.sonymobile.home.permission.PROVIDER_INSERT_BADGE',
      'me.everything.badger.permission.BADGE_COUNT_READ',
      'me.everything.badger.permission.BADGE_COUNT_WRITE',
    ],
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
        imageWidth: 240,
        dark: { image: './assets/images/splash-icon-dark.png', backgroundColor: '#0d1b2a' },
      },
    ],
    [
      'expo-notifications',
      {
        icon: './assets/images/notification-icon.png',
        defaultChannel: 'node-status',
        color: '#3b82f6',
      },
    ],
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
