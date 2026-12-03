'use client';

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react';
import { createPortal } from 'react-dom';
import { Menu } from '@base-ui/react/menu';
import { ChevronDown, Plus } from 'lucide-react';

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
 * - Insertion has two voices, one mechanism. The MENU is the discoverable
 *   instrument: a hanging popover with the full vocabulary, filterable,
 *   every row carrying its hint and the exact syntax it inserts. The
 *   TYPEAHEAD is the fluent path: typing "[" mid-script opens the same
 *   vocabulary anchored at the caret, and completion replaces the partial
 *   bracket — the way a slash menu works, because an inline markup
 *   instrument should be writable without leaving the keyboard. Both land
 *   in the textarea's native undo stack.
 * - Tags are inserted AROUND the selection, never over it: inserting with
 *   text selected must not destroy user input. The insertion carries
 *   exactly one trailing space, and chip removal eats exactly that space —
 *   inserting then clicking the chip is a perfect undo.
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

/* ------------------------------------------------------------------------ */
/* Arrival choreography                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Three small motions, each carrying one fact, each silenced under reduced
 * motion (where the facts arrive as facts, instantly):
 *
 * - the freshly-inserted chip BLOOMS once (data-fresh): tool-assisted
 *   insertion needs somewhere for the eye to land as the menu closes, and
 *   the chip answering in place is that continuity. 180ms, canonical ease,
 *   one-shot — typed tags never bloom (only instrument insertions set the
 *   attribute), and editing anywhere clears it.
 * - menu rows compose on open (fade + 3px lift, staggered by --row-index,
 *   capped) — the popup is small, so its interior composing reads as one
 *   gesture rather than material teleporting. The stagger is gated on the
 *   UNFILTERED list: rows remount when filtering hides them, and a cascade
 *   replaying per keystroke is noise — filtered lists snap.
 * - the typeahead answers keystrokes, so its own entrance is the fastest
 *   disclosure in the component (130ms, no stagger): it exists to be
 *   invisible-fast, not to arrive.
 */
const EMOTION_TAG_EDITOR_CSS = `
@keyframes tapra-emotion-chip-bloom {
  from {
    opacity: 0;
    scale: 0.82;
  }
}
@keyframes tapra-emotion-row-in {
  from {
    opacity: 0;
    translate: 0 3px;
  }
}
[data-slot='emotion-tag-editor-tag'][data-fresh] {
  animation: tapra-emotion-chip-bloom 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
[data-slot='emotion-tag-editor-menu-list']:not([data-filtered]) [data-slot='emotion-tag-editor-menu-item'] {
  animation: tapra-emotion-row-in 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(min(var(--row-index, 0), 8) * 22ms);
}
[data-slot='emotion-tag-editor-menu-empty'],
[data-slot='emotion-tag-editor-typeahead'] {
  animation: tapra-emotion-row-in 130ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  /* The menu-list selector must match the authoring rule's specificity
     exactly (attribute + :not + attribute) or the animated declaration
     wins the cascade and reduced-motion rows keep cascading — invisible
     breakage, because the gate STILL strips them mid-filter but never at
     rest. */
  [data-slot='emotion-tag-editor-tag'][data-fresh],
  [data-slot='emotion-tag-editor-menu-list']:not([data-filtered]) [data-slot='emotion-tag-editor-menu-item'],
  [data-slot='emotion-tag-editor-menu-empty'],
  [data-slot='emotion-tag-editor-typeahead'] {
    animation: none;
  }
}
`;

/* ------------------------------------------------------------------------ */
/* Trigger detection — the typeahead's ears                                  */
/* ------------------------------------------------------------------------ */

/**
 * Detect an open completion trigger before the caret: "[" followed only by
 * tag-name characters, on the same line, nothing closing it. Returns the
 * bracket start, the query so far and the caret end — completion surgery
 * replaces exactly [bracketStart, caretEnd).
 *
 * Deliberate refusals, because a typeahead that interjects is worse than
 * one that misses:
 * - whitespace or a newline inside the run closes it: the user moved on to
 *   prose and the bracket was literal text, not a trigger. Notion does the
 *   same with its slash menu.
 * - a "]" inside the scan means the bracket already closed — the caret is
 *   inside finished markup being edited, and completing there would fight
 *   the user's own typing.
 * - other "[" characters pass through the scan unharmed ("[[hap" still
 *   triggers on the LAST bracket, because indexOf scanning takes the last
 *   plausible one first — exactly what retreat-and-retype produces).
 */
export function detectCompletionTrigger(
  text: string,
  caretEnd: number
): { bracketStart: number; query: string } | null {
  const scan = text.slice(0, caretEnd);
  for (let bracket = scan.lastIndexOf('['); bracket !== -1; bracket = scan.lastIndexOf('[', bracket - 1)) {
    const between = scan.slice(bracket + 1);
    if (/[\s\]]/.test(between)) return null;
    if (between.length > 24) return null;
    if (!/^[a-zA-Z0-9_-]*$/.test(between)) return null;
    return { bracketStart: bracket, query: between };
  }
  return null;
}

