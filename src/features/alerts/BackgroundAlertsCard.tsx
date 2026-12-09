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
  BACKGROUND_ASK_IOS,
  BACKGROUND_NOTES,
  type ReadyAlertsView,
} from './model';

// The switch stays off while the explanation or a note opens below it, so a screen reader would
// hear nothing of it. A live region reads out on Android only; iOS is told.
function Announced({ text, children }: { text: string; children: ReactNode }) {
  useEffect(() => {
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  return <View accessibilityLiveRegion="polite">{children}</View>;
}

/**
 * The switch for alerts while the app is closed. Turning it on first explains what the phone is
 * asked for; only "Continue" asks, and a refusal or a later withdrawal turns the switch back off.
 */
export function BackgroundAlertsCard({ view }: { view: ReadyAlertsView }) {
  const background = useBackgroundAlerts(view);
  const { spacing } = useTheme();
  const [asking, setAsking] = useState(false);
  if (view.mode !== 'live' || !view.enabled) return null;

  const { on, busy, available, problem } = background;
  const explaining = asking && available && !on;
  const ask = Platform.OS === 'ios' ? BACKGROUND_ASK_IOS : backgroundAskAndroid(Platform.Version);
  const proceed = async () => {
    setAsking(false);
    await background.turnOn();
  };
  return (
    <Card title="While the app is closed">
      <SwitchRow
        label="Alert me when the app is closed"
        value={on}
        disabled={busy || !available}
        failed={false}
        onChange={(value) => (value ? setAsking(true) : void background.turnOff())}
      />
      <ThemedText variant="caption" color="secondary">
        {available
          ? 'Also sends your location while the app is closed.'
          : 'Location has to be allowed first.'}
      </ThemedText>
      {explaining ? (
        <View style={{ gap: spacing.md }}>
          <Announced text={ask}>
            <Notice text={ask} />
          </Announced>
          <Button
            label="Continue"
            accessibilityHint="Your phone then asks for the location permission or opens its settings."
            disabled={busy}
            onPress={() => void proceed()}
          />
          <Button
            label="Not now"
            variant="secondary"
            disabled={busy}
            onPress={() => setAsking(false)}
          />
        </View>
      ) : problem ? (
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
