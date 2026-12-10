import * as SecureStore from 'expo-secure-store';

import { createSendGate } from '../sharing';

const KEY = 'retina.alerts.sends';
// As the session: readable in the background after the first unlock, never carried to another
// device by a backup.
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/**
 * The one set of send limits for the live location, used by the foreground sharing and the
 * background updates alike, so the two never send within the gap of each other. It keeps
 * attempt times and a pause on the phone, never a position.
 */
export const liveLocationGate = createSendGate(() => Date.now(), {
  read: () => SecureStore.getItemAsync(KEY, OPTIONS),
  write: (value) => SecureStore.setItemAsync(KEY, value, OPTIONS),
  clear: () => SecureStore.deleteItemAsync(KEY, OPTIONS),
});
