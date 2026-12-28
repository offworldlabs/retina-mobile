import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { requestMagicLink, userMessage } from '@/api';
import {
  forgetSignInRequest,
  keepSignInRequest,
  restoreSignInRequest,
  SIGN_IN_REQUEST_MS,
  useAuth,
  type SignInRequest,
} from '@/auth';
import { Button, ThemedText } from '@/components';
import { releasedNodesMessage } from '@/features/account/model';
import {
  AuthScreen,
  CODE_HINT,
  codeFailure,
  CodeField,
  EmailField,
  isSignInCode,
  isValidEmail,
  sameEmail,
  SpokenText,
} from '@/features/auth';
import { Notice } from '@/features/network';
import { useTheme } from '@/theme';

type ResendNote = { text: string; failed: boolean };

/** The mail that is out. `request` is what its code belongs to, null from a server without codes. */
type SentMail = { email: string; request: string | null };

export default function SignInScreen() {
  const router = useRouter();
  const { spacing } = useTheme();
  const { state, signInWithCode } = useAuth();
  const {
    reason,
    released,
    email: emailParam,
  } = useLocalSearchParams<{
    reason?: string;
    released?: string;
    email?: string | string[];
  }>();
  // An address handed over by another screen, such as a node claimed for another account.
  const suggested = ((Array.isArray(emailParam) ? emailParam[0] : emailParam) ?? '').trim();
  const [email, setEmail] = useState(suggested);
  const [attempted, setAttempted] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  // The mail asked for before the app was last closed is looked up, unless another screen sent the
  // person here to start over. The form is there meanwhile: Android can lose the keyboard of a
  // field that takes the focus once the screen is already sliding in.
  const [restoring, setRestoring] = useState(!reason);
  const [kept, setKept] = useState<SignInRequest | null>(null);
  const [sent, setSent] = useState<SentMail | null>(null);
  const [resendNote, setResendNote] = useState<ResendNote | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  // Why the code of the mail that is out can no longer work, once it cannot.
  const [codeOver, setCodeOver] = useState<string | null>(null);
  // While a code is out, the account it was sent from: the sign-in itself changes the auth state.
  const [signingIn, setSigningIn] = useState<{ from: string | null } | null>(null);
  const [prefilled, setPrefilled] = useState(suggested);

  /** Goes to the step for `mail`, or back to the form for null, with nothing typed or said yet. */
  const showMail = (mail: SentMail | null) => {
    setRestoring(false);
    setSent(mail);
    setCode('');
    setCodeError(null);
    setCodeOver(null);
    setResendNote(null);
  };

  // Typing or asking for a mail first has ended the look-up, and what it finds changes nothing.
  if (kept) {
    setKept(null);
    if (restoring && (!suggested || sameEmail(kept.email, suggested))) {
      setEmail(kept.email);
      showMail(kept);
    }
  }

  // A new address handed over while this screen is open starts the form over with it.
  if (suggested !== prefilled) {
    setPrefilled(suggested);
    if (suggested) {
      setEmail(suggested);
      setAttempted(false);
      setSendError(null);
      showMail(null);
      setRestoring(!reason);
    }
  }
  // Set before the first await, so a second tap in the same frame finds the request out.
  const inFlight = useRef(false);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!restoring) return;
    let active = true;
    void restoreSignInRequest().then((request) => {
      if (active) setKept(request);
    });
    return () => {
      active = false;
    };
  }, [restoring, suggested]);

  const close = () => (router.canDismiss() ? router.dismiss() : router.replace('/'));

  /** Asks for a mail to `address`, goes to its step, and resolves whether it has a code. */
  const ask = async (address: string, held?: string | null): Promise<boolean> => {
    // From before the request, so the code is never taken to work for longer than it does.
    const expiresAt = Date.now() + SIGN_IN_REQUEST_MS;
    const request = await requestMagicLink(address, held);
    if (request) void keepSignInRequest({ email: address, request, expiresAt });
    showMail({ email: address, request });
    return request !== null;
  };

  const submit = async () => {
    if (inFlight.current) return;
    setRestoring(false);
    setAttempted(true);
    const address = email.trim();
    if (!isValidEmail(address)) return;
    inFlight.current = true;
    setSending(true);
    setSendError(null);
    try {
      await ask(address);
    } catch (error) {
      setSendError(userMessage(error));
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const resend = async () => {
    if (inFlight.current || !sent) return;
    inFlight.current = true;
    setSending(true);
    setResendNote(null);
    try {
      const withCode = await ask(sent.email, sent.request);
      const text = withCode ? 'Sent. Use the code in the newest mail.' : 'Sent again.';
      setResendNote({ text, failed: false });
    } catch (error) {
      setResendNote({ text: userMessage(error), failed: true });
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  const signedInAs = state.status === 'signed-in' ? state.email : null;

  const signIn = async () => {
    if (inFlight.current || !sent?.request) return;
    setResendNote(null);
    if (!isSignInCode(code)) {
      setCodeError(CODE_HINT);
      return;
    }
    inFlight.current = true;
    setCodeError(null);
    setSigningIn({ from: signedInAs });
    try {
      await signInWithCode(sent.request, code);
      // Closed meanwhile: the session is in, but the person has moved on.
      if (mounted.current) router.dismissTo('/(tabs)/account');
    } catch (error) {
      const { text, over } = codeFailure(error);
      if (over) {
        void forgetSignInRequest();
        setCodeOver(text);
      } else {
        setCodeError(text);
      }
      inFlight.current = false;
      setSigningIn(null);
    }
  };

  // Signed in, the screen stays for another account's address only: the link mailed to it asks
  // before it switches, and the step with the code says that it does.
  const isOther = (address: string) =>
    signedInAs !== null && address !== '' && !sameEmail(signedInAs, address);
  const otherAccount = isOther(suggested) || (sent?.request ? isOther(sent.email) : false);

  if (signedInAs !== null && !otherAccount && !signingIn) {
    return (
      <AuthScreen title="Sign in">
        <ThemedText>{`You're signed in as ${signedInAs}.`}</ThemedText>
        <Button label="Close" variant="secondary" onPress={close} />
      </AuthScreen>
    );
  }

  if (sent) {
    const withCode = sent.request !== null;
    const typing = withCode && codeOver === null;
    const busy = sending || signingIn !== null;
    const from = signingIn ? signingIn.from : signedInAs;
    return (
      <AuthScreen title="Check your email">
        {typing && from !== null && !sameEmail(from, sent.email) ? (
          <Notice
            text={`You're signed in as ${from}. The code switches this phone to ${sent.email}.`}
          />
        ) : null}
        {codeOver ? (
          <SpokenText variant="body" color="error" accessibilityRole="alert">
            {codeOver}
          </SpokenText>
        ) : (
          <ThemedText color="secondary">
            {withCode
              ? `We sent a sign-in link and a code to ${sent.email}. Open the link on this phone, or type the code here. Both work once and expire in 15 minutes.`
              : `We sent a sign-in link to ${sent.email}. Open it on this phone. It works once and expires in 15 minutes.`}
          </ThemedText>
        )}
        {typing ? (
          <CodeField
            value={code}
            onChangeText={(text) => {
              setCode(text);
              setCodeError(null);
            }}
            onSubmitEditing={() => void signIn()}
            error={codeError}
          />
        ) : null}
        <View style={{ gap: spacing.lg }}>
          {typing ? (
            <Button
              label={signingIn ? 'Signing in…' : 'Sign in'}
              disabled={busy}
              onPress={() => void signIn()}
            />
          ) : null}
          <Button
            label={sending ? 'Sending…' : withCode ? 'Send a new mail' : 'Send the link again'}
            variant={typing ? 'secondary' : 'primary'}
            disabled={busy}
            onPress={() => void resend()}
          />
          {resendNote ? (
            <SpokenText
              color={resendNote.failed ? 'error' : 'secondary'}
              accessibilityRole={resendNote.failed ? 'alert' : undefined}
              style={{ textAlign: 'center' }}
            >
              {resendNote.text}
            </SpokenText>
          ) : null}
          <Button
            label="Use a different email"
            variant="secondary"
            disabled={busy}
            onPress={() => {
              void forgetSignInRequest();
              showMail(null);
            }}
          />
          <Button label="Close" variant="secondary" onPress={close} />
        </View>
      </AuthScreen>
    );
  }

  return (
    <AuthScreen title="Sign in">
      {reason === 'account-deleted' ? (
        <Notice text={`Account deleted. ${releasedNodesMessage(Number(released))}`} />
      ) : reason === 'session-ended' ? (
        <Notice tone="warning" text="Your session ended. Sign in again." />
      ) : null}
      {state.status === 'signed-in' ? (
        <Notice
          text={`You're signed in as ${state.email}. The link will ask before it switches accounts.`}
        />
      ) : null}
      <EmailField
        value={email}
        onChangeText={(text) => {
          setRestoring(false);
          setEmail(text);
          setSendError(null);
        }}
        onSubmitEditing={() => void submit()}
        error={attempted && !isValidEmail(email.trim()) ? 'Enter a valid email address.' : null}
        autoFocus
      />
      <View style={{ gap: spacing.lg }}>
        <Button
          label={sending ? 'Sending…' : 'Email me a sign-in link'}
          disabled={sending}
          onPress={() => void submit()}
        />
        {sendError ? (
          <ThemedText color="error" accessibilityRole="alert">
            {sendError}
          </ThemedText>
        ) : null}
        <Button label="Close" variant="secondary" onPress={close} />
      </View>
    </AuthScreen>
  );
}
