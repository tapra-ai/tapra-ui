'use client';

import { useRef, useState, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { SendHorizonal, Square } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  VoiceButton,
  type VoiceButtonLabels,
  type VoiceButtonState
} from '@/components/ui/voice-button';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * The voice-first composer: one surface where typing and talking are equal
 * citizens — the text input and the VoiceButton share the same controlled
 * state vocabulary as the rest of the library.
 *
 * Decisions that matter:
 *
 * - The state machine is controlled, exactly like VoiceButton's: the bar
 *   renders `state`, the parent owns transitions. `onVoicePress` fires in
 *   every state; while `speaking`, a dedicated interrupt button appears —
 *   interrupting a talking agent is a first-class action in voice UX, not a
 *   side effect of re-pressing the mic.
 * - Enter sends, Shift+Enter is reserved for multi-line upgrades. The IME
 *   composition guard is load-bearing: `nativeEvent.isComposing` must suppress
 *   the send, because Enter is how Arabic transliteration and East Asian IMEs
 *   COMMIT a composition — sending on that keystroke ships half-written words.
 *   (Keypresses during composition still surface as keydown in Chrome; relying
 *   on `key === 'Enter'` alone is the classic regression.)
 * - The input carries dir='auto': the user's first strong character decides
 *   alignment per message, so a Derja draft right-aligns while a French one
 *   left-aligns in the same bar. All chrome stays logical — zero physical
 *   left/right in this file.
 * - Controlled or uncontrolled text: pass `value`+`onValueChange` or nothing.
 *   Uncontrolled clears itself after send; controlled text is owned by the
 *   parent — `onSend` is the signal to clear YOUR state, because the source
 *   of truth must have exactly one writer.
 */

export interface ConversationBarLabels extends VoiceButtonLabels {
  /** aria-label of the send button. Default 'Send message'. */
  send?: string;
  /** aria-label of the interrupt button. Default 'Stop speaking'. */
  interrupt?: string;
}

export interface ConversationBarProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onSubmit'> {
  /** The agent state, controlled by the parent. Default 'idle'. */
  state?: VoiceButtonState;
  /** Called with the trimmed draft on send. The input is never cleared for controlled usage. */
  onSend?: (text: string) => void;
  /** Voice button press, in every state — meaning is the parent's (start/stop/cancel). */
  onVoicePress?: () => void;
  /** Interrupt press. Only rendered while state is 'speaking'. */
  onInterrupt?: () => void;
  /** Injected audio input forwarded to the VoiceButton. */
  binding?: AudioAnalyserBinding | null;
  /** Default 'Type a message…'. */
  placeholder?: string;
  /** Controlled input value. */
  value?: string;
  /** Controlled input change. */
  onValueChange?: (value: string) => void;
  /** Uncontrolled initial value. */
  defaultValue?: string;
  /** Disable the whole bar: input and all actions. */
  disabled?: boolean;
  /** aria-label overrides. */
  labels?: ConversationBarLabels;
  /** Content rendered before the input (attach buttons, menus). */
  leading?: ReactNode;
}

export function ConversationBar({
  state = 'idle',
  onSend,
  onVoicePress,
  onInterrupt,
  binding = null,
  placeholder = 'Type a message…',
  value,
  onValueChange,
  defaultValue,
  disabled = false,
  labels,
  leading,
  className,
  ...props
}: ConversationBarProps) {
  const controlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue ?? '');
  const draft = controlled ? value : internal;
  const composingRef = useRef(false);

  const setDraft = (next: string) => {
    if (controlled) onValueChange?.(next);
    else setInternal(next);
  };

  const send = () => {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend?.(text);
    // Uncontrolled clears itself; controlled text belongs to the parent, and
    // a component that silently edits it creates two sources of truth.
    if (!controlled) setInternal('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // Composition Enter commits the IME session — it is not a send.
    if (event.nativeEvent.isComposing || composingRef.current) return;
    event.preventDefault();
    send();
  };

  const speaking = state === 'speaking';
  const canSend = !disabled && draft.trim().length > 0;

  return (
    <div
      data-slot='conversation-bar'
      data-state={state}
      className={cn(
        'flex items-center gap-1.5 rounded-xl border border-input bg-background px-1.5 py-1.5 transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30',
        disabled && 'opacity-50',
        className
      )}
      {...props}
    >
      {leading}
      <Input
        data-slot='conversation-bar-input'
        dir='auto'
        value={draft}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={() => {
          composingRef.current = false;
        }}
        className='h-8 flex-1 border-0 bg-transparent px-2 shadow-none focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent'
      />
      <VoiceButton
        state={state}
        binding={binding}
        size='icon'
        variant='ghost'
        disabled={disabled}
        labels={labels}
        onPress={onVoicePress}
      />
      {speaking && onInterrupt ? (
        <Button
          data-slot='conversation-bar-interrupt'
          variant='destructive'
          size='icon'
          disabled={disabled}
          aria-label={labels?.interrupt ?? 'Stop speaking'}
          title={labels?.interrupt ?? 'Stop speaking'}
          onClick={onInterrupt}
        >
          <Square aria-hidden='true' className='fill-current' />
        </Button>
      ) : (
        <Button
          data-slot='conversation-bar-send'
          size='icon'
          aria-label={labels?.send ?? 'Send message'}
          title={labels?.send ?? 'Send message'}
          disabled={!canSend}
          onClick={send}
        >
          <SendHorizonal aria-hidden='true' className='rtl:-scale-x-100' />
        </Button>
      )}
    </div>
  );
}