/** Match one tag against a typeahead query: prefix beats substring, tag
 *  text beats label beats hint. Returns a rank (lower is better) or -1. */
function matchEmotion(tag: EmotionTag, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 10;
  const name = tag.tag.toLowerCase();
  const label = (tag.label ?? tag.tag).toLowerCase();
  const hint = (tag.hint ?? '').toLowerCase();
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (label.startsWith(q)) return 2;
  if (name.includes(q)) return 3;
  if (label.includes(q)) return 4;
  if (hint.includes(q)) return 5;
  return -1;
}

export function filterEmotionTags(tags: EmotionTag[], query: string): EmotionTag[] {
  if (!query.trim()) return tags;
  return tags
    .map((tag, order) => ({ tag, order, rank: matchEmotion(tag, query) }))
    .filter((entry) => entry.rank >= 0)
    .toSorted((a, b) => a.rank - b.rank || a.order - b.order)
    .map((entry) => entry.tag);
}

/* ------------------------------------------------------------------------ */
/* Caret measurement — the typeahead's anchor                                */
/* ------------------------------------------------------------------------ */

/**
 * Measure the caret's viewport rect inside a textarea with the mirror-div
 * technique: an offscreen clone carrying the textarea's exact box metrics
 * and typography, the text up to the caret flowed into it, a marker span at
 * the end. The marker's position inside the clone is the caret's position
 * inside the textarea — because the clone lays out with identical wrapping
 * — offset by the textarea's own rect minus its scroll.
 *
 * The properties copied are the ones that change wrapping or the box:
 * typography, padding, border widths, white-space/word-break (a textarea
 * wraps pre-wrap style), box-sizing, direction. The clone's width is the
 * textarea's CONTENT-box width: copying computed width/height is the
 * classic bug, because textarea width includes padding under border-box
 * sizing while the mirror's own padding then double-counts.
 *
 * Bidi correctness falls out for free: the clone is real DOM, so the same
 * Unicode bidi algorithm resolves mixed Arabic/Latin runs identically —
 * there is no caret math to mirror by hand. The marker is positioned
 * logically: in an RTL line the caret sits where the RTL text flow puts it,
 * and the measurement IS the truth.
 */
function caretViewportRect(
  textarea: HTMLTextAreaElement,
  caretIndex: number
): { x: number; y: number; height: number } | null {
  const doc = textarea.ownerDocument;
  const win = doc.defaultView;
  if (!win) return null;
  const computed = win.getComputedStyle(textarea);
  const mirror = doc.createElement('div');
  const copyProps = [
    'boxSizing',
    'fontFamily',
    'fontSize',
    'fontWeight',
    'fontStyle',
    'fontVariant',
    'fontStretch',
    'letterSpacing',
    'textTransform',
    'textIndent',
    'lineHeight',
    'direction',
    'unicodeBidi',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderStyle',
    'whiteSpace',
    'overflowWrap',
    'wordBreak',
    'tabSize'
  ] as const;
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.top = '0';
  mirror.style.left = '0';
  for (const prop of copyProps) {
    mirror.style[prop] = computed[prop];
  }
  // The mirror's width is the textarea's CONTENT width exactly: clientWidth
  // (the inner width, padding included, scrollbars excluded) minus the
  // padding the mirror carries on its own. Whether the textarea is
  // border-box or content-box sized, its content-box width is this number —
  // copying any width out of computed style double-counts padding instead.
  mirror.style.width = `${textarea.clientWidth - parseFloat(computed.paddingLeft) - parseFloat(computed.paddingRight)}px`;
  mirror.style.height = 'auto';
  mirror.textContent = textarea.value.slice(0, caretIndex);
  const marker = doc.createElement('span');
  // A zero-width marker collapses whitespace semantics at line ends; the
  // zero-width-space body keeps it a real box without affecting measure.
  marker.textContent = '​';
  mirror.appendChild(marker);
  doc.body.appendChild(mirror);
  const textRect = textarea.getBoundingClientRect();
  const markerRect = marker.getBoundingClientRect();
  const mirrorRect = mirror.getBoundingClientRect();
  doc.body.removeChild(mirror);
  // Marker position relative to the mirror's border box maps onto the
  // textarea's border box directly (both boxes share metrics), minus the
  // textarea's internal scroll.
  const x = textRect.left + (markerRect.left - mirrorRect.left) - textarea.scrollLeft;
  const y = textRect.top + (markerRect.top - mirrorRect.top) - textarea.scrollTop;
  const lineHeight = parseFloat(computed.lineHeight) || markerRect.height || 20;
  return { x, y, height: lineHeight };
}

/* ------------------------------------------------------------------------ */
/* Emotion row — one composition for menu and typeahead                      */
/* ------------------------------------------------------------------------ */

/**
 * The row interior both pickers share: the human label as the reading
 * voice, the bracketed syntax at the end edge in mono microtype — menus
 * teach their own markup the way macOS menus teach shortcuts — and the
 * hint as a muted second line. The syntax chunk is dir='ltr' always: tag
 * names are machine ASCII, and punctuation-adjacent machine text must
 * never reorder against the row's direction.
 */
