import type { ComponentProps, HTMLAttributes, ReactNode } from 'react';
import { AlertCircle, Check, CheckCheck, Clock3 } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';

/**
 * Chat message primitives for voice-agent conversations. Presentational: no
 * state, no effects — the structure (bubble, avatar, timestamp) is fully
 * server-renderable, because a conversation log is exactly the kind of
 * content that should stream from the server. The interactive parts are the
 * buttons a consumer wires up themselves.
 *
 * The layout is a single wrapping row per message — deliberately NOT a nested
 * column — so composition stays flat (`Message > Avatar + Content + Actions`
 * in any DOM order) while the CSS does the geometry:
 *
 * - ORDER, not DOM position, places the parts: content is order-1, the avatar
 *   order-0 (order-2 for the user, pushing it to the inline-END of the row),
 *   meta rows order-3 on a forced wrap (basis-full). Flexbox direction is
 *   logical, so every one of these placements mirrors itself in RTL without a
 *   single rtl: class — there is not one physical left/right in this file.
 * - The avatar rides the bottom of the bubble row (items-end), iMessage-style,
 *   and consecutive messages from the same sender form a GROUP automatically:
 *   the sibling selectors below tighten the vertical rhythm, zip the
 *   sender-side corners into a cascade, and hide every avatar but the last
 *   one in the run. No prop, no context, no bookkeeping — two adjacent
 *   Message elements with the same `from` ARE a group.
 * - Bubble corners are asymmetric on the sender side (xs) and large on the
 *   outer side (2xl), the universal "whose message is this" cue. In a run,
 *   the tail corner (xs, 2px) belongs to the LAST bubble only; the ones above
 *   relax to sm (4px) so the zip reads as nested rather than squared-off.
 *   Every corner is token-derived — a theme that zeroes `--radius` gets
 *   rectangular bubbles with the cascade intact, no overrides needed.
 *
 * The grouping selectors assume the parent separates messages with the
 * standard gap-4 (16px): the compaction margin subtracts 12px of it, leaving
 * a 4px intra-group rhythm. ConversationContent already does exactly this.
 *
 * Typography and surface decisions:
 *
 * - Leading is 1.55, not the text-sm default of 1.43: bubbles carry Arabic
 *   script half the time in this library's home market, and Arabic glyphs
 *   (ascenders, kasra below the baseline) clip and crowd each other below
 *   ~1.5. Latin text loses nothing at 1.55 — chat lines are short.
 * - A hairline inset ring (foreground at 7%) edges every bubble surface. It
 *   costs nothing visually on saturated lanes and is exactly what a muted
 *   lane needs to read as a SURFACE rather than a smudge against the page —
 *   the difference only sharp themes notice. It is an ::after so it inherits
 *   the cascading border-radius for free, sits under the text, and never
 *   fights a consumer's own box-shadow.
 * - There is deliberately NO entrance animation on bubbles. A mount fade is
 *   indistinguishable noise on initial load (every bubble at once) and wrong
 *   for history pagination — and CSS cannot tell those cases apart. The
 *   typing indicator is the one exception: it is ephemeral by definition, so
 *   its motion IS its meaning. Reduced-motion users therefore lose nothing
 *   anywhere in this file, because nothing informational ever moves.
 *
 * Color and direction decisions unchanged from before:
 *
 * - Bidi correctness per paragraph, not per thread. `dir='auto'` plus
 *   `[unicode-bidi:plaintext]` re-resolves direction per bidi PARAGRAPH, so a
 *   pasted multi-line message whose first line is French and second line is
 *   Derja aligns each line correctly. The element's own direction is pinned
 *   back to the thread with `[direction:inherit]`: dir='auto' would otherwise
 *   let a Latin bubble in an Arabic thread wear its tail on the wrong corner.
 *   whitespace-pre-line makes raw newlines render — they are the paragraph
 *   boundaries plaintext resolves on.
 * - Bubble colors come from the semantic voice token layer, ALWAYS with
 *   use-site fallbacks (`var(--voice-user, var(--primary))`): the component
 *   reads correctly in a stock shadcn theme with zero global writes, and a
 *   single `--voice-user` re-theme changes every user bubble at once.
 */

/* ------------------------------------------------------------------------ */
/* Typing indicator keyframes                                                */
/* ------------------------------------------------------------------------ */

