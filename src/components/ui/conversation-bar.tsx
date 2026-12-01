'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref
} from 'react';
import { SendHorizonal, Square } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clampValue } from '@/lib/voice-core';
import { Button } from '@/components/ui/button';
import {
  VoiceButton,
  type VoiceButtonLabels,
  type VoiceButtonState
} from '@/components/ui/voice-button';
import type { AudioAnalyserBinding } from '@/hooks/use-audio-analyser';

/**
 * The voice-first composer: one surface where typing and talking are equal
 * citizens — the autogrowing text input and the VoiceButton share the same
 * controlled state vocabulary as the rest of the library.
 *
 * The geometry, and why it is what it is:
 *
 * - The strip is ONE control, visually: a single border, a single focus ring
 *   (`focus-within`, so it lights up for whichever child is engaged) and one
 *   continuous surface. Keyboard focus inside the composite carries a quiet
 *   INSET ring on the focused control itself — not a second outer outline
 *   (the double-outline paper cut), because the strip ring lights for every
 *   child equally and tabbing between mic and send would otherwise be
 *   invisible. Mouse users never see it; keyboard users depend on it.
 * - Everything is end-anchored (`items-end`): the input grows UPWARD line by
 *   line while the mic and send buttons stay pinned to the strip's bottom
 *   edge, exactly where the user's thumb/gaze already is. Controls never
 *   travel as the draft grows.
 * - The single-line geometry is exact: 36px buttons (icon-lg / VoiceButton
 *   icon size) and a 36px input row (20px line + 8+8px padding) inside 6px
 *   strip padding — the resting strip is a 50px control border-box (48px of
 *   content) with every glyph on the same optical centerline. No fractional
 *   alignment anywhere.
 * - The input autogrows without a single React render for LAYOUT: measurement
 *   writes height imperatively (collapse → read scrollHeight → restore,
 *   capped at `maxLines`), so a keystroke never round-trips through the
 *   reconciler for layout. An empty draft is always exactly one line — the
 *   measurement path is bypassed for it because scrollHeight counts the
 *   placeholder, and a wrapping placeholder must never inflate an empty
 *   composer. Past the cap the draft scrolls inside the input,
 *   thin-scrollbar styled — the strip's height is invariant once the cap is
 *   hit.
 * - Height changes are NOT animated. Typing is the highest-frequency
 *   interaction this component has; animating layout for it charges an
 *   attention tax on every keystroke (and transitions on height can't
 *   interrupt cleanly). Growth is instant — the same answer every serious
 *   composer converged on.
 *
 * Send and interrupt are ONE persistent button, never a swap:
 *
 * - The element never unmounts across the mode change, so its surface colors
 *   interpolate (primary → destructive) instead of snapping, and the two
 *   glyphs cross-fade through resident opacity/scale/blur layers — enter AND
 *   exit both animate, and interrupting mid-fade retargets smoothly.
 * - While the agent is speaking, interrupt wins the slot: barging in on a
 *   talking agent is the priority action in voice UX, and it is never more
 *   than one press away. Enter still sends a typed draft in that state —
 *   text send and voice interrupt are independent channels.
 * - The send press is silent when the draft is empty (button disabled, and
 *   Enter on an empty draft is swallowed without a newline flash — an empty
 *   message is never a valid state).
 *
 * Keyboard and IME contract — load-bearing, do not regress:
 *
 * - Enter sends, Shift+Enter inserts a newline. The Enter that CONFIRMS an
 *   IME composition must never send: it is how Arabic transliteration and
 *   East Asian IMEs commit a candidate, and sending on it ships half-written
 *   words. The guard is tripled — `nativeEvent.isComposing`, a
 *   compositionstart/end ref, and a compositionend timestamp — because
 *   keydowns during composition surface in Chrome with key === 'Enter', and
 *   Safari fires compositionend BEFORE the commit keydown (with isComposing
 *   already false), an ordering both boolean guards miss. The timestamp
 *   treats any Enter within 50ms of compositionend as the commit key.
 * - `enterKeyHint='send'` labels the mobile return key honestly: the handler
 *   treats every Enter as a send, so the key cap should say what it does —
 *   the hint is truth in labeling, never a behavior change.
 * - Focus returns to the input after a button-send: a clicked send must not
 *   end the typing session. Mouse users never notice; keyboard users depend
 *   on it.
 * - The input carries dir='auto': the first strong character of each draft
 *   decides its alignment — a Derja draft right-aligns while a French one
 *   left-aligns in the same bar. All chrome is logical; there is not one
 *   physical left/right in this file.
 *
 * Controlled or uncontrolled text: pass `value`+`onValueChange` or nothing.
 * Uncontrolled clears itself after send; controlled text is owned by the
 * parent — `onSend` is the signal to clear YOUR state, because the source of
 * truth must have exactly one writer.
 *
 * The state machine is controlled, exactly like VoiceButton's: the bar
 * renders `state` (and mirrors it onto data-state for the strip), the parent
 * owns transitions. `onVoicePress` fires in every state; what a press means
 * is the parent's decision. Audio input is injected through `binding`, never
 * acquired — the same binding can feed the orb, the waveform and this bar.
 */

