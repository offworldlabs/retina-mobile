import { Camera, Map as MapView, type MapRef } from '@maplibre/maplibre-react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { alertSettingsQuery, updateAlertSettings } from '@/api';
import { Button, ThemedText } from '@/components';
import { cartoApiKey } from '@/config/env';
import type { ViewInstance } from '@/features/account/KeyboardScrollView';
import { errorTextOf } from '@/features/account/model';
import {
  DEFAULT_BASEMAP,
  basemapAttribution,
  basemapStyle,
  loadBasemapChoice,
  type BasemapId,
} from '@/features/map/basemap';
import { useLastMapBox } from '@/features/map/link';
import { KeyboardFrameContext, type KeyboardFrame } from '@/features/nodes/detail/keyboard';
import { useTheme } from '@/theme';

import { getDraftPlace, setDraftPlace } from './draftPlace';
import { placeText } from './model';
import { placeAt, placeOf, startViewOf, type Place } from './mapCentre';
import { PlaceFields } from './PlaceFields';

// The map keeps at least this much height, so the panel under it can never squeeze it away.
const MAP_MIN_HEIGHT = 240;
// The panel scrolls inside this share of the window rather than push the map out at large text.
const PANEL_MAX_SHARE = 0.5;
// How long a press waits for a moving map to settle before it reads the centre as it is.
const SETTLE_WAIT_MS = 1500;
const CREDIT_MAX_FONT_SCALE = 1.5;
// A map settles after each pan; this long without another change before the new place is spoken.
const ANNOUNCE_DELAY_MS = 800;

// The pin: a teardrop, a square with three round corners turned 45 degrees so the fourth, sharp
// one points down. Turned about its middle, its tip lies half a diagonal below that middle.
const HEAD = 30;
const RING = 3;
const HEAD_HOLE = 10;
const TIP_BELOW_HEAD_CENTRE = HEAD * Math.SQRT1_2;
// The pin's box is as far under its tip as above it, so the tip is the middle of the box and
// centring the box in the map puts the tip at the map's centre.
const PIN_HALF_HEIGHT = HEAD / 2 + TIP_BELOW_HEAD_CENTRE;
const GROUND_DOT = 6;

const READ_FAILED = 'The map could not be read. Try again.';
const MAP_LABEL = 'Map for choosing a place';
const MAP_HINT =
  'The pin marks the place. Move the map to change it, or type the coordinates under the map.';

/**
 * The basemap as the live map picks it: the one chosen by hand, else the theme's. Undefined while
 * the saved choice is read, so the map never opens on one basemap only to swap to another.
 */
function useBasemap(): BasemapId | undefined {
  const { scheme } = useTheme();
  const [handPicked, setHandPicked] = useState<BasemapId | null | undefined>(undefined);
  useEffect(() => {
    let mounted = true;
    const restore = (choice: BasemapId | null) => {
      if (mounted) setHandPicked(choice);
    };
    loadBasemapChoice().then(restore, () => restore(null));
    return () => {
      mounted = false;
    };
  }, []);
  return handPicked === undefined ? undefined : (handPicked ?? DEFAULT_BASEMAP[scheme]);
}

/** Listeners to one event: `add` subscribes one and returns the unsubscribe, `call` calls them all. */
function listeners() {
  const set = new Set<() => void>();
  return {
    add: (listener: () => void) => {
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    call: () => set.forEach((listener) => listener()),
  };
}

function openLink(url: string) {
  Linking.openURL(url).catch(() => {
    // No app can open it; the credit stays on screen as text.
  });
}

/** The basemap's credit, each provider's name opening its terms. */
function Credit({ basemap }: { basemap: BasemapId }) {
  const { colors, spacing } = useTheme();
  const { links } = basemapAttribution(basemap);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md }}>
      {links.map(({ label, url }) => (
        <Pressable
          key={url}
          accessibilityRole="link"
          accessibilityLabel={label}
          hitSlop={{ top: 14, bottom: 14, left: spacing.md, right: spacing.md }}
          onPress={() => openLink(url)}
        >
          <ThemedText
            variant="micro"
            maxFontSizeMultiplier={CREDIT_MAX_FONT_SCALE}
            style={{ color: colors.textPrimary, textDecorationLine: 'underline' }}
          >
            {label}
          </ThemedText>
        </Pressable>
      ))}
    </View>
  );
}

