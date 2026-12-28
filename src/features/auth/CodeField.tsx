import { useLayoutEffect, useRef, useState } from 'react';
import {
  Platform,
  TextInput,
  View,
  type TextInputChangeEvent,
  type TextInputInstance,
  type TextInputProps,
} from 'react-native';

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
export function CodeField({ value, error, onChangeText, ...props }: CodeFieldProps) {
  const { colors, spacing, radius, type } = useTheme();
  const [focused, setFocused] = useState(false);
  const input = useRef<TextInputInstance>(null);
  // Where the caret belongs once the field shows the code with a letter gone before its dash:
  // the field itself keeps the distance to the end, which would put it behind the next letter.
  const caret = useRef<number | null>(null);

  // After the field's own effect has given the native side the new text.
  useLayoutEffect(() => {
    if (caret.current === null) return;
    input.current?.setSelection(caret.current, caret.current);
    caret.current = null;
  });

  const edit = ({ nativeEvent: { text, selection } }: TextInputChangeEvent) => {
    const at = selection?.start ?? text.length;
    // A dash deleted alone would come back at once, so the letter before it goes instead.
    const dashDeleted = value === `${text.slice(0, at)}-${text.slice(at)}`;
    if (dashDeleted) caret.current = at - 1;
    onChangeText(formatCode(dashDeleted ? text.slice(0, at - 1) + text.slice(at) : text));
  };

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
        ref={input}
        value={value}
        // No maxLength: it would cut a pasted code short.
        onChange={edit}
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
