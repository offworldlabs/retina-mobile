/// <reference types="jest" />
import type { AlertSettings } from '@/api/anomalyAlerts';

import {
  alertsViewOf,
  parseRangeKm,
  placeText,
  summaryOf,
  turnOnChange,
  type LocationPermission,
  type ReadyAlertsView,
} from '../model';

// A place in the open ocean, made up for the tests.
const PLACE = { lat: 12.3456, lon: -45.6789 };

const OFF: AlertSettings = {
  enabled: false,
  mode: 'live',
  fixed_location: null,
  max_distance_km: null,
  max_range_km: 20,
  live_location_at: null,
  available: true,
};

function readyOf(changes: Partial<AlertSettings>, permission: LocationPermission): ReadyAlertsView {
  const view = alertsViewOf({ ...OFF, ...changes }, permission);
  if (view.kind !== 'ready') throw new Error(`Expected a ready view, got ${view.kind}.`);
  return view;
}

test('alerts are off until the server says they are on, whatever the phone allows', () => {
  const view = readyOf({}, 'granted');
  expect(view).toMatchObject({ enabled: false, mode: 'live', sharing: false, rangeKm: null });
  expect(summaryOf(view)).toBe('Off');
  expect(alertsViewOf(undefined, 'granted')).toEqual({ kind: 'loading' });
});

test('live alerts share the location only while on and allowed', () => {
  const on = { enabled: true, live_location_at: 1_700_000_000 };
  const view = readyOf(on, 'granted');
  expect(view).toMatchObject({ sharing: true, asksPermission: false, turnOnBlock: null });
  expect(view.lastSentAt).toBe(1_700_000_000_000);
  expect(summaryOf(view)).toBe('On, my location');
  expect(readyOf(on, 'denied').sharing).toBe(false);
});

test('a fixed place needs a saved place before alerts can be turned on', () => {
  const noPlace = readyOf({ mode: 'fixed' }, 'unknown');
  expect(noPlace).toMatchObject({ turnOnBlock: 'no-place', asksPermission: false });
  expect(turnOnChange(noPlace)).toBeNull();

  const placed = readyOf({ mode: 'fixed', fixed_location: PLACE }, 'unknown');
  expect(turnOnChange(placed)).toEqual({ enabled: true, mode: 'fixed' });
  expect(placeText(placed.place!)).toBe('12.346, -45.679');
  expect(
    summaryOf(readyOf({ enabled: true, mode: 'fixed', fixed_location: PLACE }, 'unknown')),
  ).toBe('On, fixed place');
});

test('an unavailable server shows no controls', () => {
  const view = alertsViewOf({ ...OFF, enabled: true, available: false }, 'granted');
  expect(view).toEqual({ kind: 'unavailable' });
  expect(summaryOf(view)).toBe('Not available on this server');
});

test('a blocked permission stops turning on live alerts while a denied one still allows it', () => {
  const blocked = readyOf({}, 'blocked');
  expect(blocked.turnOnBlock).toBe('permission-blocked');
  expect(turnOnChange(blocked)).toBeNull();

  const denied = readyOf({}, 'denied');
  expect(denied).toMatchObject({ asksPermission: true, turnOnBlock: null });
  expect(turnOnChange(denied)).toEqual({ enabled: true, mode: 'live' });
});

test('the distance limit takes a comma, rounds to 2 decimals and stays between 0 and the maximum', () => {
  expect(parseRangeKm('  ', 20)).toEqual({ ok: true, value: null });
  expect(parseRangeKm('2,5', 20)).toEqual({ ok: true, value: 2.5 });
  expect(parseRangeKm(' 7.126 ', 20)).toEqual({ ok: true, value: 7.13 });
  expect(parseRangeKm('20', 20)).toEqual({ ok: true, value: 20 });
  for (const text of ['0', '-3', 'abc', '0.001']) {
    expect(parseRangeKm(text, 20)).toEqual({ ok: false, message: 'Enter a distance above 0 km.' });
  }
  expect(parseRangeKm('20.5', 20)).toEqual({ ok: false, message: 'Enter 20 km or less.' });
  expect(parseRangeKm('8', 7.5)).toEqual({ ok: false, message: 'Enter 7.5 km or less.' });
});
