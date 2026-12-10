import { HttpError, UnauthorizedError } from '@/api/errors';

/**
 * Every threshold of the live-location sharing. The window caps stay under the server's
 * 60 PUTs per 10 minutes and 1440 per day, so other devices on the account still fit.
 */
export const SHARING_LIMITS = {
  /** Shortest time between two attempts, successful or not. */
  MIN_SEND_GAP_MS: 30_000,
  /** How far the phone must move from the last sent position before it sends again. */
  MOVE_THRESHOLD_M: 100,
  /** A phone that stays put still sends this often, so the stored location is not stale. */
  HEARTBEAT_MS: 600_000,
  /** A fix older than this is a cached position the OS handed back. */
  MAX_FIX_AGE_MS: 120_000,
  MAX_ACCURACY_M: 10_000,
  SHORT_WINDOW_MS: 600_000,
  SHORT_WINDOW_MAX: 40,
  DAY_MS: 86_400_000,
  DAY_MAX: 1000,
  RETRY_AFTER_DEFAULT_MS: 60_000,
  RETRY_AFTER_MIN_MS: 1000,
  RETRY_AFTER_MAX_MS: 3_600_000,
  BACKOFF_BASE_MS: 60_000,
  BACKOFF_MAX_MS: 600_000,
} as const;

/** One position as the OS reports it. `observedAtMs` is epoch milliseconds. */
export type LiveFix = { lat: number; lon: number; accuracyM: number | null; observedAtMs: number };

export type LiveSharerDeps = {
  send(fix: { lat: number; lon: number; accuracyM: number; observedAt: number }): Promise<void>;
  now(): number;
  onHalt?(reason: 'conflict' | 'signed-out'): void;
};

export type LiveSharer = {
  /** Decides whether to send this fix. Resolves when the decision, and any send, is done. */
  offer(fix: LiveFix): Promise<void>;
  /** Starts a new sharing session; see createLiveSharer. */
  reset(): void;
};

type Position = { lat: number; lon: number };

const EARTH_RADIUS_M = 6_371_000;
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function distanceM(a: Position, b: Position): number {
  const half =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(half)));
}

/**
 * Decides which location fixes reach the server while the app is open, and nothing else: it
 * holds no timers, persists nothing and logs nothing. The only coordinates it keeps are the
 * last sent position.
 *
 * `reset()` starts a new session: the first fix after it sends at once. The attempt history,
 * the last attempt time and a Retry-After pause survive it, because they mirror the server's
 * limits, which a quick background and foreground cycle does not clear.
 */
export function createLiveSharer(deps: LiveSharerDeps): LiveSharer {
  const limits = SHARING_LIMITS;
  let halted = false;
  let inFlight = false;
  let pausedUntil = 0;
  let failures = 0;
  let lastAttemptAt: number | null = null;
  let attempts: number[] = [];
  let lastSent: (Position & { at: number }) | null = null;
  // Bumped by reset(), so the answer to an older session's request cannot undo it.
  let session = 0;

  function halt(reason: 'conflict' | 'signed-out') {
    halted = true;
    try {
      deps.onHalt?.(reason);
    } catch {
      // A failing listener must not break sharing, and offer never throws.
    }
  }

  function settle(error: unknown, startedIn: number) {
    const status = error instanceof HttpError ? error.status : null;
    if (error instanceof HttpError && status === 429) {
      const wait = error.retryAfterMs ?? limits.RETRY_AFTER_DEFAULT_MS;
      pausedUntil = deps.now() + clamp(wait, limits.RETRY_AFTER_MIN_MS, limits.RETRY_AFTER_MAX_MS);
      return;
    }
    if (startedIn !== session || status === 422) return;
    if (error instanceof UnauthorizedError) return halt('signed-out');
    if (status === 409) return halt('conflict');
    failures += 1;
    const backoff = limits.BACKOFF_BASE_MS * 2 ** (failures - 1);
    pausedUntil = deps.now() + Math.min(backoff, limits.BACKOFF_MAX_MS);
  }

  async function offer(fix: LiveFix): Promise<void> {
    if (halted || inFlight) return;
    const now = deps.now();
    if (now < pausedUntil) return;

    if (![fix.lat, fix.lon, fix.observedAtMs].every(Number.isFinite)) return;
    if (now - fix.observedAtMs > limits.MAX_FIX_AGE_MS) return;
    const observedAtMs = Math.min(fix.observedAtMs, now);
    const accuracyM =
      fix.accuracyM !== null && Number.isFinite(fix.accuracyM)
        ? clamp(fix.accuracyM, 0, limits.MAX_ACCURACY_M)
        : limits.MAX_ACCURACY_M;

    if (lastAttemptAt !== null && now - lastAttemptAt < limits.MIN_SEND_GAP_MS) return;

    attempts = attempts.filter((at) => now - at < limits.DAY_MS);
    const recent = attempts.filter((at) => now - at < limits.SHORT_WINDOW_MS).length;
    if (recent >= limits.SHORT_WINDOW_MAX || attempts.length >= limits.DAY_MAX) return;

    const here = { lat: fix.lat, lon: fix.lon };
    const worthSending =
      lastSent === null ||
      distanceM(lastSent, here) >= limits.MOVE_THRESHOLD_M ||
      now - lastSent.at >= limits.HEARTBEAT_MS;
    if (!worthSending) return;

    inFlight = true;
    lastAttemptAt = now;
    attempts.push(now);
    const startedIn = session;
    try {
      await deps.send({ ...here, accuracyM, observedAt: Math.floor(observedAtMs / 1000) });
      if (startedIn === session) {
        lastSent = { ...here, at: deps.now() };
        failures = 0;
      }
    } catch (error) {
      settle(error, startedIn);
    } finally {
      inFlight = false;
    }
  }

  function reset() {
    session += 1;
    halted = false;
    failures = 0;
    lastSent = null;
  }

  return { offer, reset };
}
