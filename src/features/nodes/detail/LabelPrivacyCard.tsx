import {
  useEffect,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Keyboard,
  Pressable,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';

import {
  HttpError,
  OWNER_QUERY_ROOT,
  editOwnerNode,
  myNodesQuery,
  nodeEventsQuery,
  ownerNodeQuery,
  queryClient,
  readForAccount,
  userMessage,
  type NodeChange,
  type OwnerNode,
} from '@/api';
import { Button, ThemedText } from '@/components';
import { Notice } from '@/features/network';
import { isNotFound } from '@/features/nodes/model';
import { useTheme } from '@/theme';
import { Card } from './Card';
import { useKeepInPlace, useKeyboardReveal } from './keyboard';

// The behaviour and the words are the web's: dashboard NodeOwnerSettings.tsx and LocationPrivacy.tsx.

const PRIVATE_DESCRIPTION =
  'Hidden from the public map: no marker, no coverage, no detection arcs, ' +
  'no single-node aircraft. Still contributes to multi-node solves.';

const PUBLIC_DESCRIPTION =
  "Shown on the map at an approximate position, displaced by the network's location fuzz";

/** The longest label the server keeps, in characters once trimmed. */
const LABEL_MAX_CHARS = 64;

const LABEL_HINT = `Up to ${LABEL_MAX_CHARS} characters, seen only by you. Leave it empty to clear the label.`;

// What Python's str.strip() takes off, which is how the server trims a label. String.trim()
// differs at the edges: it also takes U+FEFF, and leaves U+001C to U+001F and U+0085.
const SPACE =
  '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000';
const EDGE_SPACE = new RegExp(`^[${SPACE}]+|[${SPACE}]+$`, 'g');

// What the server refuses in a label: controls, lone surrogates, and the line and paragraph
// separators, which break a one-line label as a control would.
const UNPRINTABLE = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u;

/**
 * The label a draft asks for, read as the server will read it: trimmed, null for one that clears
 * the label, or the reason it would be refused. The server's other refusal, a label that spells
 * a node id, needs the fleet and is left to its 422.
 */
function readLabel(draft: string): { label: string | null } | { refused: string } {
  const label = draft.replace(EDGE_SPACE, '');
  if (!label) return { label: null };
  // In code points, as the server counts: an emoji is one character, not two.
  const length = [...label].length;
  if (length > LABEL_MAX_CHARS) {
    return { refused: `A label is at most ${LABEL_MAX_CHARS} characters; this one has ${length}.` };
  }
  if (UNPRINTABLE.test(label)) return { refused: 'A label cannot contain control characters.' };
  return { label };
}

interface Failure {
  /** `refused`: the server, or the check that mirrors it, turned the value down. `failed`: anything else, which may pass if tried again. */
  kind: 'refused' | 'failed';
  message: string;
}

function failureOf(error: unknown, attempt: string): Failure {
  // A 422's detail is the server's reason, written to be shown as it is.
  if (error instanceof HttpError && error.status === 422) {
    return { kind: 'refused', message: error.message };
  }
  return { kind: 'failed', message: `Could not ${attempt}. ${userMessage(error)}` };
}

/**
 * Sends one change for the account signed in as `email` and keeps the answer as the node's
 * reading. The account's node list is read again, so My nodes names the node the same way, and
 * so are the node's events, where the server records the change.
 */
async function saveChange(email: string, nodeId: string, change: NodeChange): Promise<OwnerNode> {
  const updated = await readForAccount(email, () => editOwnerNode(nodeId, change));
  const { queryKey } = ownerNodeQuery(email, nodeId);
  // A poll that left before the change could land after it and put the old reading back.
  await queryClient.cancelQueries({ queryKey, exact: true });
  queryClient.setQueryData(queryKey, updated);
  void queryClient.invalidateQueries({ queryKey: myNodesQuery(email).queryKey });
  void queryClient.invalidateQueries({ queryKey: nodeEventsQuery(email, nodeId).queryKey });
  return updated;
}

function labelNote(node: OwnerNode): string {
  if (node.label) return "Your pages show it in place of the node's own name. Only you see it.";
  const shownInstead = node.name ?? node.node_ref;
  return shownInstead
    ? `Your pages show the node as ${shownInstead}. A label you add replaces that, for you alone.`
    : 'A label you add names the node on your pages, for you alone.';
}

/** One setting: its name, what it is now or the form that changes it, and the button that opens the form. */
function SettingRow({
  title,
  action,
  divided = false,
  children,
}: {
  title: string;
  action: ReactNode;
  divided?: boolean;
  children: ReactNode;
}) {
  const { colors, spacing } = useTheme();
  return (
    <View
      // The button sits at the row's end while the row is wide enough for both, and wraps under
      // the setting when it is not, as on every phone.
      style={[
        {
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          rowGap: spacing.lg,
          columnGap: spacing.xxl,
        },
        divided
          ? { paddingTop: spacing.xl, borderTopWidth: 1, borderTopColor: colors.border }
          : { paddingBottom: spacing.xl },
      ]}
    >
      <View style={{ flexGrow: 1, flexShrink: 1, flexBasis: 320, minWidth: 0, gap: spacing.xs }}>
        <ThemedText variant="label" color="secondary">
          {title}
        </ThemedText>
        {children}
      </View>
      {action}
    </View>
  );
}

/** One answer of the privacy choice, as a radio button. */
function Choice({
  title,
  description,
  checked,
  disabled,
  onPress,
  testID,
}: {
  title: string;
  description: string;
  checked: boolean;
  disabled: boolean;
  onPress: () => void;
  testID: string;
}) {
  const { colors, spacing, radius } = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityLabel={title}
      accessibilityHint={description}
      accessibilityState={{ checked }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: spacing.lg,
        padding: spacing.lg,
        borderWidth: 1,
        borderRadius: radius.md,
        borderColor: checked ? colors.accent : colors.border,
        backgroundColor: pressed ? colors.bgCardHover : checked ? colors.accentWash : colors.bgCard,
        opacity: disabled ? 0.5 : 1,
      })}
    >
      <View
        style={{
          width: 20,
          height: 20,
          marginTop: 1,
          borderRadius: 10,
          borderWidth: 2,
          borderColor: checked ? colors.accent : colors.borderStrong,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {checked ? (
          <View
            style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.accent }}
          />
        ) : null}
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <ThemedText variant="heading">{title}</ThemedText>
        <ThemedText variant="caption" color="secondary">
          {description}
        </ThemedText>
      </View>
    </Pressable>
  );
}

