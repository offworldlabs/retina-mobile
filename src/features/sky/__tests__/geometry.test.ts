/// <reference types="jest" />
import { arrowHint, cardinalMarks, horizonLine, lookAt, project, viewportOf } from '../geometry';

// Expected values come from an independent calculation (geodetic to earth-centred by matrices,
// the camera by Rodrigues rotations of its axes), not from these functions.
const view = viewportOf(390, 844);
const pointing = (azimuth: number, elevation = 0, roll = 0) => ({ azimuth, elevation, roll });
// Horizon end points as [x, y] pairs.
const ends = (line: ReturnType<typeof horizonLine>) =>
  line && [line.from.x, line.from.y, line.to.x, line.to.y];

describe('lookAt', () => {
  const observer = { lat: 50, lon: 10 };

  it('sees a target straight above at 90 degrees, at the height as range', () => {
    const look = lookAt(observer, { ...observer, altitudeM: 8000 });
    expect(look.elevation).toBeCloseTo(90, 6);
    expect(look.rangeM).toBeCloseTo(8000, 3);
  });

  it('sees a target one degree north below the horizon, due north, never at 360', () => {
    // This observer is one where the rounding gives a tiny negative angle before the wrap.
    const look = lookAt({ lat: 40, lon: 45 }, { lat: 41, lon: 45, altitudeM: 0 });
    expect(look.azimuth).toBeLessThan(360);
    expect(((look.azimuth + 180) % 360) - 180).toBeCloseTo(0, 6);
    expect(look.elevation).toBeCloseTo(-0.5000144655, 6);
    expect(look.rangeM).toBeCloseTo(111042.851467, 3);
  });

  it('puts a due-east target on the equator at the closed-form angles', () => {
    // With a = 6378137 m, h = 3000 m and lon = 0.5 deg: east = (a + h) sin(lon) = 55685.2 m,
    // up = (a + h) cos(lon) - a = 2757.0 m.
    const look = lookAt({ lat: 0, lon: 0 }, { lat: 0, lon: 0.5, altitudeM: 3000 });
    expect(look.azimuth).toBeCloseTo(90, 6);
    expect(look.elevation).toBeCloseTo(2.834451648187, 6);
    expect(look.rangeM).toBeCloseTo(55753.428205, 3);
  });

  it('wraps a target just west of north into [0, 360)', () => {
    const look = lookAt(observer, { lat: 50.5, lon: 9.99, altitudeM: 5000 });
    expect(look.azimuth).toBeCloseTo(359.269121513, 6);
    expect(look.elevation).toBeCloseTo(4.884639075694, 6);
    expect(look.rangeM).toBeCloseTo(55867.343033, 3);
  });

  it('agrees with the server on three points', () => {
    // [lat, lon, altitude m] of the target, then the server's look() azimuth, elevation, range
    const rows: [number, number, number, number, number, number][] = [
      [50.3, 10.4, 3000, 40.43446643167253, 3.7074561454068213, 44053.91064782633],
      [49.8, 9.5, 8000, 238.4227423274003, 10.525271049011927, 43028.83118626901],
      [50.2, 10.2, 11000, 32.67347291810361, 22.44436383702359, 28668.035393199298],
    ];
    for (const [lat, lon, altitudeM, azimuth, elevation, rangeM] of rows) {
      const look = lookAt(observer, { lat, lon, altitudeM });
      expect(look.azimuth).toBeCloseTo(azimuth, 6);
      expect(look.elevation).toBeCloseTo(elevation, 6);
      expect(look.rangeM).toBeCloseTo(rangeM, 3);
    }
  });
});

describe('project', () => {
  it('sizes the field of view across the screen from the one along it', () => {
    expect(view.vFov).toBe(65);
    expect(view.hFov).toBeCloseTo(32.806833726, 6);
  });

  it('puts the pointed-at direction at the screen centre, whatever the tilt and roll', () => {
    const point = project({ azimuth: 200, elevation: 35 }, pointing(200, 35, 25), view);
    expect(point.x).toBeCloseTo(195, 6);
    expect(point.y).toBeCloseTo(422, 6);
    expect(point.inView).toBe(true);
  });

  it('puts half the field of view to the right on the right edge and above on the top edge', () => {
    const right = project(
      { azimuth: 123.4 + 16.403416863076, elevation: 0 },
      pointing(123.4),
      view,
    );
    expect(right.x / 390).toBeCloseTo(1, 6);
    expect(right.y).toBeCloseTo(422, 6);
    expect(project({ azimuth: 123.4, elevation: 32.5 }, pointing(123.4), view).y).toBeCloseTo(0, 6);
  });

  it('moves a target right of centre above it with roll +90 and below it with roll -90', () => {
    const target = { azimuth: 10, elevation: 0 };
    const up = project(target, pointing(0, 0, 90), view);
    const down = project(target, pointing(0, 0, -90), view);
    expect([up.x, up.y]).toEqual([expect.closeTo(195, 6), expect.closeTo(305.199718404, 6)]);
    expect([down.x, down.y]).toEqual([expect.closeTo(195, 6), expect.closeTo(538.800281596, 6)]);
  });

  it('places an off-axis direction when the camera is tilted up and rolled', () => {
    const point = project({ azimuth: 215, elevation: 50 }, pointing(200, 35, 25), view);
    expect(point.x).toBeCloseTo(220.216341456, 6);
    expect(point.y).toBeCloseTo(201.009040852, 6);
  });

  it('keeps a direction behind the camera out of view at (0, 0)', () => {
    expect(project({ azimuth: 180, elevation: 0 }, pointing(0), view)).toEqual({
      x: 0,
      y: 0,
      inView: false,
    });
  });
});

