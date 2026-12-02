import { Platform, Text, useWindowDimensions, type TextProps } from 'react-native';

import { useTheme, type Palette, type TypeVariant } from '@/theme';
import { dynamicTypeRamps } from '@/theme/tokens';

export type TextColor = 'primary' | 'secondary' | 'muted' | 'accent' | 'error' | 'warning';

const colorKeys: Record<TextColor, keyof Palette> = {
  primary: 'textPrimary',
  secondary: 'textSecondary',
  muted: 'textMuted',
  accent: 'accent',
  error: 'errorInk',
  warning: 'warningInk',
};

export type ThemedTextProps = TextProps & {
  variant?: TypeVariant;
  color?: TextColor;
  /**
   * A screen title or a button label. On iOS, at larger text sizes it grows the way the variant's
   * iOS text style does, and a single word shrinks to stay on one line instead of breaking.
   * On by default for `title`.
   */
  display?: boolean;
};

export function ThemedText({
  variant = 'body',
  color = 'primary',
  display = variant === 'title',
  style,
  ...props
}: ThemedTextProps) {
  const { colors, type } = useTheme();
  const textStyle = [type[variant], { color: colors[colorKeys[color]] }, style];
  // Android 14+ already grows large text less (nonlinear font scaling), so it keeps plain text.
  if (display && Platform.OS === 'ios') {
    return <DisplayText ramp={dynamicTypeRamps[variant]} style={textStyle} {...props} />;
  }
  return <Text style={textStyle} {...props} />;
}

/** No space or hyphen to wrap at. */
const SINGLE_WORD = /^[^\s-]+$/;

function DisplayText({ ramp, ...props }: TextProps & { ramp?: TextProps['dynamicTypeRamp'] }) {
  const { fontScale } = useWindowDimensions();
  // The default text size adds nothing, so it renders exactly as plain text.
  if (fontScale === 1) return <Text {...props} />;
  const fitSingleWord =
    fontScale > 1 &&
    props.numberOfLines === undefined &&
    props.adjustsFontSizeToFit === undefined &&
    typeof props.children === 'string' &&
    SINGLE_WORD.test(props.children);
  return (
    <Text
      dynamicTypeRamp={ramp}
      {...(fitSingleWord ? { numberOfLines: 1, adjustsFontSizeToFit: true } : null)}
      {...props}
    />
  );
}