/**
 * Three dots rise and fade in sequence — the typing gestalt every messaging
 * app converged on. Discipline notes:
 *
 * - Delay by DOM order, not direction: in RTL the first child already sits
 *   at the inline-start (the visual right), so the wave travels in reading
 *   direction in every locale with zero mirroring logic. Physical left/right
 *   never enters this animation.
 * - 1.2s per cycle, floor opacity 0.38: slower than a notification pulse,
 *   faster than a heartbeat — it reads as anticipation, not alarm. The floor
 *   never reaches invisible: a dot that vanishes entirely reads as a
 *   sequencing glitch, not a wave.
 * - Rise is 2px on `translate` (the individual property, so it composes
 *   with nothing and nothing composes with it). No scale: circular dots
 *   scaling reads as breathing blobs, the cheap version of this indicator.
 * - Reduced motion parks the dots mid-tone, fully static: the three dots
 *   themselves are the typing glyph — the information never depended on
 *   the motion, so nothing is lost.
 * - The dots are 5px: inside the size-2.5 (10px) keep-list ceiling, so no
 *   rectangular preset flattens them — they are intrinsically circular.
 */
const MESSAGE_TYPING_CSS = `
@keyframes tapra-message-typing {
  0%, 60%, 100% {
    opacity: 0.38;
    translate: 0 0;
  }
  30% {
    opacity: 1;
    translate: 0 -2px;
  }
}
[data-slot='message-typing-dot'] {
  animation: tapra-message-typing 1.2s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}
[data-slot='message-typing-dot']:nth-child(2) {
  animation-delay: 0.15s;
}
[data-slot='message-typing-dot']:nth-child(3) {
  animation-delay: 0.3s;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='message-typing-dot'] {
    animation: none;
    opacity: 0.55;
    translate: none;
  }
}
`;

export interface MessageProps extends HTMLAttributes<HTMLDivElement> {
  /** Who sent the message. `'user' | 'assistant'` are the styled cases
      (alignment, color, grouping cascade); the union stays open so
      product-specific roles can still flow through data-from — they get
      assistant-side layout without the cascade. */
  from: 'user' | 'assistant' | (string & {});
}

export function Message({ from, className, ...props }: MessageProps) {
  return (
    <div
      data-slot='message'
      data-from={from}
      className={cn(
        // justify-end is logical: it aligns the user bubble to the inline-end
        // in LTR and mirrors to the other edge in RTL on its own. Assistant
        // (and custom roles) keep the default start packing. Meta rows are
        // basis-full items, so this never disturbs their own justification.
        'group/message flex w-full flex-wrap items-end gap-x-2 gap-y-1 data-[from=user]:justify-end',
        // Grouping, vertical rhythm: a message that follows another from the
        // SAME sender climbs back up into it. Matches on the message itself
        // (the `+&` sibling construct), keyed per sender so an assistant
        // message never zips onto a user message.
        '[[data-slot=message][data-from=user]+&[data-from=user]]:-mt-3',
        '[[data-slot=message][data-from=assistant]+&[data-from=assistant]]:-mt-3',
        className
      )}
      {...props}
    />
  );
}

/** The corner cascade, shared by every bubble surface in this file —
    MessageContent and MessageTyping both wear it, so a typing row nested
    into an assistant run carries the exact same morphology as a bubble.
    Logical-corner utilities only: rounded-ee/es/se/ss resolve against the
    element direction, which MessageContent pins to the thread. */
const BUBBLE_TAIL_AND_CASCADE = [
  // The tail: sender-side bottom corner tightens to xs. In an RTL thread the
  // user's tail sits bottom-left regardless of the message's own language,
  // exactly where the lane geometry puts it.
  'group-data-[from=user]/message:rounded-ee-xs',
  'group-data-[from=assistant]/message:rounded-es-xs',
  // Followed-by-same-sender: the tail relaxes from xs to sm (this bubble is
  // not the end of the run). Preceded-by-same-sender: the sender-side TOP
  // corner tightens to sm, so consecutive bubbles nest into each other
  // instead of floating as two unrelated pills. (:has() is Baseline 2024;
  // in older browsers the corners stay at their single-message values — a
  // graceful degradation to the ungrouped look, never a break.)
  '[[data-slot=message][data-from=user]:has(+[data-slot=message][data-from=user])_&]:rounded-ee-sm',
  '[[data-slot=message][data-from=assistant]:has(+[data-slot=message][data-from=assistant])_&]:rounded-es-sm',
  '[[data-slot=message][data-from=user]+[data-slot=message][data-from=user]_&]:rounded-se-sm',
  '[[data-slot=message][data-from=assistant]+[data-slot=message][data-from=assistant]_&]:rounded-ss-sm'
];

