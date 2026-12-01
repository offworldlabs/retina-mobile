import { useEffect, type ComponentRef, type RefObject } from 'react';
import { Keyboard, Platform, type ScrollViewInstance, type View } from 'react-native';

/** How far above the keyboard the revealed view's bottom edge is kept. */
const GAP = 16;

// Measures the view inside the content and scrolls its bottom to GAP above the keyboard when the
// keyboard covers it; the page's scroll view starts at the top of the window, as RN's helper assumes.
function reveal(
  scrollRef: RefObject<ScrollViewInstance | null>,
  target: RefObject<ComponentRef<typeof View> | null>,
): void {
  const keyboard = Keyboard.metrics();
  const scroll = scrollRef.current;
  const view = target.current;
  if (Platform.OS !== 'ios' || !keyboard || !scroll || !view) return;
  view.measureInWindow((_x, y, _width, height) => {
    if (y + height + GAP <= keyboard.screenY) return;
    scroll.scrollResponderScrollNativeHandleToKeyboard(view, GAP, true);
  });
}

/**
 * Keeps `target`, a form's buttons, clear of the iOS keyboard while `active`: when the keyboard
 * comes up, and when the view moves while it is up (a message added above it), the page scrolls
 * until the view's bottom sits above the keyboard. The scroll view's
 * automaticallyAdjustKeyboardInsets only brings the caret into view, which leaves the buttons
 * under a field behind the keyboard. Android resizes its window instead and is left as it is.
 *
 * Returns the view's onLayout.
 */
export function useKeyboardReveal(
  scrollRef: RefObject<ScrollViewInstance | null>,
  target: RefObject<ComponentRef<typeof View> | null>,
  active: boolean,
): () => void {
  useEffect(() => {
    if (!active || Platform.OS !== 'ios') return;
    const shown = Keyboard.addListener('keyboardDidShow', () => reveal(scrollRef, target));
    return () => shown.remove();
  }, [active, scrollRef, target]);

  return () => reveal(scrollRef, target);
}
