import { useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, ThemedText } from '@/components';
import { Card } from '@/features/account/Card';
import type { ViewInstance } from '@/features/account/KeyboardScrollView';
import { TextField } from '@/features/account/TextField';
import { useTheme } from '@/theme';

import { parseRangeKm } from './model';
import type { Alerts } from './useAlertActions';

// Two decimals at most, shown without trailing zeros.
const kmText = (km: number | null) => (km === null ? '' : String(Math.round(km * 100) / 100));

/** The shorter distance alerts may come from; empty is the server's maximum. */
export function DistanceCard({ alerts }: { alerts: Alerts }) {
  const { spacing } = useTheme();
  const { view, busy, problem, saveRange, dismissProblem } = alerts;
  const groupRef = useRef<ViewInstance>(null);
  // What was typed; null while the field just shows the saved value and follows it.
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const edit = (text: string) => {
    setDraft(text);
    setInvalid(null);
    setSaved(false);
    dismissProblem();
  };
  const submit = async () => {
    const parsed = parseRangeKm(draft ?? kmText(view.rangeKm), view.maxRangeKm);
    if (!parsed.ok) {
      setInvalid(parsed.message);
      return;
    }
    if (parsed.value === view.rangeKm || (await saveRange(parsed.value))) {
      setDraft(null);
      setSaved(true);
    }
  };

  return (
    <Card title="Distance">
      <ThemedText color="secondary">Only get alerts about objects closer than this.</ThemedText>
      <View ref={groupRef} style={{ gap: spacing.md }}>
        <TextField
          label="Alert distance (km)"
          value={draft ?? kmText(view.rangeKm)}
          onChangeText={edit}
          keyboardType="decimal-pad"
          autoCorrect={false}
          onSubmitEditing={submit}
          error={invalid ?? (problem?.area === 'range' ? problem.text : null)}
          keepVisible={groupRef}
        />
        <ThemedText variant="caption" color="secondary">
          {`Leave empty to use the server maximum (${view.maxRangeKm} km)`}
        </ThemedText>
        <Button
          label="Save"
          accessibilityLabel="Save alert distance"
          disabled={busy}
          onPress={submit}
        />
        {saved ? (
          <ThemedText variant="caption" color="secondary" accessibilityLiveRegion="polite">
            Saved.
          </ThemedText>
        ) : null}
      </View>
    </Card>
  );
}
