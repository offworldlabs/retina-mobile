import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  type ScrollViewInstance,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

export type AuthScreenProps = {
  children: ReactNode;
  title?: string;
  /** Centre the content vertically, for a screen that shows one state at a time. */
  centered?: boolean;
};

/**
 * A modal of the sign-in flow: the look and insets of Screen, with the keyboard kept off the
 * content and taps on buttons going through while it is up.
 */
export function AuthScreen({ children, title, centered = false }: AuthScreenProps) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const android = Platform.OS === 'android';
  const scrollRef = useRef<ScrollViewInstance>(null);
  const contentRef = useRef<ViewInstance>(null);
  const viewportHeight = useRef(0);
  const contentHeight = useRef(0);

  // The system lifts only the focused field clear of the keyboard. Once that is up, scroll on to
  // what follows the field, its submit button first, as far as the field stays in view. `visible`
  // is the height left above the keyboard.
  const above = spacing.xl + (android ? insets.top : 0);
  const scrollPastField = useCallback(
    (visible: number) => {
      const input = TextInput.State.currentlyFocusedInput();
      const content = contentRef.current;
      if (!input || !content) return;
      // Never called for a field outside this screen.
      input.measureLayout(content, (_left, fieldTop) => {
        const contentEnd = contentHeight.current - visible;
        const y = Math.max(0, Math.min(fieldTop - above, contentEnd));
        scrollRef.current?.scrollTo({ y, animated: true });
      });
    },
    [above],
  );

  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const subscription = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) =>
      // A modal sheet ends at the bottom of the screen, so the whole keyboard is over it.
      scrollPastField(viewportHeight.current - endCoordinates.height),
    );
    return () => subscription.remove();
  }, [scrollPastField]);

  const page = (
    <ScrollView
      ref={scrollRef}
      innerViewRef={contentRef}
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
      contentInsetAdjustmentBehavior="automatic"
      // iOS insets the content by the keyboard measured against where the view is on screen;
      // KeyboardAvoidingView measures against the modal sheet and fell short by the sheet's top
      // offset.
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={android ? 'on-drag' : 'interactive'}
      onLayout={(event) => {
        const { height } = event.nativeEvent.layout;
        const shrunk = height < viewportHeight.current;
        viewportHeight.current = height;
        // Android's keyboard is up before the page shrinks for it.
        if (android && shrunk) scrollPastField(height);
      }}
      onContentSizeChange={(_width, height) => {
        contentHeight.current = height;
      }}
      contentContainerStyle={{
        // Grown only to centre: grown space would count as content to scroll to past the form.
        flexGrow: centered ? 1 : undefined,
        justifyContent: centered ? 'center' : 'flex-start',
        padding: spacing.xl,
        gap: spacing.xl,
        paddingTop: spacing.xl + (android ? insets.top : 0),
        paddingBottom: spacing.xl + (android ? insets.bottom : 0),
        paddingLeft: spacing.xl + (android ? insets.left : 0),
        paddingRight: spacing.xl + (android ? insets.right : 0),
      }}
    >
      {title ? (
        <ThemedText variant="title" accessibilityRole="header">
          {title}
        </ThemedText>
      ) : null}
      {children}
    </ScrollView>
  );
  if (!android) return page;
  // Android draws edge to edge: the window does not shrink for the keyboard, so the page does.
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: colors.bgPrimary }}>
      {page}
    </KeyboardAvoidingView>
  );
}
