import { useEffect, useRef, useState } from 'react';

import { fetchSkyAircraft, HttpError, UnauthorizedError, type SkyAircraft } from '@/api';
import { useAppActive } from '@/features/map/useLiveAircraft';

import type { Observer, PlaneMark, PlaneMotion } from './types';

export type SkyAircraftStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'limited' | 'error';

export type SkyAircraftState = {
  aircraft: PlaneMark[];
  status: SkyAircraftStatus;
  note: string | null;
  stale: boolean;
};

const IDLE: SkyAircraftState = { aircraft: [], status: 'idle', note: null, stale: false };
const LOADING: SkyAircraftState = { ...IDLE, status: 'loading' };

const POLL_MS = 5_000;
const UNAVAILABLE_POLL_MS = 30_000;
const SLOW_RETRY_MS = 10_000;
// Planes older than this are no longer where the screen draws them.
const KEEP_MARKS_MS = 30_000;
// setTimeout reads anything larger as "at once", which a long Retry-After must not become.
const MAX_DELAY_MS = 2_147_483_647;

const UNAVAILABLE_NOTE = 'Aircraft are not available right now.';
const LIMITED_NOTE = 'Too many requests. Trying again shortly.';
const FAILED_NOTE = 'Could not load aircraft.';
const SIGNED_OUT_NOTE = 'Sign in to see aircraft.';

function motionOf(row: SkyAircraft, arrivedAtMs: number): PlaneMotion | null {
  const { lat, lon, ground_speed_ms: speedMs, track_deg: trackDeg } = row;
  if (lat === null || lon === null || speedMs === null || trackDeg === null) return null;
  return {
    lat,
    lon,
    speedMs,
    trackDeg,
    verticalRateMs: row.vertical_rate_ms,
    positionAtMs: arrivedAtMs - (row.position_age_s ?? 0) * 1000,
  };
}

function marksOf(rows: SkyAircraft[], arrivedAtMs: number): PlaneMark[] {
  return rows.map((row) => ({
    kind: 'plane',
    id: row.hex,
    callsign: row.callsign?.trim() || null,
    altitudeM: row.altitude_m,
    rangeM: row.range_m,
    azimuth: row.azimuth_deg,
    elevation: row.elevation_deg,
    motion: motionOf(row, arrivedAtMs),
  }));
}

/**
 * The aircraft above the horizon of `observer`, refreshed while `active` and the app is in the
 * foreground: the next request goes 5 s after the last one ended, and never two at once. The place
 * is read from a ref at each request, so a moving phone does not restart the loop, and it goes in
 * the request body only. Not polling (inactive, no place) reads as idle; the background keeps
 * what is shown. A refused session ends the loop until the view starts again.
 */
export function useSkyAircraft(observer: Observer | null, active: boolean): SkyAircraftState {
  const foreground = useAppActive();
  const open = active && observer !== null;
  const running = open && foreground;
  const [answer, setAnswer] = useState<SkyAircraftState | null>(null);
  const observerRef = useRef(observer);
  const lastSuccessAt = useRef<number | null>(null);

  useEffect(() => {
    observerRef.current = observer;
  }, [observer]);

  useEffect(() => {
    if (!open) return;
    return () => {
      setAnswer(null);
      lastSuccessAt.current = null;
    };
  }, [open]);

  useEffect(() => {
    if (!running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;

    const fail = (status: 'limited' | 'error', note: string) => {
      failures += 1;
      const last = lastSuccessAt.current;
      const keepMs = last === null ? 0 : KEEP_MARKS_MS - (Date.now() - last);
      setAnswer((previous) => ({
        aircraft: keepMs > 0 ? (previous?.aircraft ?? []) : [],
        status,
        note,
        stale: keepMs > 0 ? (previous?.stale ?? false) : false,
      }));
      clearTimeout(expiry);
      if (keepMs > 0) {
        expiry = setTimeout(() => {
          setAnswer((previous) =>
            previous?.aircraft.length ? { ...previous, aircraft: [], stale: false } : previous,
          );
        }, keepMs);
      }
    };

    const poll = async () => {
      const point = observerRef.current;
      if (!point) return;
      let delay = POLL_MS;
      try {
        const reply = await fetchSkyAircraft(point, controller.signal);
        if (controller.signal.aborted) return;
        failures = 0;
        clearTimeout(expiry);
        if (reply.available) {
          const arrivedAtMs = Date.now();
          lastSuccessAt.current = arrivedAtMs;
          setAnswer({
            aircraft: marksOf(reply.aircraft, arrivedAtMs),
            status: 'ready',
            note: null,
            stale: reply.stale,
          });
        } else {
          delay = UNAVAILABLE_POLL_MS;
          setAnswer({ ...IDLE, status: 'unavailable', note: UNAVAILABLE_NOTE });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof UnauthorizedError) {
          // The session is over, and the place would only go to a server that refuses it again.
          fail('error', SIGNED_OUT_NOTE);
          return;
        }
        if (error instanceof HttpError && error.status === 429) {
          fail('limited', LIMITED_NOTE);
          delay = Math.min(Math.max(error.retryAfterMs ?? 0, POLL_MS), MAX_DELAY_MS);
        } else {
          fail('error', FAILED_NOTE);
          delay = failures > 1 ? SLOW_RETRY_MS : POLL_MS;
        }
      }
      timer = setTimeout(() => void poll(), delay);
    };

    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
    };
  }, [running]);

  if (!open) return IDLE;
  return answer ?? LOADING;
}
