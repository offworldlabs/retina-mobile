import { createContext, useContext, useEffect, type RefObject } from 'react';
import { Keyboard, type HostInstance, type ScrollViewInstance } from 'react-native';

/** How far above the keyboard the kept region's bottom edge is kept. */
const GAP = 16;

/** What the page's scroll area tells the forms inside it. */
export interface KeyboardFrame {
  /** The scroll area's top edge in window coordinates. */
  top: number;
  /** The status bar's height: the page is drawn under it, and what passes behind it is hidden. */
  topInset: number;
  /** Calls `listener` each time the scroll area is laid out again; returns the unsubscribe. */
  onScrollLayout(listener: () => void): () => void;
}

export const KeyboardFrameContext = createContext<KeyboardFrame>({
  top: 0,
  topInset: 0,
  onScrollLayout: () => () => {},
});

/**
 * Where the page scrolls to keep a region clear of the keyboard, or null when it stays where it
 * is. Edges are in window coordinates, except `contentTop`, the region's top inside the scroll
 * content. The region's bottom is brought to GAP above the keyboard's top, but never so far that
 * the region's top passes under the status bar or above the scroll area: when the room above the
 * keyboard is shorter than the region, its top, where the field is, stays in sight.
 */
export function keyboardRevealOffset({
  top,
  bottom,
  contentTop,
  keyboardTop,
  frameTop,
  topInset,
}: {
  top: number;
  bottom: number;
  contentTop: number;
  keyboardTop: number;
  frameTop: number;
  topInset: number;
}): number | null {
  const under = bottom + GAP - keyboardTop;
  const headroom = top - Math.max(frameTop, topInset);
  const by = Math.min(under, headroom);
  if (by <= 0) return null;
  // The scroll offset now, from where the region's top sits in the content and in the window.
  return frameTop + contentTop - top + by;
}

// Measures the region from `first`'s top to `last`'s bottom and scrolls it clear of the keyboard,
// when the keyboard is up.
function reveal(
  scrollRef: RefObject<ScrollViewInstance | null>,
  first: RefObject<HostInstance | null>,
  last: RefObject<HostInstance | null>,
  frame: KeyboardFrame,
  keyboardTop = Keyboard.metrics()?.screenY,
): void {
  const scroll = scrollRef.current;
  const content = scroll?.getInnerViewRef();
  const firstView = first.current;
  const lastView = last.current;
  if (keyboardTop === undefined || !scroll || !content || !firstView || !lastView) return;
  firstView.measureLayout(content, (_left, contentTop) => {
    firstView.measureInWindow((_x, top) => {
      lastView.measureInWindow((_lastX, lastTop, _width, height) => {
        const y = keyboardRevealOffset({
          top,
          bottom: lastTop + height,
          contentTop,
          keyboardTop,
          frameTop: frame.top,
          topInset: frame.topInset,
        });
        if (y !== null) scroll.scrollTo({ y, animated: true });
      });
    });
  });
}

/**
 * Keeps a form's field and the buttons under it clear of the keyboard while `active`, on both
 * platforms: the region from `first`'s top (the field) to `last`'s bottom (the buttons) is scrolled
 * up until the buttons sit above the keyboard, as far as the field stays in sight. It runs when
 * the keyboard comes up; when the buttons move while it is up (a message added above them); and
 * when the page's scroll area is laid out again while it is up (Android shrinks the page for the
 * keyboard only after the event, and scrolls no further than the page's height allows).
 * On iOS the scroll view's automaticallyAdjustKeyboardInsets brings only the caret into view,
 * which leaves the buttons behind the keyboard.
 *
 * Returns `last`'s onLayout.
 */
export function useKeyboardReveal(
  scrollRef: RefObject<ScrollViewInstance | null>,
  first: RefObject<HostInstance | null>,
  last: RefObject<HostInstance | null>,
  active: boolean,
): () => void {
  const frame = useContext(KeyboardFrameContext);

  useEffect(() => {
    if (!active) return;
    const shown = Keyboard.addListener('keyboardDidShow', ({ endCoordinates }) =>
      reveal(scrollRef, first, last, frame, endCoordinates.screenY),
    );
    const laidOut = frame.onScrollLayout(() => reveal(scrollRef, first, last, frame));
    return () => {
      shown.remove();
      laidOut();
    };
  }, [active, scrollRef, first, last, frame]);

  return () => reveal(scrollRef, first, last, frame);
}
