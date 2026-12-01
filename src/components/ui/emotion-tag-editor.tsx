'use client';

import { useMemo, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { firstStrongDirection } from '@/lib/voice-core';

/**
 * TTS script composer with inline emotion tags.
 *
 * Expressive TTS APIs read bracketed tags mid-script ("[whisper] والله ما
 * نسمع فيك" switches delivery). Raw textarea editing of tags is hostile:
 * users mistype brackets, lose count of what's billable text and what is
 * markup, and can't see the emotional shape of a script at a glance.
 *
 * Design decisions:
 * - The source of truth is the PLAIN string with tags inline — the exact
 *   thing the API consumes. No hidden rich-text model to drift out of sync;
 *   chips are a rendered visualization over text segments, not an editor AST.
 * - Editing happens in a real textarea (accessibility, IME, spellcheck,
 *   copy/paste — all native). The chipified preview renders beside it.
 *   Contenteditable chips-editors are an anti-pattern this component
 *   deliberately avoids.
 * - Tags are inserted AROUND the selection, never over it: clicking an
 *   emotion with text selected must not destroy user input. The insertion
 *   carries exactly one trailing space, and chip removal eats exactly that
 *   space — inserting then clicking the chip is a perfect undo.
 * - Base direction is computed over the SPOKEN text (tags stripped), not
 *   the raw string. Native dir="auto" reads the raw value, so a script
 *   opening with a Latin tag ("[whisper] والله ما نسمع فيك") lays out
 *   LTR although everything spoken is RTL — both surfaces resolve the same
 *   direction here so editor and preview never disagree.
 * - The tag vocabulary is data-driven: pass your provider's emotions.
 * - Character accounting is honest: billable count includes the tag text
 *   (that's how providers meter) but shows both numbers.
 */

export interface EmotionTag {
  /** Tag text without brackets, e.g. 'whisper'. */
  tag: string;
  /** Human label. Defaults to the tag. */
  label?: string;
  /** Short hint shown in pickers. */
  hint?: string;
}

export const DEFAULT_EMOTION_TAGS: EmotionTag[] = [
  { tag: 'normal', label: 'Normal', hint: 'Back to the plain voice' },
  { tag: 'happy', label: 'Happy', hint: 'Cheerful, excited' },
  { tag: 'sad', label: 'Sad', hint: 'Low, heavy' },
  { tag: 'angry', label: 'Angry', hint: 'Sharp, loud' },
  { tag: 'surprised', label: 'Surprised', hint: 'Caught off guard' },
  { tag: 'whisper', label: 'Whisper', hint: 'Quiet, secret' }
];

/** One parsed unit of a script: prose or bracketed tag markup, with exact
 *  source offsets so edits are surgery on the plain string. */
export interface Segment {
  kind: 'text' | 'tag';
  raw: string;
  tag?: EmotionTag;
  /** Bracketed markup that matches no known tag — shown as a broken chip. */
  unknown?: boolean;
  /** Offsets in the source script — removal surgery needs exact positions. */
  start: number;
  end: number;
  index: number;
}

/** Split a script into text and tag segments, in order. Unknown bracketed
 *  text becomes a tag segment with `unknown: true` — it IS bracketed markup
 *  (providers either reject it or read it aloud, both worth surfacing), not
 *  innocent prose; honest editing means showing it as a broken chip, not
 *  hiding it in the flow. */
export function splitEmotionScript(script: string, tags: EmotionTag[]): Segment[] {
  const known = new Map(tags.map((tag) => [tag.tag.toLowerCase(), tag]));
  const segments: Segment[] = [];
  const pattern = /\[([a-zA-Z][a-zA-Z0-9_-]*)\]/g;
  let cursor = 0;
  let index = 0;
  for (const match of script.matchAll(pattern)) {
    const position = match.index ?? 0;
    const name = (match[1] ?? '').toLowerCase();
    if (position > cursor) {
      segments.push({
        kind: 'text',
        raw: script.slice(cursor, position),
        start: cursor,
        end: position,
        index: index++
      });
    }
    const tag = known.get(name);
    segments.push({
      kind: 'tag',
      raw: match[0],
      tag,
      unknown: !tag,
      start: position,
      end: position + match[0].length,
      index: index++
    });
    cursor = position + match[0].length;
  }
  if (cursor < script.length) {
    segments.push({
      kind: 'text',
      raw: script.slice(cursor),
      start: cursor,
      end: script.length,
      index: index++
    });
  }
  return segments;
}

/** Billable character count: providers meter the tag text like any characters. */
export function billableLength(script: string): number {
  return Array.from(script).length;
}

/** Spoken characters only: script with every tag segment stripped — known
 *  AND unknown bracketed markup alike, since markup is never spoken as
 *  words in the intended contract (providers either consume it or reject
 *  the script). A provider that reads unknown tags literally is exactly
 *  the failure the broken-chip surfacing exists to prevent. */
export function spokenLength(script: string, tags: EmotionTag[]): number {
  const segments = splitEmotionScript(script, tags);
  return Array.from(
    segments
      .filter((segment) => segment.kind === 'text')
      .map((segment) => segment.raw)
      .join('')
  ).length;
}

export interface EmotionTagEditorProps extends Omit<HTMLAttributes<HTMLDivElement>, 'onChange'> {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Tag vocabulary. Default: the standard expressive set. */
  tags?: EmotionTag[];
  placeholder?: string;
  rows?: number;
  /** Show the character accounting footer. Default true. */
  showCounts?: boolean;
  labels?: {
    insertTag?: string;
    characters?: string;
    spoken?: string;
    preview?: string;
    /** Empty-state caption inside the preview panel. */
    emptyPreview?: string;
    /** aria-label of the script textarea. Default "Script editor". */
    editor?: string;
  };
}

export function EmotionTagEditor({
  value,
  defaultValue,
  onValueChange,
  tags = DEFAULT_EMOTION_TAGS,
  placeholder,
  rows = 5,
  showCounts = true,
  labels,
  className,
  ...props
}: EmotionTagEditorProps) {
  const [internal, setInternal] = useState(defaultValue ?? '');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const text = value !== undefined ? value : internal;

  const setText = (next: string) => {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  };

  const segments = useMemo(() => splitEmotionScript(text, tags), [text, tags]);

  /**
   * Insert a tag at the caret. Two invariants:
   * - a selection is never destroyed: the tag lands before it and the
   *   selected text survives untouched (hostile editors overwrite it);
   * - exactly one trailing space goes in — unless one is already there —
   *   so a tag never glues to the following word and removal is exact undo.
   *
   * Insertion goes through execCommand('insertText') so the edit joins the
   * textarea's NATIVE undo stack and the input event syncs React state —
   * Ctrl+Z undoes an insertion exactly, and the component state follows.
   * The deprecated-but-universal API has no replacement for undo-integrated
   * editing; browsers that refuse it fall back to direct surgery (which the
   * controlled commit accepts because the DOM is already correct — never a
   * stale frame for a fast keystroke or IME event to race).
   */
  const insertTag = (tag: EmotionTag) => {
    const textarea = textareaRef.current;
    const insertion = `[${tag.tag}]`;
    if (!textarea) {
      setText(`${text}${insertion} `);
      return;
    }
    const start = textarea.selectionStart ?? text.length;
    const needsSpace = text[start] !== ' ' && text[start] !== '\n';
    const trailing = needsSpace ? ' ' : '';
    const finalInsertion = insertion + trailing;
    textarea.focus();
    // Collapse the selection to its START first: the insertion lands before
    // it and the selected text survives untouched.
    textarea.setSelectionRange(start, start);
    const inserted = document.execCommand('insertText', false, finalInsertion);
    if (!inserted) {
      const next = `${text.slice(0, start)}${finalInsertion}${text.slice(start)}`;
      textarea.value = next;
      const caret = start + finalInsertion.length;
      textarea.setSelectionRange(caret, caret);
      setText(next);
    }
  };

  /**
   * Remove one tag occurrence by exact source offsets — chip click-to-delete.
   * Surgery on the plain string, never a parallel model: the textarea IS the
   * document. The removal takes the single trailing space with it when one
   * is present: the space BEFORE the tag is the word separator and always
   * survives, so "أهلا [happy] صباح" becomes "أهلا صباح" — never glued,
   * never double-spaced — and removing a freshly inserted tag at the start
   * of the script is an exact undo.
   *
   * Offsets come from the segment the chip was rendered from. They are
   * verified against the current string first: if the user edited since the
   * render, the nearest occurrence of that exact markup is found instead —
   * clicking a chip never removes the wrong characters. Same synchronous
   * DOM surgery as insertion: no stale frame, no lost races.
   */
  const removeTagAt = (start: number, end: number, raw: string) => {
    let from = start;
    let stop = end;
    if (text.slice(start, end) !== raw) {
      // Stale offsets: relocate the nearest occurrence of the same markup.
      const occurrences: number[] = [];
      let scan = text.indexOf(raw);
      while (scan !== -1) {
        occurrences.push(scan);
        scan = text.indexOf(raw, scan + 1);
      }
      if (occurrences.length === 0) return;
      from = occurrences.reduce((best, position) =>
        Math.abs(position - start) < Math.abs(best - start) ? position : best
      );
      stop = from + raw.length;
    }
    let after = stop;
    if (text[after] === ' ') after += 1;
    const textarea = textareaRef.current;
    textarea?.focus();
    if (textarea) {
      textarea.setSelectionRange(from, after);
      const removed = document.execCommand('delete', false);
      if (!removed) {
        const next = text.slice(0, from) + text.slice(after);
        textarea.value = next;
        textarea.setSelectionRange(from, from);
        setText(next);
      }
    } else {
      setText(text.slice(0, from) + text.slice(after));
    }
  };

  const billable = billableLength(text);
  const spoken = spokenLength(text, tags);

  /**
   * Base direction of the SPOKEN text — tags stripped — or null while the
   * script is empty or all-neutral (then the surfaces inherit the document
   * direction, the least surprising choice). Native dir="auto" on the
   * textarea reads the RAW value, so a script opening with a Latin tag would
   * lay out LTR although everything spoken is RTL; both surfaces take this
   * computed direction instead, so they always agree with each other and
   * with what the TTS engine will read.
   */
  const direction = useMemo(() => {
    const spokenText = segments
      .filter((segment) => segment.kind === 'text')
      .map((segment) => segment.raw)
      .join('');
    return firstStrongDirection(spokenText) ?? undefined;
  }, [segments]);

  const insertLabel = labels?.insertTag ?? 'Insert emotion';
  const previewLabel = labels?.preview ?? 'Script preview';

  return (
    <div data-slot='emotion-tag-editor' className={cn('space-y-2', className)} {...props}>
      <div role='group' aria-label={insertLabel} className='flex flex-wrap items-center gap-1.5'>
        <span className='text-muted-foreground me-1 text-xs font-medium'>{insertLabel}</span>
        {tags.map((tag) => (
          <button
            key={tag.tag}
            type='button'
            data-slot='emotion-tag-editor-insert'
            title={tag.hint}
            onClick={() => insertTag(tag)}
            className={cn(
              'border-border hover:bg-accent focus-visible:ring-ring/50 inline-flex h-6 touch-manipulation items-center rounded-full border px-1.5 text-[11px] font-medium',
              'transition-[color,background-color,border-color,scale] focus-visible:ring-3 focus-visible:outline-none active:scale-[0.96]',
              'motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-8 pointer-coarse:px-2.5 pointer-coarse:text-xs'
            )}
          >
            {tag.label ?? tag.tag}
          </button>
        ))}
      </div>

      <textarea
        ref={textareaRef}
        data-slot='emotion-tag-editor-input'
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={rows}
        dir={direction}
        aria-label={labels?.editor ?? 'Script editor'}
        placeholder={placeholder ?? 'Write your script… [whisper] tags switch the delivery'}
        className={cn(
          'w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 font-mono text-base leading-6 transition-colors md:text-sm',
          'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none'
        )}
      />

      <div
        data-slot='emotion-tag-editor-preview'
        dir={direction}
        aria-label={previewLabel}
        className='border-border bg-muted/40 rounded-lg border px-3 py-2 text-sm leading-7'
      >
        {text.trim() ? (
          segments.map((segment) =>
            segment.kind === 'tag' ? (
              <button
                key={segment.index}
                type='button'
                data-slot='emotion-tag-editor-tag'
                data-tag={segment.tag?.tag}
                data-unknown={segment.unknown || undefined}
                onClick={() => removeTagAt(segment.start, segment.end, segment.raw)}
                aria-label={
                  segment.unknown
                    ? `Unknown tag ${segment.raw} — remove`
                    : `Remove ${segment.tag?.label ?? segment.tag?.tag ?? segment.raw} tag`
                }
                title={
                  segment.unknown
                    ? `Unknown tag ${segment.raw} — providers reject or speak it literally. Click to remove.`
                    : `Remove [${segment.tag?.tag}]`
                }
                className={cn(
                  'mx-0.5 inline-flex h-6 cursor-pointer touch-manipulation items-center gap-1 rounded-full px-1.5 align-middle text-[11px] font-semibold',
                  'transition-[color,background-color,scale] focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none',
                  'active:scale-[0.96] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-7',
                  segment.unknown
                    ? 'bg-[var(--emotion-unknown-bg,color-mix(in_oklab,var(--destructive)_12%,transparent))] text-[var(--emotion-unknown-fg,var(--destructive))] line-through decoration-dotted'
                    : 'bg-[var(--emotion-tag-bg,var(--accent))] text-[var(--emotion-tag-fg,var(--accent-foreground))] hover:bg-[var(--emotion-tag-bg-hover,var(--accent))] hover:opacity-75'
                )}
              >
                <bdi dir={segment.unknown ? 'ltr' : undefined}>
                  {segment.tag?.label ?? segment.raw}
                </bdi>
                <span aria-hidden='true' className='text-[13px] leading-none opacity-60'>
                  ×
                </span>
              </button>
            ) : (
              <span key={segment.index} className='whitespace-pre-wrap [unicode-bidi:isolate]'>
                {segment.raw}
              </span>
            )
          )
        ) : (
          <span className='text-muted-foreground'>
            {labels?.emptyPreview ?? 'Your script with tags as chips'}
          </span>
        )}
      </div>

      {showCounts && (
        <div className='text-muted-foreground flex items-center gap-3 text-xs'>
          <span dir='ltr' className='tabular-nums'>
            {billable.toLocaleString('en-US')}{' '}
            {labels?.characters ?? (billable === 1 ? 'character billed' : 'characters billed')}
          </span>
          {spoken !== billable && (
            <span dir='ltr' className='tabular-nums'>
              {spoken.toLocaleString('en-US')} {labels?.spoken ?? 'spoken'}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
