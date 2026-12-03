import {
  createContext,
  type ComponentRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components';
import { useTheme } from '@/theme';

/** A mounted View, as its ref holds it. */
export type ViewInstance = ComponentRef<typeof View>;

type Target = RefObject<ViewInstance | null>;

type KeptView = {
  /** Keeps `target` above the keyboard while it is up, from now until it is released. */
  keep(target: Target): void;
  /** Stops keeping `target`, unless another view has been kept since. */
  release(target: Target): void;
};

const KeptViewContext = createContext<KeptView>({ keep: () => {}, release: () => {} });

/** What a field calls on focus and blur; outside a KeyboardScrollView it does nothing. */
export function useKeepAboveKeyboard(): KeptView {
  return useContext(KeptViewContext);
}

export type KeyboardScrollViewProps = {
  /** Shown at the top as the screen's title; a screen under a navigation header has none. */
  title?: string;
  /** Add the top safe-area inset on Android; leave off under a navigation header. */
  topInset?: boolean;
  /** Add the bottom safe-area inset on Android; leave off inside the tab bar, which already insets. */
  bottomInset?: boolean;
  children: ReactNode;
};

/**
 * The scrolling page of the account screens, with Screen's look and insets, that keeps the
 * focused field and the button that submits it above the keyboard. iOS insets the scroll by the
 * keyboard natively. Android draws edge to edge, so the window no longer shrinks for the keyboard
 * and the page shrinks itself instead. On both, the view a field asks to keep is then scrolled
 * clear of the keyboard, never so far that its top leaves the screen.
 */
export function KeyboardScrollView({
  title,
  topInset = true,
  bottomInset = false,
  children,
}: KeyboardScrollViewProps) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  const android = Platform.OS === 'android';
  const frameRef = useRef<ViewInstance>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const keptRef = useRef<Target | null>(null);
  // The keyboard's top in window coordinates while it is up.
  const keyboardTopRef = useRef<number | null>(null);
  // The page's top in window coordinates: below the header on a stacked screen.
  const [frameTop, setFrameTop] = useState(0);

  const scrollKeptIntoView = useCallback(() => {
    const view = keptRef.current?.current;
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    const keyboardTop = keyboardTopRef.current;
    if (!view || !scroll || !content || keyboardTop === null) return;
    view.measureLayout(content, (_x, contentY) => {
      view.measureInWindow((_left, top, _width, height) => {
        const under = top + height + spacing.lg - keyboardTop;
        const headroom = top - Math.max(frameTop, insets.top);
        const by = Math.min(under, headroom);
        if (by <= 0) return;
        // The scroll offset now, from where the view sits in the content and in the window.
        const offset = frameTop + contentY - top;
        scroll.scrollTo({ y: offset + by, animated: true });
      });
    });
  }, [frameTop, insets.top, spacing.lg]);

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboardTopRef.current = event.endCoordinates.screenY;
      scrollKeptIntoView();
    });
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTopRef.current = null;
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, [scrollKeptIntoView]);

  const kept = useMemo<KeptView>(
    () => ({
      keep: (target) => {
        keptRef.current = target;
        // Focus moved to another field with the keyboard already up.
        if (keyboardTopRef.current !== null) scrollKeptIntoView();
      },
      release: (target) => {
        if (keptRef.current === target) keptRef.current = null;
      },
    }),
    [scrollKeptIntoView],
  );

  return (
    <View
      ref={frameRef}
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
      onLayout={() => frameRef.current?.measureInWindow((_x, y) => setFrameTop(y))}
    >
      <KeyboardAvoidingView
        // The offset turns the page's own frame into window coordinates, where the keyboard is.
        behavior="padding"
        enabled={android}
        keyboardVerticalOffset={frameTop}
        style={{ flex: 1 }}
      >
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentInsetAdjustmentBehavior="automatic"
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={android ? 'on-drag' : 'interactive'}
          // Android shrinks the page once the keyboard is up: the kept view is placed after that.
          onLayout={() => {
            if (keyboardTopRef.current !== null) scrollKeptIntoView();
          }}
          contentContainerStyle={{
            padding: spacing.xl,
            gap: spacing.xl,
            paddingTop: spacing.xl + (android && topInset ? insets.top : 0),
            paddingBottom: spacing.xl + (android && bottomInset ? insets.bottom : 0),
            paddingLeft: spacing.xl + (android ? insets.left : 0),
            paddingRight: spacing.xl + (android ? insets.right : 0),
          }}
        >
          <KeptViewContext.Provider value={kept}>
            {title ? (
              <ThemedText variant="title" accessibilityRole="header">
                {title}
              </ThemedText>
            ) : null}
            {children}
          </KeptViewContext.Provider>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
