import { ThemedText } from '@/components';

/** Why a change could not be saved, in the words of the server or of the app. */
export function Problem({ text }: { text: string }) {
  return (
    <ThemedText
      variant="caption"
      color="error"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      {text}
    </ThemedText>
  );
}
