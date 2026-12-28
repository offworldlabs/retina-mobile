import { Pressable, View } from 'react-native';

import { Button, ThemedText } from '@/components';
import { Card } from '@/features/account/Card';
import { Notice } from '@/features/network';
import { useTheme } from '@/theme';

import { useBackgroundAlertsOn } from './background/useBackgroundAlerts';
import { ChooseOnMapButton } from './ChooseOnMapButton';
import { openLocationSettings } from './location';
import { placeText } from './model';
import { Problem } from './Problem';
import type { Alerts } from './useAlertActions';

function Choice({
  label,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { colors, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, checked: selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: spacing.lg,
        opacity: disabled ? 0.5 : 1,
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          borderRadius: 11,
          borderWidth: 2,
          alignItems: 'center',
          justifyContent: 'center',
          borderColor: selected ? colors.accent : colors.borderStrong,
        }}
      >
        {selected ? (
          <View
            style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }}
          />
        ) : null}
      </View>
      <ThemedText style={{ flexShrink: 1 }}>{label}</ThemedText>
    </Pressable>
  );
}

const TIME: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' };
const DAY: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };

/** The time of day the server last had the phone's location; the date too when not today. */
function sentText(at: number): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString(undefined, TIME);
  const today = when.toDateString() === new Date().toDateString();
  return `Last sent ${today ? time : `${when.toLocaleDateString(undefined, DAY)}, ${time}`}`;
}

function LiveDetails({ alerts }: { alerts: Alerts }) {
  const { spacing } = useTheme();
  const { view } = alerts;
  const sharedWhenClosed = useBackgroundAlertsOn();
  if (view.permission === 'denied' || view.permission === 'blocked') return null;
  let state = 'RETINA asks to use your location when you turn alerts on.';
  if (view.permission === 'granted') {
    const shared = sharedWhenClosed
      ? 'Your location is shared while the app is open, and also while it is closed.'
      : 'Your location is shared while the app is open.';
    state = view.sharing ? shared : 'Location is allowed. It is used once alerts are on.';
  } else if (view.enabled) {
    state = "RETINA hasn't been allowed to use your location yet.";
  }
  return (
    <View style={{ gap: spacing.xs }}>
      <ThemedText color="secondary">{state}</ThemedText>
      {view.sharing && view.lastSentAt !== null ? (
        <ThemedText color="secondary">{sentText(view.lastSentAt)}</ThemedText>
      ) : null}
    </View>
  );
}

/** The two ways to set a fixed place; each one is saved or held as the alerts' state needs. */
function PlaceActions({ alerts }: { alerts: Alerts }) {
  const { busy, locating, saveCurrentPlace } = alerts;
  return (
    <>
      <Button label="Use my current location" disabled={busy} onPress={saveCurrentPlace} />
      {locating ? (
        <ThemedText variant="caption" color="secondary" accessibilityLiveRegion="polite">
          Finding your location...
        </ThemedText>
      ) : null}
      <ChooseOnMapButton disabled={busy} />
    </>
  );
}

function FixedDetails({ alerts }: { alerts: Alerts }) {
  const { spacing } = useTheme();
  const { view, busy, removePlace } = alerts;
  return (
    <View style={{ gap: spacing.md }}>
      <ThemedText>{view.place ? placeText(view.place) : 'No place set'}</ThemedText>
      {view.placeHeld ? (
        <ThemedText color="secondary">
          This place stays on your phone until you turn alerts on.
        </ThemedText>
      ) : null}
      <PlaceActions alerts={alerts} />
      {!view.enabled && view.place ? (
        <Button label="Remove place" variant="secondary" disabled={busy} onPress={removePlace} />
      ) : null}
    </View>
  );
}

function denialText(live: boolean, blocked: boolean): string {
  if (!live) {
    return "RETINA can't read your location. Allow it in your phone's settings, or choose a place on the map.";
  }
  return blocked
    ? "Location is turned off for RETINA, so alerts can't follow you. Turn it on in your phone's settings, or use a fixed place."
    : "Location wasn't allowed, so alerts can't follow you. Allow it in your phone's settings, or use a fixed place.";
}

/** Live alerts that cannot share yet: allow the location, or use a fixed place instead. */
function LiveWays({ alerts }: { alerts: Alerts }) {
  const { view, busy, offering, allowLocation, pickFixed } = alerts;
  const canAllow = view.enabled && view.asksPermission;
  return (
    <>
      {canAllow ? <Button label="Allow location" disabled={busy} onPress={allowLocation} /> : null}
      {offering ? (
        <PlaceActions alerts={alerts} />
      ) : (
        <Button
          label="Use a fixed place instead"
          variant={canAllow ? 'secondary' : 'primary'}
          disabled={busy}
          onPress={pickFixed}
        />
      )}
    </>
  );
}

/** Location is refused: what that means here, and the ways on. */
function Denial({ alerts, blocked }: { alerts: Alerts; blocked: boolean }) {
  const { spacing } = useTheme();
  const live = alerts.view.mode === 'live';
  return (
    <View style={{ gap: spacing.md }}>
      <Notice tone="warning" text={denialText(live, blocked)} />
      {live ? <LiveWays alerts={alerts} /> : null}
      <Button
        label="Open phone settings"
        variant="secondary"
        onPress={() => void openLocationSettings()}
      />
    </View>
  );
}

/** Whether alerts follow the phone or one saved place, and what each needs. */
export function WhereFromCard({ alerts }: { alerts: Alerts }) {
  const { spacing } = useTheme();
  const { view, busy, denial, offering, problem, pickLive, pickFixed } = alerts;
  const live = view.mode === 'live';
  return (
    <Card title="Where from">
      <View accessibilityRole="radiogroup" accessibilityLabel="Where from">
        <Choice label="My location" selected={live} disabled={busy} onPress={pickLive} />
        <Choice label="A fixed place" selected={!live} disabled={busy} onPress={pickFixed} />
      </View>
      <View style={{ gap: spacing.md }}>
        {live ? <LiveDetails alerts={alerts} /> : <FixedDetails alerts={alerts} />}
        {denial ? (
          <Denial alerts={alerts} blocked={denial.blocked} />
        ) : live && (offering || (view.enabled && view.asksPermission)) ? (
          <LiveWays alerts={alerts} />
        ) : null}
        {problem?.area === 'where' ? <Problem text={problem.text} /> : null}
      </View>
    </Card>
  );
}