export interface MessageContentProps extends HTMLAttributes<HTMLDivElement> {
  /** `contained` renders the colored bubble surface; `flat` renders bare text
      (long-form answers, documents) with the same alignment. Default 'contained'. */
  variant?: 'contained' | 'flat';
}

export function MessageContent({
  variant = 'contained',
  className,
  ...props
}: MessageContentProps) {
  return (
    <div
      data-slot='message-content'
      data-variant={variant}
      // dir='auto' + plaintext re-resolves the direction of each bidi
      // PARAGRAPH from its own first strong character — Arabic right-aligns,
      // Latin left-aligns, mixed lines keep their punctuation glued to the
      // word that owns it, inside one thread. But dir='auto' also re-derives
      // the element's own direction, and logical CSS (the tail corners, any
      // inline-inset) keys off THAT — so a Latin message in an Arabic thread
      // would wear its tail on the wrong corner. The direction:inherit
      // override re-anchors the element's direction to the THREAD while
      // plaintext keeps resolving the text per paragraph: corners follow the
      // sender's lane in every thread direction, text follows the text.
      // whitespace-pre-line because pasted multi-line messages are the norm
      // in chat: raw newlines must render as line breaks (and they are the
      // paragraph boundaries plaintext re-resolves direction on).
      dir='auto'
      className={cn(
        'order-1 w-fit [direction:inherit] text-start text-sm leading-[1.55] wrap-break-word whitespace-pre-line [unicode-bidi:plaintext]',
        variant === 'contained' && [
          'relative max-w-[min(85%,65ch)]',
          // An avatar in the same message claims a permanent gutter (avatar +
          // gap-x-2 = 2.5rem) on the sender side — including invisible avatars
          // mid-run, whose footprint is the alignment. The width cap must repay
          // that gutter or the row overflows and the avatar wraps onto its own
          // line at narrow widths. The subtraction is distributed INSIDE the
          // min(): calc(min(85%,65ch) - 2.5rem) fails CSS type-checking (the
          // unresolvable percentage poisons the whole calc) and the declaration
          // would be dropped outright — wrapping each operand keeps both terms
          // valid against the containing block.
          'group-has-[[data-slot=message-avatar]]/message:max-w-[min(calc(85%-2.5rem),calc(65ch-2.5rem))]',
          // text-pretty belongs on bubbles: chat messages are one to three
          // lines, where a single dangling word on the last line is the most
          // visible typographic defect there is.
          'text-pretty rounded-2xl px-3.5 py-2',
          'group-data-[from=user]/message:bg-[var(--voice-user,var(--primary))] group-data-[from=user]/message:text-[var(--voice-user-foreground,var(--primary-foreground))]',
          'group-data-[from=assistant]/message:bg-[var(--voice-agent,var(--muted))] group-data-[from=assistant]/message:text-[var(--voice-agent-foreground,var(--foreground))]',
          ...BUBBLE_TAIL_AND_CASCADE,
          // The hairline edge: a 1px inset ring at 7% foreground. Muted lanes
          // on a light page (and dark-on-dark lanes) need it to read as
          // surfaces at all; saturated lanes barely show it. ::after because
          // the pseudo inherits the element's border-radius — including the
          // grouping cascade's per-corner overrides — with zero extra rules,
          // and z-order keeps it under the text but over the bubble fill.
          'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-foreground/7 after:content-[""]'
        ],
        // Flat is for long-form prose: measure still applies — a paragraph
        // stretching the full width of a chat column reads at 90+ characters
        // per line, well past comfortable. The cap is 68ch (prose measure),
        // still repaying the avatar gutter when one is present.
        variant === 'flat' &&
          'max-w-[min(100%,68ch)] py-1 group-has-[[data-slot=message-avatar]]/message:max-w-[min(calc(100%-2.5rem),calc(68ch-2.5rem))]',
        className
      )}
      {...props}
    />
  );
}

