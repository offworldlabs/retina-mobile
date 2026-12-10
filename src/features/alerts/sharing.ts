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

/** One position as the server takes it: `observedAt` epoch seconds, `accuracyM` metres. */
export type LiveBody = { lat: number; lon: number; accuracyM: number; observedAt: number };

export type LiveSharerDeps = {
  send(body: LiveBody): Promise<void>;
  now(): number;
  onHalt?(reason: 'conflict' | 'signed-out'): void;
  /** The send limits, shared with every other sender of the location; its own when left out. */
  gate?: SendGate;
};

export type LiveSharer = {
  /** Decides whether to send this fix. Resolves when the decision, and any send, is done. */
  offer(fix: LiveFix): Promise<void>;
  /** Starts a new sharing session; see createLiveSharer. */
  reset(): void;
};

/** What one attempt came to: `held` when the limits allowed none. */
export type GateAnswer = { kind: 'sent' } | { kind: 'held' } | { kind: 'failed'; error: unknown };

export type SendGate = {
  /**
   * Makes one attempt with `send` if the limits allow one now. Attempts run one at a time: a call
   * made while another is out is held. The attempt counts from before `send` runs, so a failed
   * one counts too. Never rejects.
   */
  attempt(send: () => Promise<void>): Promise<GateAnswer>;
  /** Forgets every attempt and pause, here and in the store. Never rejects. */
  clear(): Promise<void>;
};

/** Where a gate keeps its attempt times between app runs. */
export type GateStore = {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
};

type Position = { lat: number; lon: number };

// `version` grows with every write, so the newer of the store and the memory is known.
type GateState = { version: number; attempts: number[]; pausedUntil: number };

const EARTH_RADIUS_M = 6_371_000;
const HOUR_MS = 3_600_000;
const HELD: GateAnswer = { kind: 'held' };
const radians = (degrees: number) => (degrees * Math.PI) / 180;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const ignore = () => undefined;

function distanceM(a: Position, b: Position): number {
  const half =
    Math.sin(radians(b.lat - a.lat) / 2) ** 2 +
    Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lon - a.lon) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(half)));
}

/**
 * `fix` as the server takes it, or null when its place or time is not a finite number. A time
 * ahead of `now` counts as now; a missing or impossible accuracy counts as 10 km.
 */
export function liveBodyOf(fix: LiveFix, now: number): LiveBody | null {
  if (![fix.lat, fix.lon, fix.observedAtMs].every(Number.isFinite)) return null;
  const accuracyM =
    fix.accuracyM !== null && Number.isFinite(fix.accuracyM)
      ? clamp(fix.accuracyM, 0, SHARING_LIMITS.MAX_ACCURACY_M)
      : SHARING_LIMITS.MAX_ACCURACY_M;
  const observedAt = Math.floor(Math.min(fix.observedAtMs, now) / 1000);
  return { lat: fix.lat, lon: fix.lon, accuracyM, observedAt };
}

// The store keeps the newest attempts as they are and the older ones as a count per hour, so the
// value stays under 1 KB (the iOS keychain has refused values over 2 KB). Read back, an hour's
// attempts count from its end, so a day's count can only run high.
const EXACT_KEPT = SHARING_LIMITS.SHORT_WINDOW_MAX;

function encode({ version, attempts, pausedUntil }: GateState): string {
  const hours = new Map<number, number>();
  for (const at of attempts.slice(0, -EXACT_KEPT)) {
    const hour = Math.floor(at / HOUR_MS);
    hours.set(hour, (hours.get(hour) ?? 0) + 1);
  }
  const exact = attempts.slice(-EXACT_KEPT);
  return JSON.stringify({ version, exact, hours: [...hours], pausedUntil });
}

function decode(raw: string): GateState | null {
  try {
    const { version, exact, hours, pausedUntil } = JSON.parse(raw) ?? {};
    const isTime = (value: unknown): value is number => Number.isFinite(value);
    const isHour = (entry: unknown): entry is [number, number] =>
      Array.isArray(entry) &&
      Number.isInteger(entry[0]) &&
      Number.isInteger(entry[1]) &&
      entry[1] > 0 &&
      entry[1] <= SHARING_LIMITS.DAY_MAX;
    if (
      !Number.isInteger(version) ||
      !isTime(pausedUntil) ||
      !Array.isArray(exact) ||
      !exact.every(isTime) ||
      !Array.isArray(hours) ||
      !hours.every(isHour)
    ) {
      return null;
    }
    // Never after the oldest exact attempt, so the last attempt and the short window stay exact.
    const oldest = exact.length > 0 ? Math.min(...exact) : Infinity;
    const older = hours.flatMap(([hour, count]) =>
      Array<number>(count).fill(Math.min((hour + 1) * HOUR_MS - 1, oldest)),
    );
    return { version, attempts: [...older, ...exact], pausedUntil };
  } catch {
    return null;
  }
}

/**
 * The limits every attempt to send the live location goes through: the gap between attempts,
 * the short window and the day caps, and the pause a 429 or repeated failures ask for. With a
 * store, they hold across app runs and across every sender that uses this gate; the store gets
 * times only, never a position.
 */
