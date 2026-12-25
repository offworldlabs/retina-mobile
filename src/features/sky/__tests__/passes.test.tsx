/// <reference types="jest" />
import { act, createElement } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { createRoot } from 'test-renderer';

import { useAppActive } from '@/features/map/useLiveAircraft';

import { PassesScreen } from '../PassesScreen';
import type { SatelliteElements } from '../satellites/elements';
import * as passes from '../satellites/passes';
import { useObserver } from '../useObserver';
import { useSatellites } from '../useSatellites';
import { useSkySources } from '../useSkySources';

jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
}));
// What the phone and the server answer; the pass search itself is the real one.
jest.mock('../useObserver', () => ({ useObserver: jest.fn() }));
jest.mock('../useSatellites', () => ({ useSatellites: jest.fn() }));
jest.mock('../useSkySources', () => ({ useSkySources: jest.fn() }));
jest.mock('@/features/map/useLiveAircraft', () => ({ useAppActive: jest.fn() }));

// The ISS element set of a CelesTrak GROUP=visual answer, as the sky satellites route sends it.
const ISS: SatelliteElements = {
  OBJECT_NAME: 'ISS (ZARYA)',
  OBJECT_ID: '1998-067A',
  EPOCH: '2026-12-10T20:56:53.891808',
  MEAN_MOTION: 15.49825926,
  ECCENTRICITY: 0.0007214,
  INCLINATION: 51.6304,
  RA_OF_ASC_NODE: 145.6523,
  ARG_OF_PERICENTER: 116.1012,
  MEAN_ANOMALY: 244.072,
  EPHEMERIS_TYPE: 0,
  CLASSIFICATION_TYPE: 'U',
  NORAD_CAT_ID: 25544,
  ELEMENT_SET_NO: 999,
  REV_AT_EPOCH: 59914,
  BSTAR: 0.00014332,
  MEAN_MOTION_DOT: 7.686e-5,
  MEAN_MOTION_DDOT: 0,
};
const initialMetrics = {
  frame: { x: 0, y: 0, width: 400, height: 800 },
  insets: { top: 0, left: 0, right: 0, bottom: 0 },
};
type Node = { props: Record<string, any>; children: (Node | string)[] };
const textsIn = (node: Node | string): string[] =>
  typeof node === 'string' ? [node] : node.children.flatMap(textsIn);
let root: ReturnType<typeof createRoot>;
const screen = () =>
  createElement(SafeAreaProvider, { initialMetrics }, createElement(PassesScreen));
const serverSays = (satellites: 'on' | 'off' | 'unknown', why?: 'asking' | 'failed') =>
  jest.mocked(useSkySources).mockReturnValue({
    satellites,
    balloons: satellites,
    launches: satellites,
    unknownBecause: why ?? null,
    satellitesLastOff: satellites === 'off',
  });
const passRows = () => root.container.queryAll((node) => node.props.testID === 'satellite-pass');

