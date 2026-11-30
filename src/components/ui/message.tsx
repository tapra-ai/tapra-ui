import type { ComponentProps, HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';

/**
 * Chat message primitives for voice-agent conversations. Presentational only:
 * no state, no effects, no client runtime — every part is server-renderable,
 * because a conversation log is exactly the kind of content that should
 * stream from the server.
 *
 * Two design decisions carry the weight:
 *
 * - Bidi correctness per message, not per thread. A Derja user message and a
 *   French assistant reply live in the same conversation; `dir='auto'` on
 *   every text surface lets each message resolve its own base direction while
 *   the ROW layout stays logical (flexbox mirroring does the alignment work —
 *   there is not a single left/right physical class in this file).
 * - Bubble colors come from the semantic voice token layer, ALWAYS with
 *   use-site fallbacks (`var(--voice-user, var(--primary))`): the component
 *   reads correctly in a stock shadcn theme with zero global writes, and a
 *   single `--voice-user` re-theme changes every user bubble at once.
 */

export interface MessageProps extends HTMLAttributes<HTMLDivElement> {
  /** Who sent the message. `'user' | 'assistant'` are the styled cases; the
      union stays open so product-specific roles can still flow through data-from. */
  from: 'user' | 'assistant' | (string & {});
}

export function Message({ from, className, ...props }: MessageProps) {
  return (
    <div
      data-slot='message'
      data-from={from}
      className={cn('group/message flex w-full flex-col gap-1', className)}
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
      // dir='auto' is the critical line in this file: the paragraph's internal
      // alignment follows its own first strong character, so Arabic text
      // right-aligns and Latin text left-aligns inside the same thread.
      dir='auto'
      className={cn(
        'w-fit max-w-[85%] text-start wrap-break-word group-data-[from=user]/message:self-end group-data-[from=assistant]/message:self-start',
        variant === 'contained' && [
          'rounded-xl px-3 py-2',
          'group-data-[from=user]/message:bg-[var(--voice-user,var(--primary))] group-data-[from=user]/message:text-[var(--voice-user-foreground,var(--primary-foreground))]',
          'group-data-[from=assistant]/message:bg-[var(--voice-agent,var(--muted))] group-data-[from=assistant]/message:text-[var(--voice-agent-foreground,var(--foreground))]'
        ],
        // Flat is for long-form prose: the 85% bubble cap makes no sense there.
        variant === 'flat' && 'max-w-full py-1',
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
  // Array.from: grapheme-safe initial — a naive [0] slices a surrogate pair
  // in half for emoji or non-BMP names.
  const initial = name ? (Array.from(name)[0] ?? '').toUpperCase() : '';
  return (
    <Avatar
      data-slot='message-avatar'
      className={cn(
        'group-data-[from=user]/message:self-end group-data-[from=assistant]/message:self-start',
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

export function MessageActions({ className, ...props }: MessageActionsProps) {
  return (
    <div
      data-slot='message-actions'
      className={cn(
        'flex items-center gap-0.5 group-data-[from=user]/message:self-end group-data-[from=assistant]/message:self-start',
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