/** The colocated CSS: only what utilities cannot express — the input's
    scrollbar theming (a browser surface that should never ship unstyled in a
    polished composer), the reduced-motion floor for the icon crossfade, and
    the action button's hit-area floor. */
const CONVERSATION_BAR_CSS = `
[data-slot='conversation-bar-input'] {
  scrollbar-width: thin;
  scrollbar-color: var(--border) transparent;
}
[data-slot='conversation-bar-input']::-webkit-scrollbar {
  width: 6px;
}
[data-slot='conversation-bar-input']::-webkit-scrollbar-thumb {
  background: var(--border);
  border-radius: 999px;
}
[data-slot='conversation-bar-input']::-webkit-scrollbar-track {
  background: transparent;
}
/* Hit-area floor: 36px visuals grow to the library's 40px standard the same
   way VoiceButton's does — an invisible pseudo-element. The expansion (2px
   per side) stays inside the 4px layout gap and the strip's 6px padding, so
   neighbors and the strip edge are never overlapped. */
[data-slot='conversation-bar-action'] {
  position: relative;
}
[data-slot='conversation-bar-action']::before {
  content: '';
  position: absolute;
  inset: -2px;
}
/* Disabled opacity is SINGLE-sourced: the strip fades as a whole, so the
   controls inside must not dim a second time (two 50%s compound to an
   unreadable 25%). The neutralization is scoped to the data-disabled strip
   only — a send button disabled by an EMPTY draft keeps its own dimming,
   because nothing else signals that state. */
[data-slot='conversation-bar'][data-disabled] [data-slot='voice-button']:disabled,
[data-slot='conversation-bar'][data-disabled] [data-slot='conversation-bar-action']:disabled {
  opacity: 1;
}
`;