function EmotionRowBody({ tag }: { tag: EmotionTag }) {
  return (
    <span className='flex min-w-0 flex-1 flex-col gap-px'>
      <span className='flex items-baseline justify-between gap-3'>
        {/* dir='auto' on the label: a localized Arabic label inside an LTR
            popup must resolve its own direction for truncation and shaping,
            and an English one inside RTL likewise — the row chrome (the
            mono syntax at the end edge) stays logical regardless. */}
        <span dir='auto' className='truncate text-[13px] leading-5 font-medium'>
          {tag.label ?? tag.tag}
        </span>
        <span
          dir='ltr'
          className='text-muted-foreground/80 shrink-0 font-mono text-[10px] leading-4 tracking-[0.02em] select-none'
        >
          [{tag.tag}]
        </span>
      </span>
      {tag.hint && (
        <span dir='auto' className='text-muted-foreground truncate text-[11px] leading-4'>
          {tag.hint}
        </span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* Theme-scope inheritance for portaled overlays                             */
/* ------------------------------------------------------------------------ */

/**
 * Portaled overlays escape their DOM subtree — and with it every scoped
 * theme below the document root. shadcn theming is plain inheritance:
 * `.dark { --background: … }` on a scoped element reaches descendants and
 * nothing else, so a popup portaled to body renders in the ROOT theme
 * while its trigger sits in a dark scope (or vice versa). This reads the
 * inheritance-relevant carriers found BELOW the document element —
 * `.dark`/`.light` classes, `data-theme`, `data-radius` — so the overlay
 * can re-declare them on its own root and inherit exactly what its trigger
 * inherits. The document element itself needs no copying: a body-level
 * portal inherits it naturally.
 *
 * Nearest carrier wins, matching CSS inheritance: the first carrier walking
 * upward is the scope the component actually renders in. The read must
 * happen AT OPEN TIME, not at mount: a theme toggle flipped while every
 * overlay is closed is exactly the case a mount-time snapshot misses.
 */
function readOverlayThemeScope(root: HTMLElement | null): {
  className: string | undefined;
  attrs: Record<string, string>;
} {
  let mode: string | undefined;
  const attrs: Record<string, string> = {};
  if (!root || typeof document === 'undefined') return { className: mode, attrs };
  for (let node: HTMLElement | null = root; node && node !== document.documentElement; node = node.parentElement) {
    if (!mode) {
      if (node.classList.contains('dark')) mode = 'dark';
      else if (node.classList.contains('light')) mode = 'light';
    }
    if (!('data-theme' in attrs) && node.hasAttribute('data-theme')) {
      attrs['data-theme'] = node.getAttribute('data-theme') ?? '';
    }
    if (!('data-radius' in attrs) && node.hasAttribute('data-radius')) {
      attrs['data-radius'] = node.getAttribute('data-radius') ?? '';
    }
  }
  return { className: mode, attrs };
}

function useOverlayThemeScope(
  ref: { current: HTMLElement | null },
  refreshKey: boolean
): {
  className: string | undefined;
  attrs: Record<string, string>;
} {
  const [scope, setScope] = useState<{ className: string | undefined; attrs: Record<string, string> }>({
    className: undefined,
    attrs: {}
  });
  useEffect(() => {
    setScope(readOverlayThemeScope(ref.current));
  }, [ref, refreshKey]);
  return scope;
}

/* ------------------------------------------------------------------------ */
/* EmotionTagEditor                                                          */
/* ------------------------------------------------------------------------ */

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
  /** Enable the "[" completion typeahead inside the textarea. Default true. */
  completion?: boolean;
  labels?: {
    insertTag?: string;
    characters?: string;
    spoken?: string;
    preview?: string;
    /** Empty-state caption inside the preview panel. */
    emptyPreview?: string;
    /** aria-label of the script textarea. Default "Script editor". */
    editor?: string;
    /** aria-label and placeholder of the menu filter input. */
    filterTags?: string;
    /** Empty-filter message inside the insert menu. */
    noMatchingTags?: string;
    /** Trailing hint in the toolbar teaching the "[" shortcut. */
    typeaheadHint?: string;
    /** aria-label of the typeahead listbox. */
    completions?: string;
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
  completion = true,
  labels,
  className,
  ...props
}: EmotionTagEditorProps) {
  const [internal, setInternal] = useState(defaultValue ?? '');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  const text = value !== undefined ? value : internal;

  const setText = (next: string) => {
    if (value === undefined) setInternal(next);
    onValueChange?.(next);
  };

  const segments = useMemo(() => splitEmotionScript(text, tags), [text, tags]);

  /**
   * data-fresh tracking: the exact source range of the last instrument
   * insertion. The chip rendered from that range blooms once — continuity
   * for the eye as the menu closes — and the bloom retires on a short
   * timeout or when the inserted characters stop being what was inserted
   * (an edit right on top of them). Manual typing never sets the range, so
   * the only chips that bloom are the ones the instrument placed.
   */
  const [freshRange, setFreshRange] = useState<{ start: number; end: number; raw: string } | null>(
    null
  );
  useEffect(() => {
    if (!freshRange) return;
    if (text.slice(freshRange.start, freshRange.end) !== freshRange.raw) {
      setFreshRange(null);
      return;
    }
    const timeout = window.setTimeout(() => setFreshRange(null), 500);
    return () => window.clearTimeout(timeout);
  }, [freshRange, text]);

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
      setFreshRange({ start: text.length, end: text.length + insertion.length, raw: insertion });
      return;
    }
    // A never-focused textarea reports selectionStart 0 — but the user's
    // mental caret is not "before the first character", it is nowhere; the
    // least hostile reading is the END of the script, where writing
    // continues. Once the textarea has been focused even once, the
    // persisted selection is the truth and insertion honors it exactly.
    const start = focusedOnceRef.current ? (textarea.selectionStart ?? text.length) : text.length;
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
    setFreshRange({ start, end: start + insertion.length, raw: insertion });
  };

  /**
   * Completion surgery: replace the trigger range — "[whi" — with the full
   * tag and its trailing space. Same native-undo path as insertion; the
   * caret lands after the space, exactly where the script continues.
   */
  const completeTag = (tag: EmotionTag, bracketStart: number, caretEnd: number) => {
    const textarea = textareaRef.current;
    const insertion = `[${tag.tag}]`;
    if (!textarea) {
      const next = `${text.slice(0, bracketStart)}${insertion} ${text.slice(caretEnd)}`;
      setText(next);
      setFreshRange({ start: bracketStart, end: bracketStart + insertion.length, raw: insertion });
      return;
    }
    const needsSpace = text[caretEnd] !== ' ' && text[caretEnd] !== '\n';
    const finalInsertion = insertion + (needsSpace ? ' ' : '');
    textarea.focus();
    textarea.setSelectionRange(bracketStart, caretEnd);
    const inserted = document.execCommand('insertText', false, finalInsertion);
    if (!inserted) {
      const next = `${text.slice(0, bracketStart)}${finalInsertion}${text.slice(caretEnd)}`;
      textarea.value = next;
      const caret = bracketStart + finalInsertion.length;
      textarea.setSelectionRange(caret, caret);
      setText(next);
    }
    setFreshRange({ start: bracketStart, end: bracketStart + insertion.length, raw: insertion });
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

  /* ------------------------------------------------------------------ */
  /* Typeahead state                                                      */
  /* ------------------------------------------------------------------ */

  /**
   * Trigger state lives in React state, re-evaluated on the discrete events
   * of editing — typing (through the controlled onChange), caret moves,
   * clicks, keys — never per frame and never off a memo reading the DOM.
   * The equality skip inside `recompute` makes a re-evaluated-but-identical
   * trigger a zero-render event; only transitions (open/close, query growth,
   * caret drift across the trigger boundary) cost a render, which is the
   * honest minimum — the popup's CONTENT changed exactly then.
   */
  const [triggerState, setTriggerState] = useState<{
    bracketStart: number;
    caretEnd: number;
    query: string;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // Escape suppresses one bracket: the exact trigger position it dismissed.
  // Continued typing inside the same bracket does not resurrect the popup
  // (the dismissal was about THIS completion), but the suppression dies the
  // moment detection stops seeing that bracket — deleting back past it,
  // moving the caret away, finishing the tag — so the next "[" behaves
  // normally. This is the quietest honest reading of "Escape means not now".
  const suppressedBracketRef = useRef<number | null>(null);
  const typeaheadRef = useRef<HTMLDivElement | null>(null);
  const positionFrameRef = useRef(0);
  // Tracks whether the textarea has EVER taken focus: before that moment
  // selectionStart reads 0 but means "nowhere", and insertion must append
  // at the end of the script rather than prepend at the start.
  const focusedOnceRef = useRef(false);
  // useId, never Math.random: the id must be identical across SSR and
  // hydration or the aria wiring mismatches.
  const instanceId = useId();

  const recomputeTrigger = () => {
    if (!completion) return;
    const textarea = textareaRef.current;
    let next: { bracketStart: number; caretEnd: number; query: string } | null = null;
    const focused =
      textarea != null &&
      document.activeElement === textarea &&
      (textarea.selectionStart ?? 0) === (textarea.selectionEnd ?? 0);
    const caretEnd = textarea?.selectionEnd ?? 0;
    const found = focused && textarea ? detectCompletionTrigger(textarea.value, caretEnd) : null;
    if (found) {
      if (found.bracketStart === suppressedBracketRef.current) {
        // The dismissal is about THIS completion context: growing the query
        // inside the same bracket never resurrects the popup.
        next = null;
      } else {
        suppressedBracketRef.current = null;
        next = { ...found, caretEnd };
      }
    } else {
      // No live trigger at the caret — any suppression is dead: the bracket
      // it dismissed no longer forms a completion context (deleted back
      // past, caret moved away, markup closed, focus lost), so the next
      // "[" behaves normally.
      suppressedBracketRef.current = null;
    }
    setTriggerState((previous) => {
      if (
        previous &&
        next &&
        previous.bracketStart === next.bracketStart &&
        previous.caretEnd === next.caretEnd &&
        previous.query === next.query
      ) {
        return previous;
      }
      if (!previous && !next) return previous;
      return next;
    });
  };

  // Controlled-value edits that bypass textarea events (a parent rewriting
  // the script) still re-evaluate — post-commit, against the live DOM. A
  // completion flip-off parks any open popup immediately rather than
  // stranding it: the popup's reason to exist is gone.
  useEffect(() => {
    if (!completion) {
      setTriggerState(null);
      return;
    }
    recomputeTrigger();
    // oxlint-disable-next-line react/exhaustive-deps
  }, [text, completion]);

  const trigger = triggerState;
  // No artificial row cap: filtering IS the narrowing mechanism, and a cap
  // hides valid matches silently — the popup height constrains the window
  // visually with honest scrolling, the way every completion menu works.
  const matches = useMemo(
    () => (trigger ? filterEmotionTags(tags, trigger.query) : []),
    [trigger, tags]
  );
  const completionOpen = trigger != null && matches.length > 0;
  // Portaled overlays re-declare the theme scope their trigger inherits —
  // re-read at open time (not mount): a theme flip with every overlay
  // closed is exactly the case a mount snapshot misses. See
  // useOverlayThemeScope for what carries and why.
  const overlayScope = useOverlayThemeScope(rootRef, menuOpen || completionOpen);
  const activeItem = matches[Math.min(activeIndex, matches.length - 1)];

  // Keyboard navigation beyond the visible window scrolls the row into
  // view imperatively — the popup can outgrow its own cap when callers pass
  // a tall custom row vocabulary, and a highlight that leaves the window is
  // a highlight that lies. DOM scroll, zero renders.
  const scrollActiveIntoView = (tag: EmotionTag | undefined) => {
    if (!tag) return;
    requestAnimationFrame(() => {
      document
        .getElementById(`${instanceId}-completion-${tag.tag}`)
        ?.scrollIntoView({ block: 'nearest' });
    });
  };

  // Reset the active row when the match list identity shifts — filtered
  // refinement always re-parks the highlight on the best (first) match,
  // which is the row Enter will take. React's own Object.is bailout makes
  // the common already-at-zero case a zero-render event.
  const matchKey = matches.map((tag) => tag.tag).join(' ');
  useEffect(() => setActiveIndex(0), [matchKey]);

  // Positioning is imperative by contract: the caret moves on keystrokes
  // and scrolls, and none of that may cost a React render. The popup is
  // position:fixed against viewport coordinates; collision is one honest
  // decision — below the caret while there is room, above it when there is
  // not, horizontally clamped into the viewport.
  const updateTypeaheadPosition = () => {
    const popup = typeaheadRef.current;
    const textarea = textareaRef.current;
    if (!popup || !textarea || !trigger) return;
    const rect = caretViewportRect(textarea, trigger.caretEnd);
    if (!rect) return;
    const popupHeight = popup.offsetHeight || 180;
    const popupWidth = popup.offsetWidth || 260;
    const gap = 4;
    const viewportHeight = window.innerHeight;
    const belowY = rect.y + rect.height + gap;
    const aboveY = rect.y - popupHeight - gap;
    const fitsBelow = belowY + popupHeight <= viewportHeight - 8;
    const fitsAbove = aboveY >= 8;
    const top = fitsBelow || !fitsAbove ? belowY : Math.max(8, aboveY);
    // Horizontal intent is directional: in LTR the popup's START edge hangs
    // at the caret so it reads as continuing the typed text; in RTL the
    // caret is the end of the visual run, so the popup's END edge aligns
    // there instead — the same anchored reading, mirrored. Pure edge
    // clamping keeps either out of the viewport.
    const rtl = window.getComputedStyle(textarea).direction === 'rtl';
    const anchoredLeft = rtl ? rect.x - popupWidth : rect.x;
    const left = Math.max(8, Math.min(anchoredLeft, window.innerWidth - popupWidth - 8));
    popup.style.top = `${Math.round(top)}px`;
    popup.style.left = `${Math.round(left)}px`;
  };

  const schedulePositionUpdate = () => {
    cancelAnimationFrame(positionFrameRef.current);
    positionFrameRef.current = requestAnimationFrame(updateTypeaheadPosition);
  };

  useEffect(() => {
    if (!completionOpen) return;
    schedulePositionUpdate();
    const onScrollOrResize = () => schedulePositionUpdate();
    // Capture-phase scroll hears the textarea's own scroll events too —
    // they never bubble, but capture sees everything below the listener.
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      cancelAnimationFrame(positionFrameRef.current);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
    // The trigger position moves with text/caret — every render while open
    // repositions imperatively.
    // oxlint-disable-next-line react/exhaustive-deps
  });

  const bumpSelection = () => {
    if (!completion) return;
    recomputeTrigger();
  };

  const onTextareaKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!completionOpen || !trigger) {
      // A bare keypress while the popup is closed is not ours to interpret.
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => {
        const next = (index + 1) % matches.length;
        scrollActiveIntoView(matches[next]);
        return next;
      });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => {
        const next = (index - 1 + matches.length) % matches.length;
        scrollActiveIntoView(matches[next]);
        return next;
      });
      return;
    }
    if (event.key === 'Tab' && activeItem) {
      // Tab completes unconditionally — it never means "indent" in a script.
      event.preventDefault();
      completeTag(activeItem, trigger.bracketStart, trigger.caretEnd);
      return;
    }
    if (event.key === 'Enter') {
      if (!activeItem) return;
      // Enter completes only once the query narrows the list — with the
      // FULL vocabulary open (bare "["), Enter must stay a newline or
      // writing becomes impossible. Tab/click always complete.
      if (trigger.query.length === 0) return;
      event.preventDefault();
      completeTag(activeItem, trigger.bracketStart, trigger.caretEnd);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      suppressedBracketRef.current = trigger.bracketStart;
      recomputeTrigger();
    }
  };

  const insertLabel = labels?.insertTag ?? 'Insert emotion';
  const previewLabel = labels?.preview ?? 'Script preview';

  return (
    <div
      data-slot='emotion-tag-editor'
      ref={rootRef}
      className={cn('space-y-2', className)}
      {...props}
    >
      <style href='tapra-emotion-tag-editor' precedence='tapra-registry'>
        {EMOTION_TAG_EDITOR_CSS}
      </style>

      {/* The toolbar is one quiet instrument strip: the disclosure trigger
          at the start edge, the fluent-path hint at the end edge — mono
          microtype, the register the rest of the registry's instruments
          use for their legends. The hint is documentation, not chrome:
          it teaches the "[" shortcut once, in the place a scanning eye
          finds it. It is container-aware rather than viewport-aware: a
          narrow composer column (a sidebar at 320 on a desktop viewport
          passes the sm media query while having no room for the strip)
          drops the hint instead of wrapping it into a ragged second line. */}
      <div className='@container flex flex-wrap items-center gap-x-3 gap-y-1.5'>
        {/* The keyboard contract needs 'always', not the default: with the
            default, backing the filter OUT to empty drops the highlight
            entirely and Enter does nothing — a user who over-typed and
            corrected is stranded one keystroke from insertion. 'always'
            keeps the first row armed whenever the menu is open, which is
            also what arrow-first keyboard users expect. */}
        <Menu.FilterProvider autoHighlight='always'>
          <Menu.Root modal={false} open={menuOpen} onOpenChange={(next) => setMenuOpen(next)}>
            <Menu.Trigger
              data-slot='emotion-tag-editor-insert-trigger'
              className={cn(
                'group border-border hover:bg-accent/70 focus-visible:ring-ring/50 inline-flex h-7 touch-manipulation items-center gap-1.5 rounded-full border bg-transparent ps-2.5 pe-2 text-xs font-medium',
                // The triad as one sentence: hover tint arrives fast (100ms),
                // the press commits at 110ms on the canonical scale, and
                // everything settles back on the micro duration. The chevron
                // rotates with the popup's own open duration — trigger and
                // disclosure move as one mechanism.
                'transition-[color,background-color,border-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.97] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-9 pointer-coarse:text-sm'
              )}
            >
              <Plus aria-hidden='true' className='text-muted-foreground size-3.5' />
              {insertLabel}
              <ChevronDown
                aria-hidden='true'
                className='text-muted-foreground size-3.5 transition-[rotate] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] group-data-[popup-open]:rotate-180 motion-reduce:transition-none'
              />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Positioner
                // The positioner is the floating element Floating UI reads
                // direction from — the portaled popup escapes the subtree,
                // so the computed script direction travels explicitly or
                // logical alignments compute backwards in RTL. The theme
                // scope carriers travel with it for the same reason: a popup
                // portaled out of a dark-scoped subtree must inherit the
                // dark tokens, not the root theme's.
                dir={direction}
                side='bottom'
                align='start'
                sideOffset={6}
                collisionPadding={8}
                className={cn('z-50 outline-none', overlayScope.className)}
                {...overlayScope.attrs}
              >
                <Menu.Popup
                  data-slot='emotion-tag-editor-menu'
                  // Focus truth: choosing a tag must land the hand back in
                  // the script — insertTag focuses the textarea synchronously
                  // during the item's click, and finalFocus returning false
                  // keeps it there instead of bouncing back to the trigger.
                  // A dismissal (Escape, outside press) never stole focus in
                  // the first place, so the default return is correct.
                  finalFocus={() => {
                    const textarea = textareaRef.current;
                    if (textarea && document.activeElement === textarea) return false;
                    return true;
                  }}
                  className={cn(
                    'border-border bg-popover text-popover-foreground max-h-72 w-64 overflow-y-auto rounded-xl border p-1 shadow-lg',
                    // The disclosure sentence, canonical: open 200ms, close
                    // 120ms, one cubic-bezier voice, scale radiating from
                    // the positioner-computed origin — correct under
                    // collision flips and RTL with zero selector gymnastics.
                    'origin-(--transform-origin) transition-[scale,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:duration-120 data-starting-style:scale-[0.97] data-starting-style:opacity-0 data-ending-style:scale-[0.97] data-ending-style:opacity-0 motion-reduce:transition-none motion-reduce:duration-0'
                  )}
                >
                  <div className='border-border mb-1 border-b px-1 pb-1'>
                    <Menu.Input
                      ref={filterInputRef}
                      data-slot='emotion-tag-editor-menu-input'
                      // dir='auto' is load-bearing for an input whose value
                      // is empty: the directionality then resolves from the
                      // PLACEHOLDER, so an English placeholder keeps its
                      // trailing ellipsis at the trailing edge inside an RTL
                      // script context, and a localized Arabic placeholder
                      // resolves RTL. Without it the popup's inherited
                      // direction misplaces punctuation either way.
                      dir='auto'
                      placeholder={labels?.filterTags ?? 'Filter emotions…'}
                      aria-label={labels?.filterTags ?? 'Filter emotions'}
                      onInput={(event) => {
                        // The stagger gate: rows animate only in the
                        // unfiltered composition. Filtering REMOUNTS rows,
                        // and a cascade replaying per keystroke is noise —
                        // so the first filter keystroke stamps the list and
                        // the animation rule disengages for the rest of this
                        // open. Imperative, idempotent, zero renders.
                        const list = event.currentTarget
                          .closest('[data-slot="emotion-tag-editor-menu"]')
                          ?.querySelector('[data-slot="emotion-tag-editor-menu-list"]');
                        if (list instanceof HTMLElement) list.dataset.filtered = 'true';
                      }}
                      className='placeholder:text-muted-foreground/70 h-8 w-full rounded-md bg-transparent px-2 text-[13px] outline-none'
                    />
                  </div>
                  <Menu.List data-slot='emotion-tag-editor-menu-list' className='outline-none'>
                    {tags.map((tag, index) => (
                      <Menu.Item
                        key={tag.tag}
                        data-slot='emotion-tag-editor-menu-item'
                        label={`${tag.label ?? tag.tag} ${tag.tag} ${tag.hint ?? ''}`}
                        style={{ '--row-index': index } as CSSProperties}
                        onClick={() => insertTag(tag)}
                        // Highlight arrives fast and leaves slower — the
                        // asymmetric inverse pair encoded as state-chronology
                        // durations. Padding is logical; the row breathes as
                        // one surface in both directions.
                        className='flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors duration-[120ms] outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:duration-[70ms] motion-reduce:transition-none'
                      >
                        <EmotionRowBody tag={tag} />
                      </Menu.Item>
                    ))}
                  </Menu.List>
                  <Menu.Empty
                    data-slot='emotion-tag-editor-menu-empty'
                    className='text-muted-foreground px-2.5 py-3 text-center text-xs'
                  >
                    {labels?.noMatchingTags ?? 'No matching emotion'}
                  </Menu.Empty>
                </Menu.Popup>
              </Menu.Positioner>
            </Menu.Portal>
          </Menu.Root>
        </Menu.FilterProvider>
        {completion && (
          <span
            dir='auto'
            className='text-muted-foreground/80 ms-auto hidden font-mono text-[10px] font-medium tracking-[0.08em] select-none @min-[420px]:block'
          >
            {labels?.typeaheadHint ?? 'or type [ in the script'}
          </span>
        )}
      </div>

      <textarea
        ref={textareaRef}
        data-slot='emotion-tag-editor-input'
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          recomputeTrigger();
        }}
        onSelect={bumpSelection}
        onClick={bumpSelection}
        onKeyUp={bumpSelection}
        onKeyDown={onTextareaKeyDown}
        onBlur={() => {
          // Focus loss closes the popup at the next tick — click-completion
          // uses pointerdown precisely so focus never leaves mid-gesture,
          // but tabbing away or a menu open must park the typeahead.
          recomputeTrigger();
        }}
        onFocus={() => {
          focusedOnceRef.current = true;
          bumpSelection();
        }}
        rows={rows}
        dir={direction}
        aria-label={labels?.editor ?? 'Script editor'}
        // The textarea IS a multiline combobox (ARIA 1.2): completion is
        // part of the instrument, so the pattern is permanent rather than
        // appearing only while the popup is open. aria-multiline is the
        // attribute that keeps screen readers in multiline-editing mode
        // inside a combobox role — the exact pairing the pattern specifies.
        role={completion ? 'combobox' : undefined}
        aria-multiline={completion ? 'true' : undefined}
        aria-autocomplete={completion ? 'list' : undefined}
        aria-expanded={completion ? completionOpen : undefined}
        aria-controls={completionOpen ? `${instanceId}-typeahead` : undefined}
        aria-activedescendant={
          completionOpen && activeItem ? `${instanceId}-completion-${activeItem.tag}` : undefined
        }
        placeholder={placeholder ?? 'Write your script… [whisper] tags switch the delivery'}
        className={cn(
          'w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 font-mono text-base leading-7 transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] md:text-sm',
          'placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:outline-none motion-reduce:transition-none'
        )}
      />

      {completionOpen &&
        trigger &&
        createPortal(
          <div
            ref={typeaheadRef}
            id={`${instanceId}-typeahead`}
            data-slot='emotion-tag-editor-typeahead'
            role='listbox'
            dir={direction}
            aria-label={labels?.completions ?? 'Emotion completions'}
            className={cn(
              'border-border bg-popover text-popover-foreground fixed z-50 max-h-64 w-64 overflow-y-auto rounded-xl border p-1 shadow-lg',
              overlayScope.className
            )}
            {...overlayScope.attrs}
            style={{ top: -1000, left: -1000 }}
          >
            {matches.map((tag, index) => (
              <div
                key={tag.tag}
                id={`${instanceId}-completion-${tag.tag}`}
                data-slot='emotion-tag-editor-completion'
                role='option'
                aria-selected={index === Math.min(activeIndex, matches.length - 1)}
                data-highlighted={index === Math.min(activeIndex, matches.length - 1) || undefined}
                onPointerDown={(event) => {
                  // pointerdown, never click: the textarea must not lose
                  // focus mid-gesture — preventDefault kills the blur before
                  // it exists, and completion surgery runs against a caret
                  // that never moved.
                  event.preventDefault();
                  if (!trigger) return;
                  completeTag(tag, trigger.bracketStart, trigger.caretEnd);
                }}
                onPointerEnter={() => setActiveIndex(index)}
                className='flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 transition-colors duration-[120ms] select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground data-highlighted:duration-[70ms] motion-reduce:transition-none'
              >
                <EmotionRowBody tag={tag} />
              </div>
            ))}
          </div>,
          document.body
        )}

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
                data-fresh={
                  freshRange &&
                  segment.start === freshRange.start &&
                  segment.end === freshRange.end
                    ? ''
                    : undefined
                }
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
                  // Inline rhythm is the contract: the chip is 22px inside
                  // a 28px line — present as an instrument, never so tall
                  // that tagged lines push their neighbors apart. Text
                  // order is label-then-×: flex direction resolves logical
                  // order, so the dismiss affordance TRAILS the label in
                  // both writing directions the way a close control should.
                  'group mx-0.5 inline-flex h-[22px] cursor-pointer touch-manipulation items-center gap-1 rounded-full px-2 align-middle text-[11px] font-medium',
                  'transition-[color,background-color,border-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:outline-none',
                  'active:scale-[0.95] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-7',
                  segment.unknown
                    ? // Broken markup already lives in a destructive wash —
                      // hover deepens the same voice, it never borrows another.
                      'bg-[var(--emotion-unknown-bg,color-mix(in_oklab,var(--destructive)_12%,transparent))] text-[var(--emotion-unknown-fg,var(--destructive))] line-through decoration-dotted hover:bg-[var(--emotion-unknown-bg-hover,color-mix(in_oklab,var(--destructive)_20%,transparent))]'
                    : // The hover intent is destructive because the click IS:
                      // the wash warms toward destructive and the × answers
                      // full-strength — the affordance tells the truth about
                      // what pressing here does. A click is also a perfect
                      // undo of the insertion path, so the warmth is honest
                      // confidence, not alarm.
                      'bg-[var(--emotion-tag-bg,var(--accent))] text-[var(--emotion-tag-fg,var(--accent-foreground))] hover:bg-[var(--emotion-tag-bg-hover,color-mix(in_oklab,var(--destructive)_10%,transparent))] hover:text-[var(--emotion-tag-fg-hover,var(--destructive))]'
                )}
              >
                <bdi dir={segment.unknown ? 'ltr' : undefined}>
                  {segment.tag?.label ?? segment.raw}
                </bdi>
                <span
                  aria-hidden='true'
                  className='-me-0.5 text-[12px] leading-none opacity-45 transition-opacity duration-150 group-hover:opacity-100 motion-reduce:transition-none'
                >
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
        <div
          data-slot='emotion-tag-editor-counts'
          className='text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-0.5'
        >
          {/* The accounting footer speaks instrument microtype: the numbers
              tabular and full-contrast-ish, the unit labels mono uppercase
              tracked — the register measuring equipment uses, honest about
              what the provider bills. */}
          <span dir='ltr' className='flex items-baseline gap-1 tabular-nums'>
            <span className='text-foreground/80 text-[11px] font-medium'>
              {billable.toLocaleString('en-US')}
            </span>
            <span className='font-mono text-[9px] font-medium tracking-[0.1em] uppercase'>
              {labels?.characters ?? (billable === 1 ? 'char billed' : 'chars billed')}
            </span>
          </span>
          {spoken !== billable && (
            <>
              <span aria-hidden='true' className='text-muted-foreground/50 select-none'>
                ·
              </span>
              <span dir='ltr' className='flex items-baseline gap-1 tabular-nums'>
                <span className='text-foreground/80 text-[11px] font-medium'>
                  {spoken.toLocaleString('en-US')}
                </span>
                <span className='font-mono text-[9px] font-medium tracking-[0.1em] uppercase'>
                  {labels?.spoken ?? 'spoken'}
                </span>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}
