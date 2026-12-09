/// <reference types="jest" />
import type { AlertSettings } from '@/api/anomalyAlerts';

import {
  alertsViewOf,
  backgroundAskAndroid,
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

test('the Account tab line says off, on from where, or that the server has no alerts', () => {
  const on = { enabled: true };
  expect(summaryOf(readyOf({}, 'granted'))).toBe('Off');
  expect(summaryOf(readyOf(on, 'granted'))).toBe('On, my location');
  expect(summaryOf(readyOf({ ...on, mode: 'fixed', fixed_location: PLACE }, 'unknown'))).toBe(
    'On, fixed place',
  );
  expect(summaryOf({ kind: 'unavailable' })).toBe('Not available on this server');
});

test('a saved fixed place goes with the change that turns alerts on', () => {
  const placed = readyOf({ mode: 'fixed', fixed_location: PLACE }, 'unknown');
  expect(turnOnChange(placed)).toEqual({ enabled: true, mode: 'fixed', fixed_location: PLACE });
  expect(placeText(placed.place!)).toBe('12.346, -45.679');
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

test('the Android notice states the data, purpose and when it is sent, and the step follows the Android version', () => {
  const lead =
    'RETINA collects location data to alert you to anomalous objects near you, even when the ' +
    'app is closed or not in use. Android allows only a few updates an hour, and on some phones ' +
    'swiping the app away stops them until you open the app again.';
  expect(backgroundAskAndroid(34)).toBe(
    `${lead} Android will open its settings: choose 'Allow all the time'.`,
  );
  expect(backgroundAskAndroid(29)).toBe(`${lead} Android will ask: choose 'Allow all the time'.`);
  expect(backgroundAskAndroid(28)).toBe(lead);
});