export function createSendGate(now: () => number, store?: GateStore): SendGate {
  const limits = SHARING_LIMITS;
  let memory: GateState = { version: 0, attempts: [], pausedUntil: 0 };
  let busy = false;
  let failures = 0;
  // Bumped by clear(), so an attempt that was out then leaves nothing behind.
  let generation = 0;
  let queue: Promise<unknown> = Promise.resolve();

  // One store call at a time, in the order made, as the session store does.
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const result = queue.then(operation);
    queue = result.catch(ignore);
    return result;
  }

  // A copy of the newer of the store and the memory. The store wins only with a later write,
  // which another run of the app made; an unreadable store leaves the memory.
  async function current(): Promise<GateState> {
    const raw = store ? await serial(() => store.read()).catch(() => null) : null;
    const stored = raw ? decode(raw) : null;
    const newest = stored && stored.version > memory.version ? stored : memory;
    return { ...newest, attempts: [...newest.attempts] };
  }

  async function keep(state: GateState, startedIn: number): Promise<void> {
    if (startedIn !== generation) return;
    state.version = Math.max(state.version, memory.version) + 1;
    const value = encode(state);
    if (store) await serial(() => store.write(value)).catch(ignore);
    if (startedIn === generation) memory = state;
  }

  // The record as it can stand at `at`. Times past it were stamped while the clock ran ahead, and
  // would hold every send until it caught up: no attempt can come after `at`, and no pause runs
  // longer than the longest one this gate sets, a Retry-After at its cap. True when it changed.
  function settle(state: GateState, at: number): boolean {
    const latest = at + limits.RETRY_AFTER_MAX_MS;
    if (state.pausedUntil <= latest && state.attempts.every((t) => t <= at)) return false;
    state.attempts = state.attempts.filter((t) => t <= at);
    state.pausedUntil = Math.min(state.pausedUntil, latest);
    return true;
  }

  function allows(state: GateState, at: number): boolean {
    if (at < state.pausedUntil) return false;
    state.attempts = state.attempts.filter((t) => at - t < limits.DAY_MS);
    const last = state.attempts.at(-1);
    if (last !== undefined && at - last < limits.MIN_SEND_GAP_MS) return false;
    const recent = state.attempts.filter((t) => at - t < limits.SHORT_WINDOW_MS).length;
    return recent < limits.SHORT_WINDOW_MAX && state.attempts.length < limits.DAY_MAX;
  }

  // Whether `error` asks for a pause, which is then set on `state`.
  function paused(state: GateState, error: unknown, at: number): boolean {
    const status = error instanceof HttpError ? error.status : null;
    if (error instanceof HttpError && status === 429) {
      const wait = clamp(
        error.retryAfterMs ?? limits.RETRY_AFTER_DEFAULT_MS,
        limits.RETRY_AFTER_MIN_MS,
        limits.RETRY_AFTER_MAX_MS,
      );
      state.pausedUntil = Math.max(state.pausedUntil, at + wait);
      return true;
    }
    // Answers about this request, which its sender acts on; the server itself is fine.
    if (status === 401 || status === 409 || status === 422) return false;
    failures += 1;
    const backoff = Math.min(limits.BACKOFF_BASE_MS * 2 ** (failures - 1), limits.BACKOFF_MAX_MS);
    state.pausedUntil = Math.max(state.pausedUntil, at + backoff);
    return true;
  }

  async function attempt(send: () => Promise<void>): Promise<GateAnswer> {
    if (busy) return HELD;
    busy = true;
    try {
      const startedIn = generation;
      const state = await current();
      const at = now();
      if (startedIn !== generation) return HELD;
      // Kept at once: a pause cut only in this copy would be cut again from each later read, and
      // never end.
      if (settle(state, at)) await keep(state, startedIn);
      if (!allows(state, at)) return HELD;
      state.attempts.push(at);
      await keep(state, startedIn);
      try {
        await send();
        failures = 0;
        return { kind: 'sent' };
      } catch (error) {
        if (paused(state, error, now())) await keep(state, startedIn);
        return { kind: 'failed', error };
      }
    } finally {
      busy = false;
    }
  }

  async function clear(): Promise<void> {
    generation += 1;
    failures = 0;
    memory = { version: memory.version + 1, attempts: [], pausedUntil: 0 };
    if (store) await serial(() => store.clear()).catch(ignore);
  }

  return { attempt, clear };
}

/**
 * Decides which foreground fixes reach the server: a real move or the heartbeat, within the
 * limits of its gate. It holds no timers and logs nothing; the only coordinates it keeps are the
 * last sent position, in memory.
 *
 * `reset()` starts a new session: the first fix after it sends at once, as far as the gate
 * allows. The gate's attempt history and pauses survive it, because they mirror the server's
 * limits, which a quick background and foreground cycle does not clear.
 */
export function createLiveSharer(deps: LiveSharerDeps): LiveSharer {
  const limits = SHARING_LIMITS;
  const gate = deps.gate ?? createSendGate(deps.now);
  let halted = false;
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

  async function offer(fix: LiveFix): Promise<void> {
    if (halted) return;
    const now = deps.now();
    if (now - fix.observedAtMs > limits.MAX_FIX_AGE_MS) return;
    const body = liveBodyOf(fix, now);
    if (!body) return;

    const worthSending =
      lastSent === null ||
      distanceM(lastSent, body) >= limits.MOVE_THRESHOLD_M ||
      // A send dated ahead of the clock was made before the clock was put back.
      now < lastSent.at ||
      now - lastSent.at >= limits.HEARTBEAT_MS;
    if (!worthSending) return;

    const startedIn = session;
    const answer = await gate.attempt(() => deps.send(body));
    if (startedIn !== session) return;
    if (answer.kind === 'sent') {
      lastSent = { lat: body.lat, lon: body.lon, at: deps.now() };
    } else if (answer.kind === 'failed') {
      const { error } = answer;
      if (error instanceof UnauthorizedError) halt('signed-out');
      else if (error instanceof HttpError && error.status === 409) halt('conflict');
    }
  }

  function reset() {
    session += 1;
    halted = false;
    lastSent = null;
  }

  return { offer, reset };
}
