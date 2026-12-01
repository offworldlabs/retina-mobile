import { useRef, useState, type RefObject } from 'react';
import { TextInput, View, type TextInputProps } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { useKeepAboveKeyboard, type ViewInstance } from './KeyboardScrollView';

export type TextFieldProps = TextInputProps & {
  label: string;
  /** Shown under the field, which is then marked invalid; empty or null while the value is fine. */
  error?: string | null;
  /**
   * What to keep above the keyboard while the field is focused: the field together with the
   * button that submits it. The field alone when not given.
   */
  keepVisible?: RefObject<ViewInstance | null>;
};

/** A labelled text field. */
export function TextField({
  label,
  error,
  keepVisible,
  style,
  onFocus,
  onBlur,
  ...props
}: TextFieldProps) {
  const { colors, spacing, radius, type } = useTheme();
  const [focused, setFocused] = useState(false);
  const fieldRef = useRef<ViewInstance>(null);
  const { keep, release } = useKeepAboveKeyboard();
  const kept = keepVisible ?? fieldRef;
  return (
    <View ref={fieldRef} style={{ gap: spacing.sm }}>
      {/* The field carries the same label, so screen readers skip this one. */}
      <ThemedText
        variant="label"
        color="secondary"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        {label}
      </ThemedText>
      <TextInput
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        cursorColor={colors.accent}
        {...props}
        accessibilityLabel={props.accessibilityLabel ?? label}
        accessibilityHint={error || props.accessibilityHint}
        onFocus={(event) => {
          setFocused(true);
          keep(kept);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          release(kept);
          onBlur?.(event);
        }}
        style={[
          {
            // No lineHeight: it pushes single-line text off centre on iOS.
            fontSize: type.body.fontSize,
            minHeight: 48,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.lg,
            borderWidth: 1,
            borderRadius: radius.md,
            borderColor: error ? colors.error : focused ? colors.accent : colors.borderStrong,
            backgroundColor: colors.bgCard,
            color: colors.textPrimary,
          },
          style,
        ]}
      />
      {error ? (
        <ThemedText
          variant="caption"
          color="error"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          {error}
        </ThemedText>
      ) : null}
    </View>
  );
}