export interface MessageAvatarProps extends ComponentProps<typeof Avatar> {
  /** Image URL for the avatar. Omit to render initials. */
  src?: string;
  /** Name used for the fallback initials (and the image alt). */
  name?: string;
}

export function MessageAvatar({ src, name, className, ...props }: MessageAvatarProps) {
  // Up to two grapheme-safe initials, one per word ('Tapra Assistant' → 'TA',
  // a single-word Arabic name → its first letter). Array.from, never [0] or
  // slice: a naive index cuts a surrogate pair in half for emoji or non-BMP
  // names. Arabic letters don't case, so toUpperCase is a Latin-only no-op.
  const initial = name
    ? name
        .trim()
        .split(/\s+/)
        .map((word) => Array.from(word)[0] ?? '')
        .filter(Boolean)
        .slice(0, 2)
        .join('')
        .toUpperCase()
    : '';
  return (
    <Avatar
      data-slot='message-avatar'
      className={cn(
        // User avatars go to the inline-END of the row via ordering; assistant
        // avatars keep the default order-0 (inline-start). Order is logical in
        // flexbox — RTL mirrors it for free.
        'group-data-[from=user]/message:order-2',
        // Grouping: in a run of same-sender messages only the LAST one shows
        // its avatar; the rest collapse to invisible but keep their footprint,
        // so every bubble in the group stays aligned to the same edge.
        // `invisible`, never `hidden` — the geometry must not move.
        '[[data-slot=message][data-from=user]:has(+[data-slot=message][data-from=user])_&]:invisible',
        '[[data-slot=message][data-from=assistant]:has(+[data-slot=message][data-from=assistant])_&]:invisible',
        className
      )}
      {...props}
    >
      {src ? <AvatarImage src={src} alt={name ?? ''} /> : null}
      <AvatarFallback dir='auto'>{initial}</AvatarFallback>
    </Avatar>
  );
}

export interface MessageTypingProps extends HTMLAttributes<HTMLDivElement> {
  /** Accessible name announced for the indicator. Default 'Typing'. Pass your
      own for any other locale — user-facing strings are always props. */
  label?: string;
}

/**
 * The "agent is composing" indicator: three dots inside an assistant-shaped
 * bubble. It wears the exact lane surface, tail and grouping cascade of a
 * real bubble, so it nests into an assistant run as a promise of the message
 * that is coming — same width class of object, same seams — rather than
 * floating as foreign chrome.
 *
 * The motion contract is in MESSAGE_TYPING_CSS above: reading-direction wave
 * by DOM order, 2px rise, 1.2s cycle, parked static under reduced motion.
 * React 19 hoists and dedupes the stylesheet by href, so a page full of
 * threads pays for it exactly once.
 *
 * Render it as a child of Message (usually from='assistant', usually with a
 * MessageAvatar), and remove it the moment the first token of the real reply
 * lands — a typing indicator that survives the answer it promised is the
 * cheapest lie in chat UI.
 */