describe('horizonLine and cardinalMarks', () => {
  it('shows north at the centre and the horizon across the middle when level and facing north', () => {
    const marks = cardinalMarks(pointing(0), view);
    expect(marks.map((mark) => mark.label)).toEqual(['N']);
    expect(marks[0].point.x).toBeCloseTo(195, 6);
    expect(marks[0].point.y).toBeCloseTo(422, 6);
    expect(ends(horizonLine(pointing(0), view))).toEqual([
      0,
      expect.closeTo(422, 6),
      390,
      expect.closeTo(422, 6),
    ]);
  });

  it('moves the horizon down when looking up and drops it when looking steeply up', () => {
    const [, y] = ends(horizonLine(pointing(0, 30), view)) ?? [];
    expect(y).toBeCloseTo(804.441040788, 6);
    expect(horizonLine(pointing(0, 80), view)).toBeNull();
  });

  it('raises the right end of the horizon when rolled to the right', () => {
    expect(ends(horizonLine(pointing(0, 0, 10), view))).toEqual([
      0,
      expect.closeTo(456.383761238, 6),
      390,
      expect.closeTo(387.616238762, 6),
    ]);
    expect(ends(horizonLine(pointing(77, 20, 30), view))).toEqual([
      0,
      expect.closeTo(812.977612909, 6),
      390,
      expect.closeTo(587.811007925, 6),
    ]);
  });

  it('lists the compass marks in view north first, clockwise, on a wide view', () => {
    const marks = cardinalMarks(pointing(0), viewportOf(390, 844, 140));
    expect(marks.map((mark) => mark.label)).toEqual(['N', 'NE', 'NW']);
    expect(marks.map((mark) => mark.point.x)).toEqual([
      expect.closeTo(195, 6),
      expect.closeTo(348.59543886, 6),
      expect.closeTo(41.40456114, 6),
    ]);
  });
});

describe('arrowHint', () => {
  // Turn, tilt, degrees, angle (both rounded to 6 decimals) and text of a target seen from `from`.
  const hint = (azimuth: number, elevation: number, from = pointing(0)) => {
    const h = arrowHint({ azimuth, elevation }, from);
    return `${h.turn} ${h.tilt} ${+h.degrees.toFixed(6)} ${+h.angle.toFixed(6)} ${h.text}`;
  };

  it('turns the short way across north, with the arrow to the right or to the left', () => {
    expect(hint(10, 0, pointing(350))).toBe('right none 20 90 Turn right');
    expect(hint(350, 0, pointing(10))).toBe('left none 20 270 Turn left');
  });

  it('looks up for a target 40 degrees above straight ahead, with the arrow at 0, not 360', () => {
    expect(hint(0, 40)).toBe('none up 40 0 Look up');
    // From this heading the sideways component comes out as a tiny negative number.
    expect(hint(4, 40, pointing(4))).toBe('none up 40 0 Look up');
  });

  it('words the turn and tilt, and treats exactly 15 degrees as nearly in view', () => {
    const rows: [number, number, string][] = [
      [30, 0, 'right none 30 90 Turn right'],
      [330, 0, 'left none 30 270 Turn left'],
      [30, 30, 'right up 41.409622 40.893395 Turn right and up'],
      [30, -30, 'right down 41.409622 139.106605 Turn right and down'],
      [330, 30, 'left up 41.409622 319.106605 Turn left and up'],
      [330, -30, 'left down 41.409622 220.893395 Turn left and down'],
      [0, 40, 'none up 40 0 Look up'],
      [0, -40, 'none down 40 180 Look down'],
      [10, 10, 'none none 14.106044 44.561451 Nearly in view'],
      [15, 0, 'none none 15 90 Nearly in view'],
      [345, 0, 'none none 15 270 Nearly in view'],
      [15.5, 0, 'right none 15.5 90 Turn right'],
      [0, 15, 'none none 15 0 Nearly in view'],
      [0, 15.5, 'none up 15.5 0 Look up'],
      [0, -15, 'none none 15 180 Nearly in view'],
    ];
    for (const [azimuth, elevation, expected] of rows)
      expect(hint(azimuth, elevation)).toBe(expected);
  });

  it('includes the roll in the arrow angle, and points to the side of the turn when behind', () => {
    expect(hint(10, 0)).toBe('none none 10 90 Nearly in view');
    expect(hint(10, 0, pointing(0, 0, 90))).toBe('none none 10 0 Nearly in view');
    expect(hint(30, 30, pointing(0, 0, 25))).toBe('right up 41.409622 15.893395 Turn right and up');
    // Straight ahead and straight behind have no direction on screen, however the phone is held.
    expect(hint(180, 0)).toBe('right none 180 90 Turn right');
    expect(hint(213.3, -20, pointing(33.3, 20, 40))).toBe('right down 180 90 Turn right and down');
    expect(hint(33.3, 20, pointing(33.3, 20, 40))).toBe('none none 0 0 Nearly in view');
  });
});
