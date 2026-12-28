import * as SecureStore from 'expo-secure-store';

/** The signed-in session as the app keeps it: the bearer token and the account it signs in. */
export interface StoredSession {
  token: string;
  email: string;
}

/**
 * A sign-in mail this phone asked for, kept while its code is awaited: the system may close the
 * app while its user reads the mail. `request` is what the code is sent back with; it signs
 * nobody in without the code.
 */
export interface SignInRequest {
  email: string;
  request: string;
  /** When the code stops working, in epoch ms. */
  expiresAt: number;
}

/** How long a mailed link and code work (MAGIC_LINK_EXPIRY_S in the server's core/auth.py). */
export const SIGN_IN_REQUEST_MS = 15 * 60_000;

/** A session signed out here that the server may still hold open. Its token only ends it. */
export interface SignOut {
  token: string;
  /**
   * When the session is over on the server by itself, in epoch ms. Only the phone's clock can say
   * that it has passed, and that clock may be wrong, so the sign-out is sent even then.
   */
  until: number;
}

// The longest a session lives on the server (ABSOLUTE_LIFETIME in its core/sessions.py).
const SESSION_MS = 30 * 24 * 60 * 60_000;
const MAX_SIGN_OUTS = 10;

const KEY = 'retina.session';
const REQUEST_KEY = 'retina.sign-in-request';
const SIGN_OUTS_KEY = 'retina.sign-outs';
// Readable after the first unlock, so later background work can use it, and never carried to
// another device by a backup.
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};
// secrets.token_urlsafe(32) on the server (core/sessions.py).
const SESSION_TOKEN = /^[A-Za-z0-9_-]{43}$/;

let current: StoredSession | null = null;
// Bumped by every save and clear, so a restore that reads while one is made leaves it alone.
let generation = 0;
let restored: Promise<void> | null = null;
let writes: Promise<void> = Promise.resolve();
// Oldest first.
let signOuts: SignOut[] = [];
// Whether the stored list is in `signOuts` too, and whether `signOuts` holds what the store does not.
let signOutsRead = false;
let signOutsUnsaved = false;

/** Whether `value` has the shape of a session token the server issues. */
export function isSessionToken(value: unknown): value is string {
  return typeof value === 'string' && SESSION_TOKEN.test(value);
}

// One SecureStore call at a time, in the order made: the native side does not promise to keep
// two in order, and a clear overtaken by an older save would bring the session back next start.
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = writes.then(operation);
  writes = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function parse(raw: string): StoredSession | null {
  try {
    const { token, email }: Partial<Record<keyof StoredSession, unknown>> = JSON.parse(raw) ?? {};
    return isSessionToken(token) && typeof email === 'string' && email !== ''
      ? { token, email }
      : null;
  } catch {
    return null;
  }
}

function parseSignOuts(raw: string): SignOut[] {
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    // Further ahead means the phone's clock was set back since.
    const latest = Date.now() + SESSION_MS;
    return list.flatMap((entry: Partial<Record<keyof SignOut, unknown>> | null) => {
      const { token, until } = entry ?? {};
      return isSessionToken(token) && typeof until === 'number' && Number.isFinite(until)
        ? [{ token, until: Math.min(until, latest) }]
        : [];
    });
  } catch {
    return [];
  }
}

// `added` after `kept`, each session once; past the limit the oldest go.
function joined(kept: SignOut[], added: SignOut[]): SignOut[] {
  const tokens = added.map(({ token }) => token);
  return [...kept.filter(({ token }) => !tokens.includes(token)), ...added].slice(-MAX_SIGN_OUTS);
}

// Resolves whether the stored list is known. A read that throws (keychain locked) says nothing
// about it, so the next caller reads again. Only inside `serial`, as the write below.
async function readSignOuts(): Promise<boolean> {
  if (signOutsRead) return true;
  const raw = await SecureStore.getItemAsync(SIGN_OUTS_KEY, OPTIONS).catch(() => undefined);
  if (raw === undefined) return false;
  signOutsRead = true;
  if (raw !== null) {
    signOuts = joined(parseSignOuts(raw), signOuts);
    // What was dropped or brought down while reading is stored that way as well.
    if (JSON.stringify(signOuts) !== raw) signOutsUnsaved = true;
  }
  return true;
}

// Stores the list as it is in memory when the write's turn comes, so a slower one never brings
// back what has been dropped. Never rejects: a list that could not be stored stays in memory, and
// is stored with the next change or run.
async function writeSignOuts(): Promise<void> {
  if (!signOutsUnsaved || !(await readSignOuts())) return;
  signOutsUnsaved = false;
  try {
    if (signOuts.length === 0) await SecureStore.deleteItemAsync(SIGN_OUTS_KEY, OPTIONS);
    else await SecureStore.setItemAsync(SIGN_OUTS_KEY, JSON.stringify(signOuts), OPTIONS);
  } catch {
    signOutsUnsaved = true;
  }
}

