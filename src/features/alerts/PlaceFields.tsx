import { useCallback, useContext, useEffect, useRef, useState, type RefObject } from 'react';
import {
  AccessibilityInfo,
  Keyboard,
  Platform,
  View,
  type KeyboardEvent,
  type ScrollViewInstance,
} from 'react-native';

import { Button } from '@/components';
import type { ViewInstance } from '@/features/account/KeyboardScrollView';
import { TextField } from '@/features/account/TextField';
import {
  KeyboardFrameContext,
  keyboardRevealOffset,
  useKeepInPlace,
} from '@/features/nodes/detail/keyboard';
import { useTheme } from '@/theme';

import { placeAt, type Place } from './mapCentre';

const LATITUDE_RANGE = 'Enter a latitude between -90 and 90.';
const LONGITUDE_RANGE = 'Enter a longitude between -180 and 180.';
// Plain decimal degrees with one decimal mark, a point or a comma, and an optional sign.
const DEGREES = /^[-+]?(\d+[.,]?\d*|[.,]\d+)$/;
// Only these two keyboards have a minus key; the decimal pad has none.
const KEYBOARD = Platform.select({ ios: 'numbers-and-punctuation', default: 'numeric' } as const);

/** Degrees as typed, or null when they are not a number within the limit either way. */
function parseDegrees(text: string, limit: number): number | null {
  // The typographic minus is what some keyboards put on the minus key.
  const plain = text.trim().replace('−', '-');
  if (!DEGREES.test(plain)) return null;
  const value = Number(plain.replace(',', '.'));
  return Math.abs(value) <= limit ? value : null;
}

type Field = 'latitude' | 'longitude';

type Props = {
  /** True while a save is under way. */
  disabled: boolean;
  /** Called with a valid place, rounded as the map's own centre is. */
  onUse: (place: Place) => void;
  /** The panel these fields scroll in; KeyboardFrameContext says where it is. */
  scrollRef: RefObject<ScrollViewInstance | null>;
  /** Calls `listener` each time the user starts to drag the panel; returns the unsubscribe. */
  onPanelDrag: (listener: () => void) => () => void;
};

/**
 * The way to choose a place without the map: two fields for the coordinates, shown on demand so
 * the panel stays short at large text, and a button that hands a valid place on.
 *
 * While a field has focus, its box, where the text goes, and the button under it are kept clear
 * of the keyboard, its predictions bar included. When the room under the panel's top is too short
 * for both, the box starts at the panel's top and the button is a short scroll away. The label
 * over the box may pass under the panel's top: the box carries the same name for screen readers.
 * They are placed when the keyboard comes up, when focus moves with it up, and when the keyboard
 * or the panel changes size, until the user drags the panel: from then on nothing pulls the
 * field back.
 */
