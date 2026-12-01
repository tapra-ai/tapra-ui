'use client';

import { useMemo, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';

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

interface Segment {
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

/** Spoken characters only: script with every known tag stripped. */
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

  const insertTag = (tag: EmotionTag) => {
    const textarea = textareaRef.current;
    const insertion = `[${tag.tag}]`;
    if (!textarea) {
      setText(`${text}${insertion} `);
      return;
    }
    const start = textarea.selectionStart ?? text.length;
    const end = textarea.selectionEnd ?? start;
    const next = `${text.slice(0, start)}${insertion} ${text.slice(end)}`;
    setText(next);
    // Restore focus and place the caret after the inserted tag, async so the
    // controlled value lands first.
    requestAnimationFrame(() => {
      textarea.focus();
      const caret = start + insertion.length + 1;
      textarea.setSelectionRange(caret, caret);
    });
  };

  /**
   * Remove one tag occurrence by exact source offsets — chip click-to-delete.
   * Surgery on the plain string, never a parallel model: the textarea IS the
   * document. The trailing space inserted by insertTag goes with it when it
   * exists, so clicking the chip undoes the insertion exactly.
   */
  const removeTagAt = (start: number, end: number) => {
    let stop = end;
    if (text[stop] === ' ') stop += 1;
    const next = text.slice(0, start) + text.slice(stop);
    setText(next);
    requestAnimationFrame(() => {
      const textarea = textareaRef.current;
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(start, start);
    });
  };

  const billable = billableLength(text);
  const spoken = spokenLength(text, tags);

  return (
    <div data-slot='emotion-tag-editor' className={cn('space-y-2', className)} {...props}>
      <div className='flex flex-wrap items-center gap-1.5'>
        <span className='text-muted-foreground me-1 text-xs font-medium'>
          {labels?.insertTag ?? 'Insert emotion'}
        </span>
        {tags.map((tag) => (
          <button
            key={tag.tag}
            type='button'
            data-slot='emotion-tag-editor-insert'
            title={tag.hint}
            onClick={() => insertTag(tag)}
            className='border-border hover:bg-accent focus-visible:ring-ring/50 inline-flex h-6 items-center rounded-full border px-1.5 text-[11px] font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none'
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
        dir='auto'
        aria-label={labels?.editor ?? 'Script editor'}
        placeholder={placeholder ?? 'Write your script… [whisper] tags switch the delivery'}
        className={cn(
          'w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 font-mono text-sm leading-6 transition-colors',
          'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none'
        )}
      />

      {text.trim() && (
        <div
          data-slot='emotion-tag-editor-preview'
          dir='auto'
          aria-label={labels?.preview ?? 'Script preview'}
          className='border-border bg-muted/40 rounded-lg border px-3 py-2 text-sm leading-7'
        >
          {segments.map((segment) =>
            segment.kind === 'tag' ? (
              <button
                key={segment.index}
                type='button'
                data-slot='emotion-tag-editor-tag'
                data-tag={segment.tag?.tag}
                data-unknown={segment.unknown || undefined}
                onClick={() => removeTagAt(segment.start, segment.end)}
                title={
                  segment.unknown
                    ? `Unknown tag ${segment.raw} — providers reject or speak it literally. Click to remove.`
                    : `Remove [${segment.tag?.tag}]`
                }
                className={cn(
                  'mx-0.5 inline-flex h-5 cursor-pointer items-center rounded-full px-1.5 align-middle text-[11px] font-semibold transition-colors',
                  'focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none',
                  segment.unknown
                    ? 'bg-[var(--emotion-unknown-bg,var(--destructive-tint))] text-[var(--emotion-unknown-fg,var(--destructive))] line-through decoration-dotted'
                    : 'bg-[var(--emotion-tag-bg,var(--accent))] text-[var(--emotion-tag-fg,var(--accent-foreground))] hover:bg-[var(--emotion-tag-bg-hover,var(--accent))] hover:opacity-75'
                )}
              >
                {segment.tag?.label ?? segment.raw}
              </button>
            ) : (
              <span key={segment.index} className='whitespace-pre-wrap [unicode-bidi:isolate]'>
                {segment.raw}
              </span>
            )
          )}
        </div>
      )}

      {showCounts && (
        <div className='text-muted-foreground flex items-center gap-3 text-xs'>
          <span dir='ltr' className='tabular-nums'>
            {billable.toLocaleString('en-US')} {labels?.characters ?? 'characters billed'}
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