async function load(): Promise<void> {
  const before = generation;
  // Undefined when the read throws, which can be passing (keychain locked before the first unlock):
  // no session for this run, but the stored one stays for the next.
  const raw = await SecureStore.getItemAsync(KEY, OPTIONS).catch(() => undefined);
  await readSignOuts();
  // A save or clear made meanwhile wins; its own write is queued behind this.
  if (generation !== before || raw === undefined || raw === null) return;
  const session = parse(raw);
  // One on the list was signed out just before the app closed, between the two writes of it.
  if (session && !signOuts.some(({ token }) => token === session.token)) {
    current = session;
    return;
  }
  // Dropped, so a value that cannot be used is not read again at every start.
  await SecureStore.deleteItemAsync(KEY, OPTIONS).catch(() => undefined);
}

/** Reads the stored session into memory, once per app run. Never rejects; null when there is none. */
export async function restoreSession(): Promise<StoredSession | null> {
  restored ??= serial(load);
  await restored;
  return current;
}

/** The session in memory, or null when signed out or not yet restored. */
export function currentSession(): StoredSession | null {
  return current;
}

/** Keeps `session`: in memory at once, then in SecureStore. */
export function saveSession(session: StoredSession): Promise<void> {
  current = { token: session.token, email: session.email };
  generation += 1;
  const value = JSON.stringify(current);
  return serial(async () => {
    // The sign-outs first: an app closed between the two writes finds the old session listed.
    await writeSignOuts();
    await SecureStore.setItemAsync(KEY, value, OPTIONS);
  });
}

/** Forgets the session: in memory at once, then in SecureStore. */
export function clearSession(): Promise<void> {
  current = null;
  generation += 1;
  return serial(async () => {
    await writeSignOuts();
    await SecureStore.deleteItemAsync(KEY, OPTIONS);
  });
}

function keepSignOut(): void {
  if (!current) return;
  signOuts = joined(signOuts, [{ token: current.token, until: Date.now() + SESSION_MS }]);
  signOutsUnsaved = true;
}

/** saveSession, with the sign-out of the session it replaces kept until the server has it. */
export function replaceSession(session: StoredSession): Promise<void> {
  if (current?.token !== session.token) keepSignOut();
  return saveSession(session);
}

/** clearSession, with the sign-out kept until the server has it. */
export function signOutSession(): Promise<void> {
  keepSignOut();
  return clearSession();
}

/**
 * The sessions signed out here that the server may still hold open, for their logout and nothing
 * else, those past `until` included. Reads or stores the list first where that has failed so far.
 * Never rejects.
 */
export async function keptSignOuts(): Promise<SignOut[]> {
  await restoreSession();
  if (!signOutsRead) await serial(readSignOuts);
  if (signOutsUnsaved) await serial(writeSignOuts);
  return signOuts;
}

/** Takes a finished sign-out off the list: in memory at once, then stored. Never rejects. */
export function dropSignOut(token: string): Promise<void> {
  signOuts = signOuts.filter((entry) => entry.token !== token);
  signOutsUnsaved = true;
  return serial(writeSignOuts);
}

function parseRequest(raw: string): SignInRequest | null {
  try {
    const kept: Partial<Record<keyof SignInRequest, unknown>> = JSON.parse(raw) ?? {};
    const { email, request, expiresAt } = kept;
    if (typeof email !== 'string' || typeof request !== 'string') return null;
    if (typeof expiresAt !== 'number') return null;
    // More than the full time left means the phone's clock was set back since.
    const left = expiresAt - Date.now();
    return left > 0 && left <= SIGN_IN_REQUEST_MS ? { email, request, expiresAt } : null;
  } catch {
    return null;
  }
}

// None of the three below rejects. A store that fails only means that the request is not there
// after a restart, and the person asks for a new mail.

/** The kept sign-in request while its code can still work, else null and nothing stays kept. */
export function restoreSignInRequest(): Promise<SignInRequest | null> {
  return serial(async () => {
    const raw = await SecureStore.getItemAsync(REQUEST_KEY, OPTIONS);
    if (raw === null) return null;
    const kept = parseRequest(raw);
    if (!kept) await SecureStore.deleteItemAsync(REQUEST_KEY, OPTIONS);
    return kept;
  }).catch(() => null);
}

/** Keeps `request` in place of any before it. */
export function keepSignInRequest(request: SignInRequest): Promise<void> {
  const value = JSON.stringify(request);
  return serial(() => SecureStore.setItemAsync(REQUEST_KEY, value, OPTIONS)).catch(() => undefined);
}

export function forgetSignInRequest(): Promise<void> {
  return serial(() => SecureStore.deleteItemAsync(REQUEST_KEY, OPTIONS)).catch(() => undefined);
}