export function MessageTyping({ label = 'Typing', className, ...props }: MessageTypingProps) {
  return (
    <div
      data-slot='message-typing'
      role='img'
      aria-label={label}
      dir='auto'
      className={cn(
        // text-sm matters beyond typography: the height strut below measures
        // its line box from the font size, and the indicator must stand at
        // exactly the height of the one-line bubble it promises — a 16px
        // strut would make it TALLER than the message it becomes.
        'order-1 flex w-fit items-center gap-1 rounded-2xl px-3.5 py-2 text-sm',
        // Same line box as one line of text-sm/1.55 copy: the indicator is
        // exactly the height of the one-line bubble it stands in for, so the
        // swap (typing → message) never jumps the thread vertically.
        'leading-[1.55]',
        'bg-[var(--voice-agent,var(--muted))] text-[var(--voice-agent-foreground,var(--foreground))]',
        ...BUBBLE_TAIL_AND_CASCADE,
        // The lane corners. The cascade above is sender-generic; these pick
        // the lane. Standalone (and inside an assistant Message) typing
        // shows the assistant tail — the common case by far. Inside a user
        // Message the tail crosses lanes: the tail tightens at ee instead,
        // and es — the user's OUTER corner — is restored to 2xl: the base
        // es-xs would otherwise flatten the wrong corner of a user-lane
        // indicator. Both are logical corners, so RTL mirrors the whole
        // exchange for free.
        'rounded-es-xs',
        'group-data-[from=user]/message:rounded-es-2xl group-data-[from=user]/message:rounded-ee-xs',
        'after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:ring-1 after:ring-inset after:ring-foreground/7 after:content-[""]',
        'relative',
        className
      )}
      {...props}
    >
      <style href='tapra-message-typing' precedence='tapra-registry'>
        {MESSAGE_TYPING_CSS}
      </style>
      {/* The height strut: a zero-width space in the same text-sm/leading-1.55
          box as one line of copy. Without it the bubble is only as tall as
          the dots themselves (5px — 21px of surface instead of the 38px a
          one-line bubble stands at), and the typing → message swap jumps the
          thread vertically. The strut holds the line box open; the dots
          center inside it. -me-1 exactly cancels the flex gap the strut
          would otherwise introduce, keeping the dot cluster optically
          centered between the two 14px paddings. */}
      <span aria-hidden='true' className='-me-1 w-0 overflow-hidden select-none'>
        {'\u200B'}
      </span>
      {/* Ink is the lane foreground at reduced opacity — never the lane
          surface token itself (ink on surface vanishes), never --voice-ring
          (typing is not capture presence). opacity-40 is the no-stylesheet
          fallback only: while the animation runs the keyframes own the
          property, and under reduced motion the sheet parks the dots at
          0.55 — the unlayered colocated rule beats the layered utility. */}
      {[0, 1, 2].map((dot) => (
        <span
          key={dot}
          data-slot='message-typing-dot'
          aria-hidden='true'
          className='size-[5px] rounded-full bg-current opacity-40'
        />
      ))}
    </div>
  );
}

export type MessageActionsProps = HTMLAttributes<HTMLDivElement>;

/**
 * The action row for a bubble (copy / retry / read aloud). Where it appears
 * depends on the pointer: beside the bubble on precision pointers (an
 * ephemeral overlay that costs no layout), under the bubble on touch (always
 * visible, in flow).
 *
 * Reveal contract: on precision pointers the row is invisible until its
 * message is hovered or focus lands inside it — the modern chat pattern that
 * keeps a long log readable. The details that make it correct rather than cute:
 *
 * - On precision pointers the row is a zero-width strip inside the bubble row,
 *   its content overflowing into the horizontal lane beside the bubble. A flow
 *   row under the bubble would reserve its height even while invisible — in a
 *   same-sender run that dead space breaks the grouping rhythm (zipped bubbles
 *   32px apart instead of 4). An under-bubble overlay avoids that but bleeds
 *   into the next bubble's hover and click area, a hover trap that also steals
 *   clicks. Beside-the-bubble is the only placement that costs nothing and
 *   overlaps nothing: the lane is empty by construction (the width cap repays
 *   the avatar gutter; chat bubbles never fill their row).
 * - Coarse pointers keep it in flow and always visible — touch has no hover
 *   to discover an overlay with.
 * - pointer-events-none while hidden: an invisible button must never swallow
 *   a click meant for the space beside the bubble. Keyboard access is intact:
 *   the buttons stay focusable and focus-within reveals the row.
 * - The reveal is an asymmetric inverse pair on opacity: the row answers the
 *   hand fast (100ms in, on hover/focus-within) and settles out slower
 *   (150ms). No transform, no positional motion — a fade is all a
 *   high-frequency affordance earns, and reduced-motion users lose nothing
 *   because there is nothing positional to lose.
 *
 * To opt out (always-visible actions everywhere), delete the pointer-fine
 * classes; the in-flow row needs nothing else.
 *
 * In flow, the ps/pe-10 indent aligns the row with the bubble rather than
 * the avatar (8-unit avatar + 2-unit gap = 10). Both sides are indented
 * unconditionally: only the outer one is ever visible because the row's
 * justification pushes content against the opposite edge — two classes
 * instead of a per-sender conditional.
 */
