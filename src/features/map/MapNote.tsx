import { useEffect } from 'react';
import { AccessibilityInfo, Platform, View, type ViewStyle } from 'react-native';

import { Button, ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { clearMapNote } from './link';
import { useOpenSky } from './openSky';

// Capped as the status chip is: at the accessibility sizes a banner at full size would cover the
// map, the controls on it included.
const NOTE_MAX_FONT_SCALE = 2;

/** The note's action, which opens the sky view for the alert and takes the note off the map. */
function SkyAction({ alertId }: { alertId: string }) {
  const openSky = useOpenSky();
  return (
    <Button
      variant="secondary"
      label="Look in the sky"
      onPress={() => {
        openSky(alertId);
        clearMapNote();
      }}
    />
  );
}

/**
 * A short line over the map, in the look of a network notice. With an `alertId` it also offers the
 * sky view for that alert.
 */
export function MapNote({ text, alertId }: { text: string; alertId?: string }) {
  const { colors, spacing, radius } = useTheme();
  // A live region reads out on Android only; iOS is told.
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  const box: ViewStyle = {
    padding: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bgCard,
    shadowColor: colors.shadow,
    shadowOpacity: 1,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  };
  const line = (
    <ThemedText variant="label" maxFontSizeMultiplier={NOTE_MAX_FONT_SCALE}>
      {text}
    </ThemedText>
  );
  if (alertId === undefined) {
    return (
      <View pointerEvents="none" accessible accessibilityLiveRegion="polite" style={box}>
        {line}
      </View>
    );
  }
  // The banner is no longer one accessible element, which would hide the button from a screen
  // reader: the text is its own live region and the button comes after it. Only the button takes
  // touches; the rest of the banner lets them through to the map.
  return (
    <View pointerEvents="box-none" style={{ ...box, gap: spacing.md }}>
      <View pointerEvents="none" accessible accessibilityLiveRegion="polite">
        {line}
      </View>
      <SkyAction alertId={alertId} />
    </View>
  );
}
