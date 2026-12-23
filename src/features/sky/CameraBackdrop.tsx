import { CameraView } from 'expo-camera';
import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useCameraAccess } from './useCameraAccess';

// Fixed colours, not theme colours: the overlay text over them is white in light mode too.
const SKY_BASE = '#050B18';
const HORIZON_GLOW = 'rgba(40, 80, 140, 0.35)';

const decorative = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** Fills its parent with the back camera, or a dark sky when the camera cannot be shown. */
export function CameraBackdrop({ active, children }: { active: boolean; children?: ReactNode }) {
  const { state } = useCameraAccess(active);
  const [failed, setFailed] = useState(false);
  if (!active && failed) setFailed(false);

  return (
    <View style={StyleSheet.absoluteFill}>
      {active && state === 'granted' && !failed ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          mode="picture"
          onMountError={() => setFailed(true)}
          {...decorative}
        />
      ) : (
        <View testID="sky-backdrop" style={[StyleSheet.absoluteFill, styles.sky]} {...decorative}>
          <View style={styles.horizon} />
        </View>
      )}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  sky: { backgroundColor: SKY_BASE },
  horizon: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '40%',
    backgroundColor: HORIZON_GLOW,
  },
});