/** The pin over the map, its tip on the map's centre; it never takes a touch. */
function CentrePin() {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}
    >
      <View style={{ width: HEAD, height: PIN_HALF_HEIGHT * 2 }}>
        <View
          style={{
            position: 'absolute',
            left: (HEAD - GROUND_DOT) / 2,
            top: PIN_HALF_HEIGHT - GROUND_DOT / 2,
            width: GROUND_DOT,
            height: GROUND_DOT,
            borderRadius: GROUND_DOT / 2,
            backgroundColor: colors.textPrimary,
            opacity: 0.45,
          }}
        />
        <View
          style={{
            width: HEAD,
            height: HEAD,
            alignItems: 'center',
            justifyContent: 'center',
            borderTopLeftRadius: HEAD / 2,
            borderTopRightRadius: HEAD / 2,
            borderBottomLeftRadius: HEAD / 2,
            borderBottomRightRadius: 0,
            borderWidth: RING,
            borderColor: colors.bgCard,
            backgroundColor: colors.accent,
            transform: [{ rotate: '45deg' }],
          }}
        >
          <View
            style={{
              width: HEAD_HOLE,
              height: HEAD_HOLE,
              borderRadius: HEAD_HOLE / 2,
              backgroundColor: colors.bgCard,
            }}
          />
        </View>
      </View>
    </View>
  );
}

type PlaceMapProps = {
  email: string;
  basemap: BasemapId;
  /** The saved place, if there is one; it only decides where the map opens. */
  saved: Place | null;
};

