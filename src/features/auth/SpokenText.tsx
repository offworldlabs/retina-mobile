import { useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { ThemedText, type ThemedTextProps } from '@/components';

export type SpokenTextProps = Omit<ThemedTextProps, 'children'> & { children: string };

/** A line that screen readers read out when it appears: a failure, or what a tap has done. */
export function SpokenText({ children, ...props }: SpokenTextProps) {
  // A live region reads out on Android only; iOS is told, after what it is saying already.
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    AccessibilityInfo.announceForAccessibilityWithOptions(children, { queue: true });
  }, [children]);
  return (
    <ThemedText variant="caption" accessibilityLiveRegion="polite" {...props}>
      {children}
    </ThemedText>
  );
}
