import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useRef, useState } from 'react';

/**
 * Saves one cached value the way a switch wants it: the new value shows at once, the server's
 * answer replaces it, and the old value comes back when the save fails. One save at a time.
 */
export function useOptimisticSave<T>(queryKey: QueryKey) {
  const queryClient = useQueryClient();
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async (next: (current: T) => T, send: () => Promise<T>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(false);
    try {
      // A read already on its way would land after the save and undo the new value.
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<T>(queryKey);
      if (previous !== undefined) queryClient.setQueryData<T>(queryKey, next(previous));
      try {
        queryClient.setQueryData<T>(queryKey, await send());
      } catch {
        if (previous !== undefined) queryClient.setQueryData<T>(queryKey, previous);
        setFailed(true);
      }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  return { saving, failed, save };
}