function PlaceMap({ email, basemap, saved }: PlaceMapProps) {
  const { scheme, colors, spacing } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const lastBox = useLastMapBox();
  const mapRef = useRef<MapRef>(null);
  const frameRef = useRef<ViewInstance>(null);
  const panelRef = useRef<ScrollViewInstance>(null);
  // The panel's top in window coordinates: the map above it gives way to the keyboard, so it moves.
  const [panelTop, setPanelTop] = useState(0);
  const [panelLaidOut] = useState(listeners);
  const [panelDragged] = useState(listeners);
  // Where the typed coordinates scroll, for keeping them clear of the keyboard.
  const panelFrame = useMemo<KeyboardFrame>(
    () => ({ top: panelTop, topInset: insets.top, onScrollLayout: panelLaidOut.add }),
    [panelTop, insets.top, panelLaidOut],
  );
  // The screen's top in window coordinates: below the header, where the keyboard's offset starts.
  const [frameTop, setFrameTop] = useState(0);
  // The camera reads its start once, so it is decided once.
  const [start] = useState(() => startViewOf(saved, lastBox));
  const mapStyle = useMemo(() => basemapStyle(basemap, cartoApiKey, scheme), [basemap, scheme]);

  const [centre, setCentre] = useState<Place | null>(() => placeAt(...start.center));
  // The last centre the map itself reported, for a press whose own read fails.
  const reported = useRef<Place | null>(null);
  const moving = useRef(false);
  const waiters = useRef<(() => void)[]>([]);
  const mounted = useRef(true);
  const pending = useRef(false);
  // Android's native map has no centre to read, and throws instead of answering, until it loads.
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const done of [...waiters.current]) done();
    };
  }, []);

  // What a screen reader says once the pin has been still for a moment, never for the same text.
  const pinText = centre ? `Place under the pin: ${placeText(centre)}` : null;
  const spoken = useRef(pinText);
  useEffect(() => {
    if (!pinText || pinText === spoken.current) return;
    const timer = setTimeout(() => {
      spoken.current = pinText;
      AccessibilityInfo.announceForAccessibility(pinText);
    }, ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pinText]);

  const show = (place: Place | null): Place | null => {
    if (!place) return null;
    reported.current = place;
    setCentre((now) => (now?.lat === place.lat && now?.lon === place.lon ? now : place));
    return place;
  };

  // The map's own read of its centre, [longitude, latitude]. Null when the map cannot answer.
  const readCentre = async (): Promise<Place | null> => {
    try {
      return show(placeOf(await mapRef.current?.getCenter()));
    } catch {
      return null;
    }
  };

  const settled = () =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(done, SETTLE_WAIT_MS);
      function done() {
        clearTimeout(timer);
        waiters.current = waiters.current.filter((waiter) => waiter !== done);
        resolve();
      }
      waiters.current.push(done);
    });

  // A map still gliding has no place yet: the one under the pin is where it stops.
  const readPin = async () => {
    if (moving.current) await settled();
    return (await readCentre()) ?? reported.current;
  };

  // The place goes to the server while alerts are on. While they are off the server answers a fixed
  // place with 200 and keeps none, so it waits on the phone and goes with the opt-in.
  const submit = async (read: () => Promise<Place | null>) => {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setError(null);
    let leaving = false;
    try {
      const place = await read();
      if (!place) {
        setError(READ_FAILED);
        return;
      }
      const { queryKey } = alertSettingsQuery(email);
      // A read already on its way would land after the save and bring the old place back.
      await queryClient.cancelQueries({ queryKey });
      const { enabled } = await queryClient.ensureQueryData(alertSettingsQuery(email));
      const answer = enabled
        ? await updateAlertSettings({ mode: 'fixed', fixed_location: place })
        : null;
      if (answer) queryClient.setQueryData(queryKey, answer);
      // An answer without the place means alerts went off since the settings were read.
      setDraftPlace(answer?.fixed_location ? null : place);
      // Gone already (back was pressed during the save): the place is saved, and going back
      // again would leave the screen underneath.
      if (!mounted.current) return;
      if (router.canGoBack()) router.back();
      else router.replace('/account/alerts');
      // The button stays off while the screen goes, so a second tap cannot go back twice.
      leaving = true;
    } catch (failure) {
      if (mounted.current) setError(errorTextOf(failure));
    } finally {
      if (!leaving) {
        pending.current = false;
        if (mounted.current) setSaving(false);
      }
    }
  };

  return (
    <View
      ref={frameRef}
      style={{ flex: 1, backgroundColor: colors.bgPrimary }}
      onLayout={() => frameRef.current?.measureInWindow((_x, y) => setFrameTop(y))}
    >
      <KeyboardAvoidingView
        behavior="padding"
        keyboardVerticalOffset={frameTop}
        style={{ flex: 1 }}
      >
        <View style={{ flex: 1, minHeight: MAP_MIN_HEIGHT }}>
          <MapView
            ref={mapRef}
            accessible
            accessibilityLabel={MAP_LABEL}
            accessibilityHint={MAP_HINT}
            style={{ flex: 1 }}
            mapStyle={mapStyle}
            attribution={false}
            logo={false}
            touchPitch={false}
            touchRotate={false}
            onDidFinishLoadingMap={() => {
              setLoaded(true);
              void readCentre();
            }}
            onRegionWillChange={() => {
              moving.current = true;
            }}
            onRegionDidChange={(event) => {
              moving.current = false;
              // Android leaves the viewport out of the event when the camera has no target.
              show(placeOf(event.nativeEvent.center));
              for (const done of [...waiters.current]) done();
            }}
          >
            <Camera initialViewState={start} />
          </MapView>
          <CentrePin />
        </View>
        <ScrollView
          ref={panelRef}
          onLayout={() => {
            panelRef.current?.measureInWindow((_x, y) => setPanelTop(y));
            panelLaidOut.call();
          }}
          onScrollBeginDrag={panelDragged.call}
          bounces={false}
          keyboardShouldPersistTaps="handled"
          style={{
            flexGrow: 0,
            maxHeight: Math.round(windowHeight * PANEL_MAX_SHARE),
            backgroundColor: colors.bgCard,
            borderTopWidth: 1,
            borderTopColor: colors.border,
          }}
          contentContainerStyle={{
            gap: spacing.md,
            paddingHorizontal: spacing.xl,
            paddingTop: spacing.xl,
            paddingBottom: Math.max(insets.bottom, spacing.xl),
          }}
        >
          <ThemedText color="secondary">Move the map to put the pin on the place.</ThemedText>
          <ThemedText variant="heading">{pinText ?? 'Place under the pin: …'}</ThemedText>
          <Credit basemap={basemap} />
          {error ? (
            <ThemedText color="error" accessibilityRole="alert">
              {error}
            </ThemedText>
          ) : null}
          <Button
            label="Use this place"
            accessibilityLabel="Use this place"
            disabled={saving || !loaded}
            onPress={() => void submit(readPin)}
          />
          <KeyboardFrameContext.Provider value={panelFrame}>
            <PlaceFields
              disabled={saving}
              onUse={(place) => void submit(async () => place)}
              scrollRef={panelRef}
              onPanelDrag={panelDragged.add}
            />
          </KeyboardFrameContext.Provider>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/**
 * Where anomaly alerts look, picked on a map: the pin stays at the middle of the map, the map
 * moves under it, and one button saves the place under the pin. Needs a signed-in account.
 */
export function PlacePicker({ email }: { email: string }) {
  const { colors, spacing } = useTheme();
  const settings = useQuery(alertSettingsQuery(email));
  const basemap = useBasemap();

  // The camera reads its start once, so the map waits for the saved place and the saved basemap.
  // A failed read means no saved place: the map opens on the live map's view instead.
  const reading = settings.isPending && settings.fetchStatus === 'fetching';
  if (basemap === undefined || reading) {
    return (
      <View
        style={{
          flex: 1,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: colors.bgPrimary,
        }}
      >
        <ActivityIndicator color={colors.accent} />
      </View>
    );
  }
  if (settings.data?.available === false) {
    return (
      <View style={{ flex: 1, padding: spacing.xl, backgroundColor: colors.bgPrimary }}>
        <ThemedText>Anomaly alerts are not switched on for this server.</ThemedText>
      </View>
    );
  }
  // The place chosen while alerts are off counts as the saved one for where the map opens.
  const saved = settings.data?.fixed_location ?? getDraftPlace();
  return <PlaceMap email={email} basemap={basemap} saved={saved} />;
}
