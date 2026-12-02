import { Switch, View } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

/**
 * A label with its switch beside it, or under it when both do not fit on one line (large text
 * sizes), so the label keeps the full width; and the failed-save line under that.
 */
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
          flexWrap: 'wrap',
          alignItems: 'center',
          // A wrapping row's lines only take their content height by default; stretched, a single
          // line fills the 44 pt minimum like an unwrapped row's, so the label and the switch
          // (top-aligned by React Native on iOS) sit exactly where they did.
          alignContent: 'stretch',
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
