import { useState } from 'react';
import { Platform, TextInput, View, type TextInputProps } from 'react-native';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

import { formatCode } from './code';
import { SpokenText } from './SpokenText';

export type CodeFieldProps = Pick<TextInputProps, 'value' | 'onSubmitEditing'> & {
  /** Called with the text as the field then shows it. */
  onChangeText: (code: string) => void;
  /** Shown under the field, which is then marked invalid; empty or null while the value is fine. */
  error?: string | null;
};

const android = Platform.OS === 'android';

/** A labelled field for the code from a sign-in mail, whose return key sends it. */
export function CodeField({ error, onChangeText, ...props }: CodeFieldProps) {
  const { colors, spacing, radius, type } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing.sm }}>
      {/* The field carries the same label, so screen readers skip this one. */}
      <ThemedText
        variant="label"
        color="secondary"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        Enter the code
      </ThemedText>
      <TextInput
        {...props}
        // No maxLength: it would cut a pasted code short.
        onChangeText={(text) => onChangeText(formatCode(text))}
        accessibilityLabel="Enter the code"
        accessibilityHint={error || undefined}
        autoCapitalize="characters"
        autoCorrect={false}
        spellCheck={false}
        // On iOS this is the oneTimeCode content type. Android has a hint of its own for a code
        // that comes by mail; there one-time-code means one from a text message.
        autoComplete={android ? 'email-otp' : 'one-time-code'}
        // Latin letters on both. Android keyboards that compose whole words repeat letters when
        // the field rewrites them as they are typed; for this type they do not compose.
        keyboardType={android ? 'visible-password' : 'ascii-capable'}
        returnKeyType="go"
        // At the largest iOS text sizes eight letters would no longer fit the line.
        maxFontSizeMultiplier={2.5}
        selectionColor={colors.accent}
        cursorColor={colors.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={{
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
        }}
      />
      {error ? (
        <SpokenText color="error" accessibilityRole="alert">
          {error}
        </SpokenText>
      ) : null}
    </View>
  );
}