export function PlaceFields({ disabled, onUse, scrollRef, onPanelDrag }: Props) {
  const { spacing } = useTheme();
  const { topInset, onScrollLayout } = useContext(KeyboardFrameContext);
  const [open, setOpen] = useState(false);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [latError, setLatError] = useState<string | null>(null);
  const [lonError, setLonError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  // The whole form, and the part of it from the longitude down: the part from the field with
  // focus, its label at the top and the button at the bottom, is the one kept in view.
  const form = useRef<ViewInstance>(null);
  const fromLongitude = useRef<ViewInstance>(null);
  const keeping = useRef<ViewInstance | null>(null);
  const focusedField = useRef<Field>('latitude');
  // How far down its part each field's box starts, under the label.
  const boxTop = useRef<Record<Field, number>>({ latitude: 0, longitude: 0 });
  // The keyboard's top in window coordinates while it is up.
  const keyboardTop = useRef<number | null>(null);
  // Whether the keyboard still places the kept part: from a focus until the user drags the panel.
  const following = useRef(false);
  const keepInPlace = useKeepInPlace(scrollRef, keeping, focused);

  const reveal = useCallback(() => {
    const scroll = scrollRef.current;
    const content = scroll?.getInnerViewRef();
    const part = keeping.current;
    const keyboard = keyboardTop.current;
    if (!scroll || !content || !part || keyboard === null) return;
    const below = boxTop.current[focusedField.current];
    scroll.measureInWindow((_x, panelTop, _width, panelHeight) => {
      part.measureLayout(content, (_left, contentTop) => {
        part.measureInWindow((_partX, partTop, _partWidth, height) => {
          const top = partTop + below;
          const visibleTop = Math.max(panelTop, topInset);
          const y =
            keyboardRevealOffset({
              top,
              bottom: partTop + height,
              contentTop: contentTop + below,
              // The panel ends at the keyboard once it has made room for it; on iOS it makes room
              // as the keyboard shows, not as it changes height.
              keyboardTop: Math.min(keyboard, panelTop + panelHeight),
              frameTop: panelTop,
              topInset,
            }) ??
            // A box partly above the panel's top comes down to it.
            (top < visibleTop ? panelTop + contentTop + below - visibleTop : null);
          if (y !== null) scroll.scrollTo({ y, animated: true });
        });
      });
    });
  }, [scrollRef, topInset]);

  useEffect(() => {
    if (!open) return;
    keyboardTop.current = Keyboard.metrics()?.screenY ?? null;
    const follow = () => {
      if (following.current) reveal();
    };
    const placed = ({ endCoordinates }: KeyboardEvent) => {
      keyboardTop.current = endCoordinates.screenY;
      follow();
    };
    const gone = () => {
      keyboardTop.current = null;
    };
    const subscriptions = [
      // Android sends it again each time the keyboard changes height.
      Keyboard.addListener('keyboardDidShow', placed),
      // iOS, as the predictions bar comes or goes, and after the keyboard has left.
      Keyboard.addListener('keyboardDidChangeFrame', (event) => {
        if (keyboardTop.current !== null) placed(event);
      }),
      // On iOS the panel takes its height back as the keyboard starts to leave: that places nothing.
      Keyboard.addListener('keyboardWillHide', gone),
      Keyboard.addListener('keyboardDidHide', gone),
    ];
    // The panel shrinks for the keyboard, on Android only once it is up.
    const laidOut = onScrollLayout(follow);
    const dragged = onPanelDrag(() => {
      following.current = false;
    });
    return () => {
      subscriptions.forEach((subscription) => subscription.remove());
      laidOut();
      dragged();
    };
  }, [open, reveal, onScrollLayout, onPanelDrag]);

  const focus = (field: Field) => {
    focusedField.current = field;
    keeping.current = field === 'latitude' ? form.current : fromLongitude.current;
    following.current = true;
    setFocused(true);
    // Focus moving from the other field with the keyboard up need bring no keyboard event.
    reveal();
  };

  const submit = () => {
    const latitude = parseDegrees(lat, 90);
    const longitude = parseDegrees(lon, 180);
    const latProblem = latitude === null ? LATITUDE_RANGE : null;
    const lonProblem = longitude === null ? LONGITUDE_RANGE : null;
    setLatError(latProblem);
    setLonError(lonProblem);
    if (latitude === null || longitude === null) {
      // Android reads an error out through the field's live region; iOS needs telling.
      const told = [latProblem, lonProblem].filter(Boolean).join(' ');
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(told);
      return;
    }
    const place = placeAt(longitude, latitude);
    if (place) onUse(place);
  };

  // Holds the focused form still when content above it in the panel changes height.
  return (
    <View style={{ gap: spacing.md }} onLayout={keepInPlace}>
      <Button
        variant="secondary"
        label="Type coordinates"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((now) => !now)}
      />
      {open ? (
        <View ref={form} style={{ gap: spacing.md }}>
          <TextField
            label="Latitude"
            value={lat}
            onChangeText={(text) => {
              setLat(text);
              setLatError(null);
            }}
            onFocus={() => focus('latitude')}
            onBlur={() => setFocused(false)}
            onLayout={({ nativeEvent }) => {
              boxTop.current.latitude = nativeEvent.layout.y;
            }}
            keyboardType={KEYBOARD}
            autoCorrect={false}
            error={latError}
          />
          {/* Moves, or grows, as an error shows under a field: the button stays clear. */}
          <View
            ref={fromLongitude}
            style={{ gap: spacing.md }}
            onLayout={() => {
              if (following.current) reveal();
            }}
          >
            <TextField
              label="Longitude"
              value={lon}
              onChangeText={(text) => {
                setLon(text);
                setLonError(null);
              }}
              onFocus={() => focus('longitude')}
              onBlur={() => setFocused(false)}
              onLayout={({ nativeEvent }) => {
                boxTop.current.longitude = nativeEvent.layout.y;
              }}
              keyboardType={KEYBOARD}
              autoCorrect={false}
              onSubmitEditing={submit}
              error={lonError}
            />
            <Button label="Use these coordinates" disabled={disabled} onPress={submit} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
