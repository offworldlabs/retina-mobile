import { Switch, View } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

/** A label with its switch, and the failed-save line under it. */
export function SwitchRow({
  label,
  value,
  disabled,
  failed,
  onChange,
}: {
  label: string;
  value: boolean;
  disabled: boolean;
  failed: boolean;
  onChange: (value: boolean) => void;
}) {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ gap: spacing.xs }}>
      <View
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: spacing.lg,
        }}
      >
        <ThemedText style={{ flexShrink: 1 }}>{label}</ThemedText>
        <Switch
          accessibilityLabel={label}
          value={value}
          disabled={disabled}
          onValueChange={onChange}
          trackColor={{ false: colors.borderStrong, true: colors.accent }}
        />
      </View>
      {failed ? (
        <ThemedText variant="caption" color="error" accessibilityRole="alert">
          {"Couldn't save. Try again."}
        </ThemedText>
      ) : null}
    </View>
  );
}