export function MessageActions({ className, ...props }: MessageActionsProps) {
  return (
    <div
      data-slot='message-actions'
      className={cn(
        // Coarse pointers (touch): an always-visible flow row under the bubble
        // — there is no hover to discover anything else with. basis-full wraps
        // it onto its own line; the avatar indent aligns it with the bubble.
        'order-3 flex basis-full items-center gap-0.5 group-data-[from=user]/message:justify-end',
        // The avatar indent belongs to the flow layout only (coarse pointers):
        // it aligns the wrapped row with the bubble rather than the avatar.
        // In the zero-width strip it would displace the overflow origin 40px
        // into the bubble — so it is gated behind pointer-coarse outright,
        // not canceled downstream (specificity would fight back).
        'pointer-coarse:[[data-slot=message-avatar]~&]:ps-10 pointer-coarse:[[data-slot=message-avatar]~&]:pe-10',
        // Fine pointers: the row becomes a zero-width, zero-layout-cost strip
        // INSIDE the bubble row, anchored to the bubble's inner edge (assistant:
        // after the content; user: before it — order does both, in both writing
        // directions). It overflows visibly into the horizontal lane beside the
        // bubble, which is empty by construction: the width cap repays the
        // avatar gutter and chat bubbles never fill their row. No vertical
        // rhythm is spent — a hidden row beside the bubble is exactly nothing,
        // and consecutive same-sender bubbles keep their 4px zip. Unlike an
        // under-bubble overlay this never intersects another message's hover or
        // click area: the lane it bleeds into belongs to its own row.
        'pointer-fine:order-2 pointer-fine:basis-auto pointer-fine:w-0 pointer-fine:-mx-2 pointer-fine:self-center pointer-fine:overflow-visible',
        'pointer-fine:group-data-[from=user]/message:order-0',
        // The asymmetric inverse pair: 150ms settle-out at rest, overridden
        // to the 100ms answer-in while the reveal conditions hold. Because
        // the override lives inside the same pseudo-class states that reveal
        // the row, the faster duration governs exactly the frames in which
        // opacity is rising — the pair cannot invert itself.
        'transition-opacity duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]',
        'pointer-fine:pointer-events-none pointer-fine:opacity-0',
        'pointer-fine:group-hover/message:pointer-events-auto pointer-fine:group-hover/message:opacity-100 pointer-fine:group-hover/message:duration-100',
        'pointer-fine:group-focus-within/message:pointer-events-auto pointer-fine:group-focus-within/message:opacity-100 pointer-fine:group-focus-within/message:duration-100',
        className
      )}
      {...props}
    />
  );
}

export interface MessageActionProps extends ComponentProps<typeof Button> {
  /** Required accessible name — the button is icon-only. */
  label: string;
}

/**
 * One ghost icon action (copy / retry / read aloud). Always icon-sized: these
 * sit in a row under a bubble and must never compete with the message itself.
 * The visual button is 24px but the hit area pseudo-expands to 32px in every
 * direction — honest targeting on a row without inflating what the eye
 * reads as the control.
 */
