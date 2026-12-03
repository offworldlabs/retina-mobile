import { createContext, useContext, useEffect, useRef, type RefObject } from 'react';
import {
  Dimensions,
  Keyboard,
  type HostInstance,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from 'react-native';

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

/**
 * Holds a form in place on screen while `active` (its field has focus) when content above it in
 * the page's scroll area changes height, such as a line of text that wraps again: the page scrolls
 * by the same distance at once, so everything from the form down stays where it was. It does so
 * when the field was in sight, between the top of the visible area (the scroll area's top or the
 * status bar's bottom, whichever is lower) and the keyboard, so the field and the buttons under it
 * pass under neither; and when the form's top was at or above the top of the visible area, so the
 * change lay wholly above what is on screen, which stays as the user left it, the field out of
 * view. A form whose top was on screen with the field out of sight, under the keyboard, is left
 * to move. Nothing scrolls the field back into view or scrolls for room to spare. The keyboard
 * coming up or going down moves nothing inside the scroll content, so it is left to
 * useKeyboardReveal.
 *
 * Returns the onLayout for the form's outermost view, a direct child of the scroll content. Its
 * layout event carries its place in the content and fires when that place changes, which the
 * field's and the buttons' own events do not: their place inside the form stays the same.
 */
export function useKeepInPlace(
  scrollRef: RefObject<ScrollViewInstance | null>,
  first: RefObject<HostInstance | null>,
  active: boolean,
): (event: LayoutChangeEvent) => void {
  const frame = useContext(KeyboardFrameContext);
  const placed = useRef<number | null>(null);

  return ({ nativeEvent }) => {
    const { y } = nativeEvent.layout;
    const shift = placed.current === null ? 0 : y - placed.current;
    placed.current = y;
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    const field = first.current;
    if (!active || !shift || !scroll || !content || !field) return;
    field.measureLayout(content, (_left, contentTop) => {
      field.measureInWindow((_x, top, _width, height) => {
        // The scroll offset is unchanged, so the field sat `shift` higher before the content moved,
        // and the form's top sat above it by the field's depth in the form, `contentTop - y`.
        const was = top - shift;
        const formWas = was - (contentTop - y);
        const visibleTop = Math.max(frame.top, frame.topInset);
        const keyboardTop = Keyboard.metrics()?.screenY ?? Dimensions.get('window').height;
        const fieldInSight = was + height > visibleTop && was < keyboardTop;
        if (!fieldInSight && formWas > visibleTop) return;
        scroll.scrollTo({ y: frame.top + contentTop - was, animated: false });
      });
    });
  };
}
