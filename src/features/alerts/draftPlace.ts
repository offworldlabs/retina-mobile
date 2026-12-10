import { useSyncExternalStore } from 'react';

export type DraftPlace = { lat: number; lon: number };

// A place chosen while alerts are off. The server clears a fixed place while alerts are off, so
// the place waits here, in memory only, and is sent together with the opt-in. It lasts for the
// signed-in session: AlertLocationProvider clears it at sign-out and at an account change.
let draft: DraftPlace | null = null;
const listeners = new Set<() => void>();

export function getDraftPlace(): DraftPlace | null {
  return draft;
}

export function setDraftPlace(place: DraftPlace | null): void {
  draft = place;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useDraftPlace(): DraftPlace | null {
  return useSyncExternalStore(subscribe, getDraftPlace, getDraftPlace);
}
