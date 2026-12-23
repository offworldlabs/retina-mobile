import {
  emptyYawOffset,
  pointingFromMotion,
  smoothPointing,
  updateFrameOffset,
  updateYawOffset,
  upEdgeOf,
  yawOffsetOf,
  type HeadingSample,
  type UpEdge,
} from '../attitude';

const HALF_PI = Math.PI / 2;
// Android's (alpha, beta, gamma) are (-azimuth, -pitch, roll) of SensorManager.getOrientation.
const android = (alpha: number, beta: number, gamma: number, yawOffset = 0) =>
  pointingFromMotion({ alpha, beta, gamma }, 'android', yawOffset);
// Distance between two azimuths on the circle, so 359.999 counts as 0.
const gap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const heading = (trueHeading: number, magHeading: number, accuracy = 3): HeadingSample => ({
  trueHeading,
  magHeading,
  accuracy,
});

describe('pointingFromMotion', () => {
  test('points at the reference north when the phone is upright', () => {
    const pointing = android(0, HALF_PI, 0);
    expect(gap(pointing.azimuth, 0)).toBeLessThan(0.01);
    expect(pointing.elevation).toBeCloseTo(0);
    expect(pointing.roll).toBeCloseTo(0);
  });

  test('turns the azimuth clockwise when the upright phone faces east', () => {
    expect(android(-HALF_PI, HALF_PI, 0).azimuth).toBeCloseTo(90);
  });

  test('looks at the zenith from a flat phone with the screen down', () => {
    // Top edge north, camera up: the camera faces south, away from the top edge.
    const pointing = android(0, 0, Math.PI);
    expect(pointing.elevation).toBeCloseTo(90);
    expect(pointing.azimuth).toBeCloseTo(180);
    expect(pointing.roll).toBeCloseTo(0);
  });

  test('reads the elevation of a phone tipped back past upright, where alpha and gamma flip', () => {
    // Facing north, tipped back 45 degrees: beta stays within 90 degrees, alpha and gamma turn 180.
    const pointing = android(Math.PI, Math.PI / 4, Math.PI);
    expect(gap(pointing.azimuth, 0)).toBeLessThan(0.01);
    expect(pointing.elevation).toBeCloseTo(45);
    expect(pointing.roll).toBeCloseTo(0);
  });

  test('reports a phone tilted to the right as a positive roll', () => {
    // Facing north with the top edge leaning 30 degrees toward east, the user's right.
    const pointing = android(-HALF_PI, Math.PI / 3, HALF_PI);
    expect(gap(pointing.azimuth, 0)).toBeLessThan(0.01);
    expect(pointing.elevation).toBeCloseTo(0);
    expect(pointing.roll).toBeCloseTo(30);
  });

  test('adds the yaw offset to the azimuth and wraps it', () => {
    expect(android(0, HALF_PI, 0, 10).azimuth).toBeCloseTo(10);
    expect(android(0, HALF_PI, 0, -10).azimuth).toBeCloseTo(350);
  });

  test('reads the iOS yaw from a north-west-up frame', () => {
    // There the top edge of a flat phone facing north reads -90 degrees, so east upright reads -180.
    expect(
      pointingFromMotion({ alpha: -Math.PI, beta: HALF_PI, gamma: 0 }, 'ios', 0).azimuth,
    ).toBeCloseTo(90);
  });
});

describe('smoothPointing', () => {
  test('takes the short way across north', () => {
    const from = { azimuth: 359, elevation: 0, roll: 0 };
    const smoothed = smoothPointing(from, { ...from, azimuth: 1 }, 0.05);
    expect(gap(smoothed.azimuth, 0)).toBeLessThan(2);
  });
});

describe('yaw offset', () => {
  test('ignores a heading with poor accuracy or no true heading', () => {
    expect(yawOffsetOf(updateYawOffset(emptyYawOffset, heading(-1, 90)))).toBeNull();
    const state = updateYawOffset(emptyYawOffset, heading(98, 90));
    expect(updateYawOffset(state, heading(150, 90, 1))).toBe(state);
    expect(updateYawOffset(state, heading(-1, 90))).toBe(state);
    expect(yawOffsetOf(state)).toBeCloseTo(8);
  });

  test('takes the declination from a good heading, also across north', () => {
    expect(yawOffsetOf(updateYawOffset(emptyYawOffset, heading(100, 90)))).toBeCloseTo(10);
    expect(yawOffsetOf(updateYawOffset(emptyYawOffset, heading(5, 355)))).toBeCloseTo(10);
  });
});

describe('frame offset', () => {
  const iosUpEdge = (alpha: number, beta: number) => upEdgeOf({ alpha, beta, gamma: 0 }, 'ios');
  const learnt = (sample: HeadingSample, upEdge: UpEdge) =>
    yawOffsetOf(updateFrameOffset(emptyYawOffset, sample, upEdge)) ?? NaN;

  test('learns no offset from a flat iOS phone whose frame is as assumed', () => {
    // Alpha -pi puts the top edge at east in the assumed frame, where the magnetic heading is 90 too.
    expect(learnt(heading(100, 90), iosUpEdge(-Math.PI, 0))).toBeCloseTo(0);
  });

  test('learns a quarter turn of the iOS frame from a heading that has no true heading', () => {
    // With yaw 0 as the top edge at magnetic north, a flat phone at alpha 0 has its top edge at
    // magnetic 0 where the assumed frame puts it at 270: 0 - 270 wraps to 90.
    const offset = learnt(heading(-1, 0), iosUpEdge(0, 0));
    expect(offset).toBeCloseTo(90);
    // Raised upright, that phone reads 270 raw and faces magnetic north only with the offset.
    const upright = { alpha: 0, beta: HALF_PI, gamma: 0 };
    expect(gap(pointingFromMotion(upright, 'ios', 0).azimuth, 270)).toBeLessThan(0.01);
    expect(gap(pointingFromMotion(upright, 'ios', offset).azimuth, 0)).toBeLessThan(0.01);
  });

  test('takes no sample from an upright phone or a poor heading, but one without a true heading', () => {
    const flat = iosUpEdge(-Math.PI, 0);
    const state = updateFrameOffset(emptyYawOffset, heading(100, 90), flat);
    expect(updateFrameOffset(state, heading(100, 90), iosUpEdge(-Math.PI, HALF_PI))).toBe(state);
    expect(updateFrameOffset(state, heading(100, 90, 1), flat)).toBe(state);
    expect(updateFrameOffset(state, heading(100, NaN), flat)).toBe(state);
    expect(updateFrameOffset(state, heading(-1, 90), flat)).not.toBe(state);
  });
});
