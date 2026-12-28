import { HttpError, userMessage } from '@/api';

// Spaces, dashes of every kind and the invisible characters that a copied mail can carry.
const SEPARATORS =
  /[\s\-\u00AD\u200B-\u200F\u2010-\u2015\u202A-\u202E\u2060-\u2069\u2212\uFE58\uFE63\uFF0D]/g;
// Two groups of four letters, or four; the server's codes have no vowels, no Y and no digits.
const GROUP = '[BCDFGHJKLMNPQRSTVWXZ]{4}';
const CODE = new RegExp(`^${GROUP}-${GROUP}(-${GROUP}-${GROUP})?$`);

/** Said for something that cannot be a code, which is not sent. */
export const CODE_HINT = 'The code has 8 letters, like WDJB-MJHT.';

const THROTTLED = 'Too many attempts from this network. Wait a minute, then try again.';

/**
 * What was typed or pasted, the way the mail shows a code: capitals, a dash after every four.
 * Nothing but separators is dropped. The dash comes with the letter after it, so deleting
 * back over it works.
 */
export function formatCode(text: string): string {
  return (
    text
      .replace(SEPARATORS, '')
      .toUpperCase()
      .match(/.{1,4}/gu) ?? []
  ).join('-');
}

/** Whether `code`, as formatCode gives it, can be a code the server made. */
export function isSignInCode(code: string): boolean {
  return CODE.test(code);
}

/** What to say of a code that did not sign in; `over` when only a new mail helps. */
export function codeFailure(error: unknown): { text: string; over: boolean } {
  if (error instanceof HttpError) {
    // The proxy in front of the server answers a 429 of its own, without a message.
    if (error.status === 429) return { text: THROTTLED, over: false };
    if (error.status === 400 && error.reason) {
      const over = error.reason === 'expired' || error.reason === 'too_many_tries';
      return { text: error.message, over };
    }
  }
  return { text: userMessage(error), over: false };
}
