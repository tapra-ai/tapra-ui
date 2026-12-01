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
        'order-1 w-fit [direction:inherit] text-start text-sm wrap-break-word whitespace-pre-line [unicode-bidi:plaintext]',
        variant === 'contained' && [
          'max-w-[min(85%,65ch)]',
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
          // The tail: sender-side bottom corner tightens to xs. Logical corner
          // utilities (rounded-ee = end-end) resolve against the element's
          // direction — pinned to the thread by [direction:inherit] above — so
          // in an RTL thread the user's tail sits bottom-left regardless of
          // the message's own language, exactly where the lane geometry puts it.
          'group-data-[from=user]/message:rounded-ee-xs',
          'group-data-[from=assistant]/message:rounded-es-xs',
          // Grouping, the cascade. Followed-by-same-sender: the tail relaxes
          // from xs to sm (this bubble is not the end of the run). Preceded-
          // by-same-sender: the sender-side TOP corner tightens to sm, so
          // consecutive bubbles nest into each other instead of floating as
          // two unrelated pills. (:has() is Baseline 2024; in older browsers
          // the corners stay at their single-message values — a graceful
          // degradation to the ungrouped look, never a break.)
          '[[data-slot=message][data-from=user]:has(+[data-slot=message][data-from=user])_&]:rounded-ee-sm',
          '[[data-slot=message][data-from=assistant]:has(+[data-slot=message][data-from=assistant])_&]:rounded-es-sm',
          '[[data-slot=message][data-from=user]+[data-slot=message][data-from=user]_&]:rounded-se-sm',
          '[[data-slot=message][data-from=assistant]+[data-slot=message][data-from=assistant]_&]:rounded-ss-sm'
        ],
        // Flat is for long-form prose: the bubble cap makes no sense there —
        // full width, but still repaying the avatar gutter when one is present.
        variant === 'flat' &&
          'max-w-full py-1 group-has-[[data-slot=message-avatar]]/message:max-w-[calc(100%-2.5rem)]',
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
 * - The reveal is an opacity transition under 150ms — a high-frequency
 *   interaction, so no transform, no motion beyond a fade; reduced-motion
 *   users lose nothing because there is nothing positional to lose.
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
        'transition-opacity',
        // Hidden only on precision pointers; the reveal must be gated the same
        // way. The un-gated group-focus-within classes used here before emitted
        // EARLIER in the stylesheet than the pointer-fine hiding rules and lost
        // every tie — keyboard focus never revealed the row. Inside one media
        // list the last matching rule wins, and focus must beat hover.
        'pointer-fine:pointer-events-none pointer-fine:opacity-0',
        'pointer-fine:group-hover/message:pointer-events-auto pointer-fine:group-hover/message:opacity-100',
        'pointer-fine:group-focus-within/message:pointer-events-auto pointer-fine:group-focus-within/message:opacity-100',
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
 */
export function MessageAction({ label, className, children, ...props }: MessageActionProps) {
  return (
    <Button
      data-slot='message-action'
      variant='ghost'
      size='icon-xs'
      aria-label={label}
      title={label}
      className={cn('text-muted-foreground', className)}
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
 * Standalone, it wraps onto its own row and justifies to the sender's side.
 * Nested inside MessageActions, pass className='ms-2 basis-auto' and it
 * becomes the trailing inline item of the action row — after the icons,
 * never pushed to the row's opposite edge (ms-auto fights the row's own
 * justification and flips sides per sender).
 */
export function MessageTimestamp({
  status,
  statusLabel,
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
      className={cn(
        'order-3 flex basis-full items-center gap-1 text-xs text-muted-foreground group-data-[from=user]/message:justify-end',
        '[[data-slot=message-avatar]~&]:ps-10 [[data-slot=message-avatar]~&]:pe-10',
        className
      )}
      {...props}
    >
      {status === 'error' ? (
        <AlertCircle
          aria-label={statusLabel ?? STATUS_LABEL.error}
          role='img'
          className='text-destructive size-3'
        />
      ) : statusIcon ? (
        <statusIcon.Component
          aria-label={statusLabel ?? statusIcon.label}
          role='img'
          className={cn('size-3', status === 'read' && 'text-[var(--voice-read,var(--primary))]')}
        />
      ) : null}
      {children ? (
        <span dir='auto' className='tabular-nums'>
          {children}
        </span>
      ) : null}
    </div>
  );
}
