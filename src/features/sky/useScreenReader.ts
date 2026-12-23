import { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';

/** Whether a screen reader is on; false until the system has said. */
export function useScreenReader(): boolean {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let heard = false;
    const subscription = AccessibilityInfo.addEventListener('screenReaderChanged', (next) => {
      heard = true;
      setEnabled(next);
    });
    // A change that arrives while the first read is out is newer than that read.
    AccessibilityInfo.isScreenReaderEnabled()
      .then((first) => {
        if (!heard) setEnabled(first);
      })
      .catch(() => {});
    return () => subscription.remove();
  }, []);

  return enabled;
}