export function MessageAction({ label, className, children, ...props }: MessageActionProps) {
  return (
    <Button
      data-slot='message-action'
      variant='ghost'
      size='icon-xs'
      aria-label={label}
      title={label}
      className={cn(
        'relative text-muted-foreground',
        // Hit expansion: +4px on every side, 24px visual to 32px target.
        // Pseudo-element, never padding: the glyph box must stay small or
        // the row reads as spaced-out chrome instead of a tight cluster.
        'before:absolute before:-inset-1 before:content-[""]',
        className
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

/** Delivery states a message can carry, mirroring the vocabulary messaging
    apps converged on. `read` tints through --voice-read with a --primary
    fallback, staying inside the semantic voice layer. */
export type MessageStatus = 'sending' | 'sent' | 'delivered' | 'read' | 'error';

const STATUS_ICON: Record<Exclude<MessageStatus, 'error'>, typeof Check> = {
  // 'sending' is a static clock, not a spinner: a scrolling log full of tiny
  // perpetual rotations is exactly the motion noise this library exists to
  // avoid, and the clock reads as "pending" in every messaging app already.
  sending: Clock3,
  sent: Check,
  delivered: CheckCheck,
  read: CheckCheck
};

const STATUS_LABEL: Record<MessageStatus, string> = {
  sending: 'Sending',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
  error: 'Failed to send'
};

export interface MessageTimestampProps extends HTMLAttributes<HTMLDivElement> {
  /** Delivery state. Renders the canonical icon before the time and sets
      data-state on the row for styling. */
  status?: MessageStatus;
  /** Accessible name for the status icon. Defaults are English; pass your own
      for any other locale — user-facing strings are always props. */
  statusLabel?: string;
  /** The message was edited after posting. Renders the edited marker before
      the time and sets data-edited on the row for styling. */
  edited?: boolean;
  /** Visible label for the edited marker. Default 'edited'. */
  editedLabel?: string;
  children?: ReactNode;
}

/**
 * Time and delivery state under a message — the small-print row. Children are
 * the formatted time exactly as the consumer renders it (locale, calendar,
 * 12/24h — formatting is never baked in here); the span re-resolves its own
 * direction with dir='auto', so Arabic-Indic digits and Latin digits both
 * order correctly. tabular-nums because a log of timestamps whose colons
 * jitter horizontally as seconds tick is a paper cut nobody can unsee.
 *
 * Typographic register: 11px, the size messaging apps converged on for
 * meta rows — small enough that a dense log reads as bubbles first and
 * apparatus second, large enough that the time is information rather than
 * texture.
 *
 * State honesty:
 *
 * - error replaces the quiet-icon treatment with the VISIBLE label — "Failed
 *   to send" in destructive ink — because a red glyph next to a timestamp is
 *   a hint, and the single most important fact about a failed message
 *   deserves a sentence. The time still follows, dimmed: when it was
 *   attempted is real information.
 * - edited renders its marker BEFORE the time, the position Telegram
 *   converged on: it modifies the message, not the delivery.
 *
 * Standalone, it wraps onto its own row and justifies to the sender's side.
 * Nested inside MessageActions, pass className='ms-2 basis-auto' and it
 * becomes the trailing inline item of the action row — after the icons,
 * never pushed to the row's opposite edge (ms-auto fights the row's own
 * justification and flips sides per sender).
 */
export function MessageTimestamp({
  status,
  statusLabel,
  edited = false,
  editedLabel = 'edited',
  className,
  children,
  ...props
}: MessageTimestampProps) {
  // Icon and label are derived in ONE narrowing so the JSX below never
  // re-indexes a record with a possibly-undefined key.
  const statusIcon =
    status !== undefined && status !== 'error'
      ? { Component: STATUS_ICON[status], label: STATUS_LABEL[status] }
      : null;
  return (
    <div
      data-slot='message-timestamp'
      data-state={status}
      data-edited={edited || undefined}
      className={cn(
        'order-3 flex basis-full items-center gap-1 text-[11px] leading-4 text-muted-foreground group-data-[from=user]/message:justify-end',
        '[[data-slot=message-avatar]~&]:ps-10 [[data-slot=message-avatar]~&]:pe-10',
        className
      )}
      {...props}
    >
      {status === 'error' ? (
        <>
          <AlertCircle
            aria-label={statusLabel ?? STATUS_LABEL.error}
            role='img'
            className='text-destructive size-3'
          />
          {/* The visible sentence: the failure is the headline of this row,
              not a tint on a glyph. The error time follows dimmed — it is
              the attempt time, real but secondary. */}
          <span dir='auto' className='text-destructive font-medium'>
            {statusLabel ?? STATUS_LABEL.error}
          </span>
        </>
      ) : null}
      {edited ? (
        <span dir='auto' className='text-muted-foreground/80'>
          {editedLabel}
        </span>
      ) : null}
      {children ? (
        <span
          dir='auto'
          className={cn('tabular-nums', status === 'error' && 'text-muted-foreground/80')}
        >
          {children}
        </span>
      ) : null}
      {/* The delivery glyph TRAILS the time — the order every messaging app
          converged on (WhatsApp, Signal, Telegram): time first, then the
          checks. It edits nothing about the text, it certifies the delivery,
          so it reads after the fact it certifies. Logical flex order means
          RTL mirrors it for free. The error state never reaches here: its
          visible sentence above IS the delivery information. */}
      {statusIcon ? (
        <statusIcon.Component
          aria-label={statusLabel ?? statusIcon.label}
          role='img'
          className={cn('size-3', status === 'read' && 'text-[var(--voice-read,var(--primary))]')}
        />
      ) : null}
    </div>
  );
}