beforeEach(() => {
  jest.mocked(useAppActive).mockReturnValue(true);
  serverSays('on');
  root = createRoot();
});
afterEach(async () => {
  await act(async () => root.unmount());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('lists the visible ISS passes in words and drops each one once it has ended', async () => {
  // Only the clock is pinned, to the reference's start; the search keeps its real timers.
  jest.useFakeTimers({
    now: new Date('2026-12-10T21:00:00Z'),
    doNotFake: [
      'setTimeout',
      'clearTimeout',
      'setImmediate',
      'clearImmediate',
      'nextTick',
      'queueMicrotask',
      'performance',
    ],
  });
  // The phone's time zone is UTC.
  const DateTimeFormat = Intl.DateTimeFormat;
  jest
    .spyOn(Intl, 'DateTimeFormat')
    .mockImplementation(
      (locales, options) => new DateTimeFormat(locales, { ...options, timeZone: 'UTC' }),
    );
  // Made-up observer in the open South Atlantic, not a real place.
  jest.mocked(useObserver).mockReturnValue({
    status: 'ready',
    observer: { lat: -37.5, lon: -30.0 },
    request: jest.fn(),
  });
  jest.mocked(useSatellites).mockReturnValue({ elements: [ISS], status: 'ready', note: null });
  const search = jest.spyOn(passes, 'visiblePasses');

  await act(async () => root.render(screen()));
  await act(() => search.mock.results[0].value);

  // Skyfield 1.55: four visible passes; the first starts 21:56:19.956Z at azimuth 264.8952 and
  // ends at 152.9857, peaking at 23.5642 degrees.
  const rows = passRows();
  expect(rows).toHaveLength(4);
  expect(textsIn(rows[0])).toEqual(
    expect.arrayContaining([
      'ISS (ZARYA)',
      '21:56, Thu 10 Dec',
      'from west to south east',
      'max elevation 24°',
    ]),
  );
  expect(rows[0].props.accessibilityLabel).toMatch(
    /^ISS \(ZARYA\), starts 21:56 Thursday 10 December, from west to south east, maximum elevation 24 degrees, (magnitude -?\d+\.\d|brightness unknown)$/,
  );
  expect(search).toHaveBeenCalledTimes(1);

  // Two hours on, the next minute drops the pass that ended at 22:02:01Z and the rest stay while
  // the list is searched again from then. Skyfield 1.55: the next visible pass starts
  // 02:49:47.503Z at azimuth 210.4162, peaking at 19.2104 degrees.
  jest.setSystemTime(new Date('2026-12-10T23:00:00Z'));
  await act(async () => jest.advanceTimersByTime(60_000));
  expect(textsIn(passRows()[0])).toEqual(
    expect.arrayContaining([
      '02:49, Fri 11 Dec',
      expect.stringMatching(/^from south west to /),
      'max elevation 19°',
    ]),
  );
  expect(search).toHaveBeenCalledTimes(2);
  expect(search.mock.calls[1][2].from).toEqual(new Date('2026-12-10T23:01:00Z'));
});

it('stops locating, loading satellites and searching while the app is in the background', async () => {
  jest.mocked(useObserver).mockReturnValue({
    status: 'ready',
    observer: { lat: -37.5, lon: -30.0 },
    request: jest.fn(),
  });
  jest.mocked(useSatellites).mockReturnValue({ elements: [ISS], status: 'ready', note: null });
  const search = jest.spyOn(passes, 'visiblePasses');
  await act(async () => root.render(screen()));
  expect(useObserver).toHaveBeenLastCalledWith(true);

  jest.mocked(useAppActive).mockReturnValue(false);
  await act(async () => root.render(screen()));
  expect(useObserver).toHaveBeenLastCalledWith(false);
  expect(useSatellites).toHaveBeenLastCalledWith(false);
  expect(search.mock.calls[0][2].signal?.aborted).toBe(true);
});

it('says satellites are turned off on the server only once the server has said so', async () => {
  // Without a fix the screen offers "Try again", which would read as an outage beside that note.
  jest.mocked(useObserver).mockImplementation((active) => ({
    status: active ? 'unavailable' : 'locating',
    observer: null,
    request: jest.fn(),
  }));
  // Switched off, the server answers like one that has no satellites at the moment.
  const down = 'Satellites are not available right now.';
  jest.mocked(useSatellites).mockReturnValue({ elements: [], status: 'unavailable', note: down });
  const shown = async (...said: Parameters<typeof serverSays>) => {
    serverSays(...said);
    await act(async () => root.render(screen()));
    return textsIn(root.container);
  };

  const outage = ['Could not get your location.', 'Try again', down];
  expect(await shown('unknown', 'asking')).toEqual(['Could not get your location.', 'Try again']);
  expect(await shown('unknown', 'failed')).toEqual(outage);
  expect(await shown('off')).toEqual(['Satellites are turned off on this server.']);
  expect(await shown('on')).toEqual(outage);
});