/** What the last save did, after a tick. */
function Done({ text }: { text: string }) {
  const { colors, spacing } = useTheme();
  return (
    <View
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.xs }}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Svg width={14} height={14} viewBox="0 0 16 16">
          <Path
            d="M3.5 8.5l3 3 6-7"
            fill="none"
            stroke={colors.success}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      <ThemedText variant="caption" color="secondary" accessibilityLiveRegion="polite">
        {text}
      </ThemedText>
    </View>
  );
}

/**
 * The owner's label for the node and whether its location is published, each changed in place.
 * A change that finds the node no longer on the account calls `onGone`, for the page to put its
 * "no longer on your account" state in place of the owner's view.
 */
export function LabelPrivacyCard({
  node,
  email,
  scrollRef,
  onGone,
}: {
  node: OwnerNode;
  /** The account signed in, whose node this is. */
  email: string;
  /** The page's scroll view, scrolled to keep the label field and its buttons above the keyboard. */
  scrollRef: RefObject<ScrollViewInstance | null>;
  onGone: () => void;
}) {
  const { colors, spacing, radius, type } = useTheme();

  // The node as last heard of: the page's, or the server's answer to a save here, whichever came
  // last. A new one from the page is taken during render, so no frame shows the old one beside it.
  const [seen, setSeen] = useState(node);
  const [current, setCurrent] = useState(node);
  if (node !== seen) {
    setSeen(node);
    setCurrent(node);
  }

  const [labelOpen, setLabelOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [labelSaving, setLabelSaving] = useState(false);
  const [labelFailure, setLabelFailure] = useState<Failure | null>(null);
  const [labelDone, setLabelDone] = useState<string | null>(null);
  // Remounts the refusal, so the same reason given twice is announced twice.
  const [refusals, setRefusals] = useState(0);
  const [fieldFocused, setFieldFocused] = useState(false);

  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [makePrivate, setMakePrivate] = useState(false);
  const [privacySaving, setPrivacySaving] = useState(false);
  const [privacyFailure, setPrivacyFailure] = useState<Failure | null>(null);
  const [privacyDone, setPrivacyDone] = useState<string | null>(null);

  // One change at a time. Each answers with the whole node, and two in flight could land out of
  // order, the later answer putting back what the earlier one changed.
  const saving = labelSaving || privacySaving;
  const inFlight = useRef(false);
  const mounted = useRef(false);
  const input = useRef<TextInputInstance>(null);
  const labelButtons = useRef<ComponentRef<typeof View>>(null);
  const revealLabelForm = useKeyboardReveal(scrollRef, input, labelButtons, labelOpen);
  const keepLabelFormInPlace = useKeepInPlace(scrollRef, input, labelOpen && fieldFocused);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /**
   * Sends `change` as the only one in flight. Resolves with the node as it now is, or with null
   * once the failure is dealt with: a 404 is handed to the page, anything else to `fail`.
   */
  const send = async (
    change: NodeChange,
    setBusy: (busy: boolean) => void,
    attempt: string,
    fail: (failure: Failure) => void,
  ): Promise<OwnerNode | null> => {
    inFlight.current = true;
    setBusy(true);
    try {
      const updated = await saveChange(email, current.node_id, change);
      if (!mounted.current) return null;
      setBusy(false);
      setCurrent(updated);
      return updated;
    } catch (error) {
      if (mounted.current) setBusy(false);
      if (isNotFound(error)) {
        // As after a release that found the node gone: the page swaps the owner's view out
        // first, so the refetch that follows cannot show the node as missing in between.
        if (mounted.current) onGone();
        void queryClient.invalidateQueries({ queryKey: OWNER_QUERY_ROOT });
      } else if (mounted.current) {
        // A 401 to the session in use has already ended it through the client, page and all.
        fail(failureOf(error, attempt));
      }
      return null;
    } finally {
      inFlight.current = false;
    }
  };

  const openLabel = () => {
    setDraft(current.label ?? '');
    setLabelFailure(null);
    setLabelDone(null);
    setLabelOpen(true);
  };

  const closeLabel = () => {
    Keyboard.dismiss();
    setLabelOpen(false);
    setLabelFailure(null);
  };

  const saveLabel = async () => {
    if (inFlight.current) return;
    const read = readLabel(draft);
    if ('refused' in read) {
      setLabelFailure({ kind: 'refused', message: read.refused });
      setRefusals((n) => n + 1);
      return;
    }
    // Nothing to change, and nothing for the server to record.
    if (read.label === (current.label || null)) {
      closeLabel();
      return;
    }
    setLabelFailure(null);
    const updated = await send(
      { name: read.label },
      setLabelSaving,
      'save the label',
      (failure) => {
        setLabelFailure(failure);
        setRefusals((n) => n + 1);
        input.current?.focus();
      },
    );
    if (!updated) return;
    Keyboard.dismiss();
    setLabelOpen(false);
    setLabelDone(updated.label ? 'Label saved.' : 'Label cleared.');
  };

  const openPrivacy = () => {
    setMakePrivate(current.location_private);
    setPrivacyFailure(null);
    setPrivacyDone(null);
    setPrivacyOpen(true);
  };

  const closePrivacy = () => {
    setPrivacyOpen(false);
    setPrivacyFailure(null);
  };

  const savePrivacy = async () => {
    if (inFlight.current) return;
    if (makePrivate === current.location_private) {
      closePrivacy();
      return;
    }
    setPrivacyFailure(null);
    const updated = await send(
      { location_private: makePrivate },
      setPrivacySaving,
      'change location privacy',
      setPrivacyFailure,
    );
    if (!updated) return;
    setPrivacyOpen(false);
    setPrivacyDone(
      updated.location_private ? 'Location is now private.' : 'Location is now public.',
    );
  };

  const refusal = labelFailure?.kind === 'refused' ? labelFailure.message : null;
  const clearing = !draft.replace(EDGE_SPACE, '') && !!current.label;
  const actions = { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md } as const;

  const card = (
    <Card title="Label and privacy">
      <View>
        <SettingRow
          title="Label"
          action={
            labelOpen ? null : (
              <Button
                testID="node-label-edit"
                label="Edit"
                accessibilityLabel="Edit label"
                variant="secondary"
                onPress={openLabel}
              />
            )
          }
        >
          {labelOpen ? (
            <View style={{ gap: spacing.md, marginTop: spacing.xs }}>
              <TextInput
                ref={input}
                testID="node-label-input"
                accessibilityLabel="Label"
                accessibilityHint={refusal ? `${refusal} ${LABEL_HINT}` : LABEL_HINT}
                value={draft}
                onChangeText={(text) => {
                  setDraft(text);
                  if (refusal) setLabelFailure(null);
                }}
                onSubmitEditing={() => void saveLabel()}
                // Done saves with the keyboard kept up, so a refusal finds the field in hand.
                submitBehavior="submit"
                returnKeyType="done"
                autoFocus
                // Selected, so typing replaces the label.
                selectTextOnFocus
                autoComplete="off"
                autoCorrect={false}
                // No maxLength: it counts UTF-16 units, an emoji as two, and would stop short a
                // label the server keeps. readLabel counts as the server does, on Save.
                onFocus={() => setFieldFocused(true)}
                onBlur={() => setFieldFocused(false)}
                selectionColor={colors.accent}
                cursorColor={colors.accent}
                style={{
                  // No lineHeight: it pushes single-line text off centre on iOS.
                  fontSize: type.body.fontSize,
                  minHeight: 48,
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.lg,
                  borderWidth: 1,
                  borderRadius: radius.md,
                  borderColor: refusal
                    ? colors.error
                    : fieldFocused
                      ? colors.accent
                      : colors.borderStrong,
                  backgroundColor: colors.bgCard,
                  color: colors.textPrimary,
                }}
              />
              {refusal ? (
                <ThemedText
                  key={refusals}
                  variant="caption"
                  color="error"
                  accessibilityRole="alert"
                  accessibilityLiveRegion="polite"
                >
                  {refusal}
                </ThemedText>
              ) : null}
              <ThemedText variant="caption" color="secondary">
                {LABEL_HINT}
              </ThemedText>
              {labelFailure?.kind === 'failed' ? (
                <Notice tone="warning" text={labelFailure.message} />
              ) : null}
              <View ref={labelButtons} onLayout={revealLabelForm} style={actions}>
                <Button
                  testID="node-label-save"
                  label={labelSaving ? 'Saving…' : clearing ? 'Clear label' : 'Save'}
                  disabled={saving}
                  onPress={() => void saveLabel()}
                />
                <Button
                  testID="node-label-cancel"
                  label="Cancel"
                  variant="secondary"
                  disabled={labelSaving}
                  onPress={closeLabel}
                />
              </View>
            </View>
          ) : (
            <>
              <ThemedText color={current.label ? 'primary' : 'secondary'}>
                {current.label || 'No label'}
              </ThemedText>
              <ThemedText variant="caption" color="secondary">
                {labelNote(current)}
              </ThemedText>
            </>
          )}
          {labelDone ? <Done text={labelDone} /> : null}
        </SettingRow>

        <SettingRow
          title="Location"
          divided
          action={
            privacyOpen ? null : (
              <Button
                testID="node-privacy-change"
                label="Change"
                accessibilityLabel="Change location privacy"
                variant="secondary"
                onPress={openPrivacy}
              />
            )
          }
        >
          {privacyOpen ? (
            <View style={{ gap: spacing.md, marginTop: spacing.xs }}>
              <View
                accessibilityRole="radiogroup"
                accessibilityLabel="Location"
                style={{ gap: spacing.md }}
              >
                <Choice
                  testID="node-privacy-public"
                  title="Public"
                  description={PUBLIC_DESCRIPTION}
                  checked={!makePrivate}
                  disabled={privacySaving}
                  onPress={() => setMakePrivate(false)}
                />
                <Choice
                  testID="node-privacy-private"
                  title="Private"
                  description={PRIVATE_DESCRIPTION}
                  checked={makePrivate}
                  disabled={privacySaving}
                  onPress={() => setMakePrivate(true)}
                />
              </View>
              {privacyFailure ? <Notice tone="warning" text={privacyFailure.message} /> : null}
              <View style={actions}>
                <Button
                  testID="node-privacy-save"
                  label={privacySaving ? 'Saving…' : 'Save'}
                  disabled={saving}
                  onPress={() => void savePrivacy()}
                />
                <Button
                  testID="node-privacy-cancel"
                  label="Cancel"
                  variant="secondary"
                  disabled={privacySaving}
                  onPress={closePrivacy}
                />
              </View>
            </View>
          ) : (
            <>
              <ThemedText>{current.location_private ? 'Private' : 'Public'}</ThemedText>
              <ThemedText variant="caption" color="secondary">
                {current.location_private ? PRIVATE_DESCRIPTION : PUBLIC_DESCRIPTION}
              </ThemedText>
            </>
          )}
          {privacyDone ? <Done text={privacyDone} /> : null}
        </SettingRow>
      </View>
    </Card>
  );
  // Moves with the card when content above it changes height, which holds the focused form still.
  return <View onLayout={keepLabelFormInPlace}>{card}</View>;
}
