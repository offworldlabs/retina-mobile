import { useCallback, useMemo, useState } from 'react';
import { PanResponder, useWindowDimensions, type PanResponderInstance } from 'react-native';

import type { CameraPointing, SkyDirection } from './types';

/** Degrees across the screen's height; mirrors the field of view assumed for the camera lens. */
const LOOK_FOV = 60;
/** A finger that has moved less than this is still a tap on whatever lies under it. */
const DRAG_THRESHOLD = 8;
const START: CameraPointing = { azimuth: 0, elevation: 20, roll: 0 };

const wrap360 = (degrees: number) => ((degrees % 360) + 360) % 360;
const clampElevation = (degrees: number) => Math.min(90, Math.max(-90, degrees));
const lookOf = ({ azimuth, elevation }: SkyDirection): CameraPointing => ({
  azimuth: wrap360(azimuth),
  elevation: clampElevation(elevation),
  roll: 0,
});

/** Turns the view by dragging, for when the motion sensors are off or missing. */
export function useManualLook(initial?: CameraPointing): {
  pointing: CameraPointing;
  handlers: PanResponderInstance['panHandlers'];
  lookAt: (direction: SkyDirection) => void;
} {
  const { height } = useWindowDimensions();
  // `from` is where the current drag started; the pointing follows it by the drag's totals.
  const [{ pointing }, setLook] = useState(() => {
    const first = lookOf(initial ?? START);
    return { pointing: first, from: first };
  });

  const lookAt = useCallback((direction: SkyDirection) => {
    const next = lookOf(direction);
    setLook({ pointing: next, from: next });
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        // A tap on a label above must still reach the label; the drag is claimed once it moves.
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, { dx, dy }) => Math.hypot(dx, dy) > DRAG_THRESHOLD,
        onPanResponderGrant: () => setLook((look) => ({ ...look, from: look.pointing })),
        // The drag grabs the sky: a finger moving right pulls the sky right, so the view turns
        // left (azimuth falls), and a finger moving down pulls the sky down, so the view looks up.
        onPanResponderMove: (_, { dx, dy }) => {
          const perPoint = LOOK_FOV / Math.max(height, 1);
          setLook(({ from }) => ({
            pointing: lookOf({
              azimuth: from.azimuth - dx * perPoint,
              elevation: from.elevation + dy * perPoint,
            }),
            from,
          }));
        },
      }),
    [height],
  );

  return { pointing, handlers: responder.panHandlers, lookAt };
}
