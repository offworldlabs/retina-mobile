import { useState } from 'react';
import { AccessibilityInfo, Platform, View } from 'react-native';

import { Button } from '@/components';
import { TextField } from '@/features/account/TextField';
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

type Props = {
  /** True while a save is under way. */
  disabled: boolean;
  /** Called with a valid place, rounded as the map's own centre is. */
  onUse: (place: Place) => void;
};

/**
 * The way to choose a place without the map: two fields for the coordinates, shown on demand so
 * the panel stays short at large text, and a button that hands a valid place on.
 */
export function PlaceFields({ disabled, onUse }: Props) {
  const { spacing } = useTheme();
  const [open, setOpen] = useState(false);
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [latError, setLatError] = useState<string | null>(null);
  const [lonError, setLonError] = useState<string | null>(null);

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

  return (
    <View style={{ gap: spacing.md }}>
      <Button
        variant="secondary"
        label="Type coordinates"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((now) => !now)}
      />
      {open ? (
        <>
          <TextField
            label="Latitude"
            value={lat}
            onChangeText={(text) => {
              setLat(text);
              setLatError(null);
            }}
            keyboardType={KEYBOARD}
            autoCorrect={false}
            error={latError}
          />
          <TextField
            label="Longitude"
            value={lon}
            onChangeText={(text) => {
              setLon(text);
              setLonError(null);
            }}
            keyboardType={KEYBOARD}
            autoCorrect={false}
            onSubmitEditing={submit}
            error={lonError}
          />
          <Button label="Use these coordinates" disabled={disabled} onPress={submit} />
        </>
      ) : null}
    </View>
  );
}