/** The one-time layout-effect shim: measurement must run before paint, and
    React 19 server rendering never warns for client-only layout effects —
    but the registry pattern stays explicit about the split. */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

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
  /** Interrupt press. The action button becomes interrupt while state is 'speaking'. */
  onInterrupt?: () => void;
  /** Injected audio input forwarded to the VoiceButton. */
  binding?: AudioAnalyserBinding | null;
  /** Default 'Type a message…'. Also the input's aria-label. */
  placeholder?: string;
  /** Controlled input value. */
  value?: string;
  /** Controlled input change. */
  onValueChange?: (value: string) => void;
  /** Uncontrolled initial value. */
  defaultValue?: string;
  /** Disable the whole bar: input and all actions. */
  disabled?: boolean;
  /** Maximum autogrow height, in lines of text. 1-12, default 5 — past it the draft scrolls inside the input. */
  maxLines?: number;
  /** aria-label overrides. */
  labels?: ConversationBarLabels;
  /** Content rendered before the input (attach buttons, menus). End-anchored with the other controls. */
  leading?: ReactNode;
  /** Ref to the strip element. */
  ref?: Ref<HTMLDivElement>;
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
  maxLines = 5,
  labels,
  leading,
  className,
  ref,
  ...props
}: ConversationBarProps) {
  const controlled = value !== undefined;
  const [internal, setInternal] = useState(defaultValue ?? '');
  const draft = controlled ? value : internal;
  const composingRef = useRef(false);
  // Safari fires compositionend BEFORE the Enter keydown that commits the
  // composition, with isComposing already false — both boolean guards are
  // open at exactly the wrong moment. The timestamp closes the race: the
  // commit keydown follows compositionend within milliseconds, while a human
  // pressing Enter deliberately after confirming a candidate is never that
  // fast. 50ms matches what every hardened composer (and the browsers
  // themselves) converged on for this race.
  const compositionEndAtRef = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const lines = Math.round(clampValue(maxLines, 1, 12));

  const setDraft = (next: string) => {
    if (controlled) onValueChange?.(next);
    else setInternal(next);
  };

  /**
   * The autogrow measure: collapse → read → restore, capped at maxLines.
   * Everything is imperative — a keystroke never pays a React render for its
   * layout. Collapsing to zero is the standard trick that makes scrollHeight
   * report the FULL content height regardless of the current box height;
   * the whole write-read-write sequence is synchronous inside one frame, so
   * nothing flashes. Line-height is measured, never assumed: themes may
   * restyle the input freely and the cap stays exact.
   */
  const measure = useCallback(() => {
    const element = inputRef.current;
    if (!element) return;
    const computed = getComputedStyle(element);
    const fontSize = parseFloat(computed.fontSize) || 14;
    const rawLineHeight = parseFloat(computed.lineHeight);
    const lineHeight = Number.isFinite(rawLineHeight) ? rawLineHeight : fontSize * 1.2;
    const padY = parseFloat(computed.paddingTop) + parseFloat(computed.paddingBottom);
    const cap = lineHeight * lines + padY;
    element.style.maxHeight = `${cap}px`;
    // An EMPTY draft is exactly one line, always. The measurement below cannot
    // be trusted for it: scrollHeight counts the rendered PLACEHOLDER, and a
    // placeholder that wraps (long marketing copy, a narrow bar — worst when
    // the listening waveform narrows the input further) would inflate the
    // empty composer to two, three, four phantom lines of nothing. The resting
    // strip is a one-line control, so the measurement path is bypassed for the
    // empty draft — and the placeholder never paints inside the input at all
    // (see the overlay at the textarea: no native attribute reaches the DOM),
    // which is what makes this fast path unconditionally correct.
    if (element.value === '') {
      element.style.height = `${lineHeight + padY}px`;
      element.style.overflowY = 'hidden';
      return;
    }
    element.style.height = '0px';
    const content = element.scrollHeight;
    const grows = content > cap + 0.5;
    element.style.height = `${Math.min(content, cap)}px`;
    // overflow switches imperatively with the cap crossing: hidden below it
    // (no scrollbar chrome ever flashes mid-grow), auto above (the draft
    // scrolls inside the input and the strip stops growing).
    element.style.overflowY = grows ? 'auto' : 'hidden';
  }, [lines]);

  // Measure on mount and whenever the text or the cap changes. The layout
  // effect timing matters: heights land before paint, so a controlled parent
  // restoring a multi-line draft never shows a one-frame collapsed input.
  useIsomorphicLayoutEffect(() => {
    measure();
  }, [measure, draft]);

  // Width-driven rewraps change the content height without any keystroke:
  // the ResizeObserver catches panel resizes, viewport rotations and sidebar
  // openings. Late-loading fonts change line metrics silently — one re-measure
  // on fonts.ready closes that gap.
  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(element);
    let cancelled = false;
    void document.fonts?.ready.then(() => {
      if (!cancelled) measure();
    });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [measure]);

  const send = () => {
    const text = draft.trim();
    if (!text || disabled) return;
    onSend?.(text);
    // Uncontrolled clears itself; controlled text belongs to the parent, and
    // a component that silently edits it creates two sources of truth.
    if (!controlled) setInternal('');
    // A click-send must not end the typing session — the caret goes back to
    // the input so the next message starts typing immediately. Enter-send
    // never left it; the focus call is a no-op there.
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // Composition Enter commits the IME session — it is not a send, and it is
    // not ours to cancel: preventDefault on a composition keydown interferes
    // with the commit itself in some engines, so the IME owns this key
    // entirely. The guard is tripled: isComposing covers Chrome's in-flight
    // commit keydown, the ref covers engines that skip isComposing there, and
    // the timestamp covers Safari's inverted ordering where compositionend
    // has ALREADY fired (both booleans false) before the commit keydown.
    if (
      event.nativeEvent.isComposing ||
      composingRef.current ||
      Date.now() - compositionEndAtRef.current < 50
    )
      return;
    // preventDefault is unconditional for a plain owned Enter: even a
    // swallowed send (empty draft, disabled) must never insert a newline —
    // a newline that appears for a frame and vanishes reads as a glitch.
    event.preventDefault();
    send();
  };

  const speaking = state === 'speaking';
  // Interrupt wins the action slot only when a handler exists — a bar without
  // interrupt wiring keeps the honest send button in every state.
  const interrupting = speaking && Boolean(onInterrupt);
  const canSend = !disabled && draft.trim().length > 0;
  const actionLabel = interrupting
    ? (labels?.interrupt ?? 'Stop speaking')
    : (labels?.send ?? 'Send message');

  return (
    <div
      data-slot='conversation-bar'
      data-state={state}
      data-empty={draft.trim().length === 0 || undefined}
      data-disabled={disabled || undefined}
      ref={ref}
      className={cn(
        // One strip, one ring: focus-within lights the whole control for
        // whichever child is engaged — the ring belongs to the composite,
        // never doubly to a button inside it. items-end pins every control
        // to the strip's bottom edge as the input grows upward. The explicit
        // transition list includes box-shadow because the ring IS a shadow:
        // transition-colors alone would pop it in instantly instead of
        // letting it settle with the border.
        'flex items-end gap-1 rounded-xl border border-input bg-background p-1.5 transition-[color,background-color,border-color,box-shadow,opacity] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30',
        disabled && 'opacity-50',
        className
      )}
      {...props}
    >
      {/* React 19 hoists and dedupes <style> only when BOTH href and
          precedence are present — precedence alone renders inline per
          instance, once per bar on the page. */}
      <style href='tapra-conversation-bar' precedence='tapra-registry'>
        {CONVERSATION_BAR_CSS}
      </style>
      {leading}
      {/*
        The input sits in a positioning context of its own so the placeholder
        overlay can land exactly on the text row. The placeholder is NOT the
        native textarea attribute: a native placeholder wraps, scrollHeight
        counts it, and the empty composer inflates phantom lines — plus a
        wrapped native placeholder can never be truncated cleanly (Firefox
        honors white-space on the input itself, so nowrap there destroys real
        wrapping). The overlay is the only surface that gets all three right:
        one line, ellipsis at the inline end, zero effect on measurement or
        interaction (pointer-events-none, aria-hidden — the input keeps the
        placeholder string as its aria-label, so assistive tech hears it
        exactly once). The 100px floor is the typing-space guarantee: text
        input is never valid below roughly four characters of room, so when
        the strip compresses (a phone-width voice-call pane with the waveform
        slot open) the waveform slot inside the voice button is what yields —
        this frame does not go under 100px, which keeps ~80px of usable text
        column at 320px viewports.
      */}
      <div data-slot='conversation-bar-input-frame' className='relative min-w-[100px] flex-1'>
        {draft === '' ? (
          <span
            data-slot='conversation-bar-placeholder'
            aria-hidden='true'
            dir='auto'
            className='text-muted-foreground pointer-events-none absolute inset-x-0 top-1/2 block -translate-y-1/2 truncate px-2.5 text-sm leading-5 whitespace-nowrap select-none pointer-coarse:text-base'
          >
            {placeholder}
          </span>
        ) : null}
        <textarea
          ref={inputRef}
          data-slot='conversation-bar-input'
          dir='auto'
          rows={1}
          value={draft}
          disabled={disabled}
          aria-label={placeholder}
          enterKeyHint='send'
          onChange={(event) => {
            setDraft(event.target.value);
            // The layout effect measures on the draft state commit — one frame
            // later in concurrent rendering. Measuring here too keeps growth on
            // the keystroke's own frame; the write is idempotent, so the effect
            // pass is free.
            measure();
          }}
          onKeyDown={handleKeyDown}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            compositionEndAtRef.current = Date.now();
          }}
          className={cn(
            // 20px line + 8+8px padding = exactly 36px — the resting row shares
            // the buttons' optical centerline. px-2.5 puts the text 16px from
            // the strip's edge (6px strip padding + 10px here), the standard
            // composer inset. The frame div owns flex-1/min-w-0; the input itself
            // is a block filling it (no inline-baseline gap under the box). No
            // self-stretch: the input keeps its measured height and end-anchors
            // with everything else, so a taller `leading` node never inflates
            // the text row.
            //
            // pointer-coarse:text-base is the iOS zoom truce: Safari zooms the
            // page on focus for any input under 16px and never zooms back out,
            // wrecking the composer's surroundings on exactly the devices this
            // bar is built for. Only the font size moves — leading-5 is pinned,
            // so the 36px row geometry is identical on every input modality.
            //
            // No disabled:opacity-50 here: the strip already fades to opacity-50
            // as a whole, and a second 50% on the input compounds to 25% —
            // unreadable instead of merely inert.
            'block w-full resize-none border-0 bg-transparent px-2.5 py-2 text-sm leading-5 shadow-none outline-none pointer-coarse:text-base',
            'disabled:cursor-not-allowed'
          )}
        />
      </div>
      {/*
        size='default', not 'icon': the bar-size VoiceButton carries its width-
        glide waveform slot — listening opens it and the user's own voice paints
        live inside the control they just pressed, the signature feedback of a
        voice-first composer. The strip absorbs the width change smoothly: the
        input is the flexible item, so the glide never jumps layout.
      */}
      <VoiceButton
        state={state}
        binding={binding}
        size='default'
        variant='ghost'
        disabled={disabled}
        labels={labels}
        onPress={onVoicePress}
        className={cn(
          // Keyboard focus inside the composite reads as an INSET ring on the
          // focused control itself: the outer strip ring lights for every
          // child equally, so tabbing between mic and send would otherwise be
          // invisible — nothing changes on screen. Inset, not outset, so the
          // one-strip-one-ring silhouette is never doubled. Mouse users never
          // see it (focus-visible).
          //
          // `shrink` overrides the Button primitive's `shrink-0` — and it is
          // the squeeze contract of the whole strip: at narrow widths the
          // VOICE control yields before the text input does, because typing
          // in a crushed 30px slot is dead UX while a compressed waveform is
          // merely a narrower meter. Flex does the compression work. The
          // `min-w-0` is load-bearing: without it the button's automatic
          // minimum size freezes at its full open width and nothing ever
          // compresses; with it the compression propagates INTO the button
          // where the media slot's own rest-width floor (the icon's width)
          // is the real backstop, so the button can never vanish below a
          // working mic control. The input frame's 100px floor never loses
          // to the waveform either. At comfortable widths nothing here
          // engages — the slot glides to its full 96px exactly as before.
          'shrink min-w-0 focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60'
        )}
      />
      {/*
        The persistent action button: one element, two modes. data-action is
        the styling hook; the icons are both resident in a stacked grid and
        cross-fade (opacity/scale/blur, interruptible), so the mode change is
        a morph, never a swap — and a rapid speaking↔listening oscillation
        retargets mid-fade instead of restarting.
      */}
      <Button
        data-slot='conversation-bar-action'
        data-action={interrupting ? 'interrupt' : 'send'}
        variant={interrupting ? 'destructive' : 'default'}
        size='icon-lg'
        disabled={interrupting ? disabled : !canSend}
        aria-label={actionLabel}
        title={actionLabel}
        onClick={interrupting ? onInterrupt : send}
        className={cn(
          'shrink-0 focus-visible:border-transparent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60',
          'transition-[color,background-color,border-color,box-shadow,opacity,translate,scale] active:scale-[0.96]'
        )}
      >
        <span data-slot='conversation-bar-action-icon' className='relative grid place-items-center'>
          {/*
            The RTL mirror wraps the glyph instead of riding the crossfade
            layer: uniform scale-x and uniform scale are the same CSS property,
            so one class list can never carry both — the mirror wins or loses
            by stylesheet order, a coin flip. Splitting them across elements
            keeps the concerns apart: the crossfade layer owns opacity/scale/
            blur, the glyph inside it carries the static rtl:-scale-x-100
            mirror, and the two compose multiplicatively — mirrored glyphs
            shrink correctly on exit.
          */}
          <span
            className={cn(
              'col-start-1 row-start-1 flex items-center justify-center',
              'transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:scale-100 motion-reduce:blur-none motion-reduce:transition-none',
              interrupting ? 'scale-[0.25] opacity-0 blur-[4px]' : 'scale-100 opacity-100 blur-none'
            )}
          >
            <SendHorizonal aria-hidden='true' className='size-4 rtl:-scale-x-100' />
          </span>
          <span
            className={cn(
              'col-start-1 row-start-1 flex items-center justify-center',
              'transition-[opacity,scale,filter] duration-300 ease-[cubic-bezier(0.2,0,0,1)] motion-reduce:scale-100 motion-reduce:blur-none motion-reduce:transition-none',
              interrupting ? 'scale-100 opacity-100 blur-none' : 'scale-[0.25] opacity-0 blur-[4px]'
            )}
          >
            <Square aria-hidden='true' className='size-3.5 fill-current' />
          </span>
        </span>
      </Button>
    </div>
  );
}
