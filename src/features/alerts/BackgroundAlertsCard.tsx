import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Button, ThemedText } from '@/components';
import { Card } from '@/features/account/Card';
import { Notice } from '@/features/network';
import { SwitchRow } from '@/features/notifications';
import { useTheme } from '@/theme';

import { useBackgroundAlerts } from './background/useBackgroundAlerts';
import {
  backgroundAskAndroid,
  BACKGROUND_ASK_TITLE,
  BACKGROUND_NOTES,
  BACKGROUND_USE_TEXT,
  type ReadyAlertsView,
} from './model';
import { useAskFirst } from './useAskFirst';

// The switch stays off while a note opens below it, so a screen reader would hear nothing of it.
// A live region reads out on Android only; iOS is told.
function Announced({ text, children }: { text: string; children: ReactNode }) {
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return <View accessibilityLiveRegion="polite">{children}</View>;
}

/**
 * The switch for alerts while the app is closed. On an iPhone turning it on asks at once; on
 * Android a dialog first says what the location is for and what to choose, and only "Continue"
 * asks. A refusal or a later withdrawal turns the switch back off.
 */
export function BackgroundAlertsCard({ view }: { view: ReadyAlertsView }) {
  const background = useBackgroundAlerts(view);
  const { spacing } = useTheme();
  const askFirst = useAskFirst();
  const [asking, setAsking] = useState(false);
  if (view.mode !== 'live' || !view.enabled) return null;

  const { on, busy, available, problem } = background;
  const turnOn = async () => {
    if (Platform.OS !== 'ios') {
      setAsking(true);
      const agreed = await askFirst(BACKGROUND_ASK_TITLE, backgroundAskAndroid(Platform.Version));
      setAsking(false);
      if (!agreed) return;
    }
    await background.turnOn();
  };
  return (
    <Card title="While the app is closed">
      <SwitchRow
        label="Alert me when the app is closed"
        value={on}
        disabled={busy || asking || !available}
        failed={false}
        onChange={(value) => void (value ? turnOn() : background.turnOff())}
      />
      <ThemedText variant="caption" color="secondary">
        {available
          ? BACKGROUND_USE_TEXT[Platform.OS === 'ios' ? 'ios' : 'android']
          : 'Location has to be allowed first.'}
      </ThemedText>
      {problem ? (
        <View style={{ gap: spacing.md }}>
          <Announced text={BACKGROUND_NOTES[problem]}>
            <Notice tone="warning" text={BACKGROUND_NOTES[problem]} />
          </Announced>
          {problem !== 'failed' ? (
            <Button
              label="Open settings"
              variant="secondary"
              onPress={() => void background.openSettings()}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}
