import { useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';

function askFirst(title: string, text: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proceed = { text: 'Continue', onPress: () => resolve(true) };
    if (Platform.OS === 'ios') {
      // Apple wants no way out of a step before its own prompt: that prompt is where to refuse.
      Alert.alert(title, text, [proceed]);
      return;
    }
    // Android gives the last button the positive place. Back and a tap outside are a no as well.
    const decline = () => resolve(false);
    Alert.alert(title, text, [{ text: 'Not now', style: 'cancel', onPress: decline }, proceed], {
      cancelable: true,
      onDismiss: decline,
    });
  });
}

/**
 * The step before a system permission prompt: a system dialog that says what the permission is
 * for, and answers whether to go on. The dialog outlives the screen that opened it, so once that
 * screen is gone, at sign-out for one, "Continue" counts as a no.
 */
export function useAskFirst(): typeof askFirst {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return async (title, text) => (await askFirst(title, text)) && mounted.current;
}
