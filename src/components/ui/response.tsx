'use client';

import { createElement, memo, useMemo, type ElementType, type ReactNode } from 'react';
import {
  Streamdown,
  defaultComponents,
  type Components,
  type ExtraProps,
  type StreamdownProps
} from 'streamdown';

import { cn } from '@/lib/utils';

/**
 * Streaming markdown surface for agent answers, built on Streamdown.
 *
 * Two things this wrapper adds, and why:
 *
 * - Bidi correctness. Voice agents answer in whatever language the caller
 *   used — Derja, French, English, often mixed inside one response. Every
 *   block-level element (p, li, headings, blockquote, table cells) renders
 *   with dir='auto' so each paragraph resolves its own base direction and
 *   trailing punctuation never teleports to the wrong edge. The overrides
 *   WRAP Streamdown's own default components — never replace them with bare
 *   tags — because a user `components` entry substitutes the default
 *   wholesale, and swapping styled blocks for unstyled ones would strip
 *   every margin, list marker and heading size out of the answer. Streamdown
 *   2.x also resolves direction natively when passed dir='auto' (and pins
 *   code blocks to ltr, which prose overrides must never do); our overrides
 *   stay correct even when that detection is absent or replaced, and cost
 *   nothing when redundant. User-supplied components always win: theirs
 *   replace the defaults entirely, never wrapped against their will.
 * - Honest memoization. The memo comparator shallow-compares ALL props —
 *   children, className, components and every rest prop. ElevenLabs' response
 *   primitive memoized on children alone, so a changed className or callback
 *   silently rendered stale; that is a documented bug, not a pattern.
 *
 * Server-safety note: Streamdown itself is a client component library, so
 * this file ships 'use client' — the markdown render belongs to the browser.
 */

export type ResponseProps = StreamdownProps;

/** Block-level tags whose content is prose and needs per-block direction. */
const BIDI_BLOCK_TAGS = [
  'p',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'td',
  'th'
] as const;

type AnyComponentProps = Record<string, unknown> & ExtraProps;

function withDirAuto(tag: string) {
  // The base is Streamdown's OWN default renderer for the tag: all of its
  // Tailwind prose styling survives, we only pin the direction. Fallback to
  // the bare tag if a future version drops an entry. dir='auto' lands AFTER
  // the prop spread on purpose: even a dir attribute carried by the markdown
  // AST must not pin a paragraph — per-paragraph first-strong resolution is
  // the correct answer for code-switched text in every case.
  const base = (defaultComponents as unknown as Record<string, unknown>)[tag];
  const BidiBlock = ({ node: _node, children, ...props }: AnyComponentProps) =>
    createElement(
      (base ?? tag) as ElementType,
      { ...props, dir: 'auto' } as Record<string, unknown>,
      children as ReactNode
    );
  BidiBlock.displayName = `BidiBlock(${tag})`;
  return BidiBlock;
}

/**
 * The default overrides, computed once at module load: component identity is
 * stable, so these never invalidate Streamdown's internal memos. A user's own
 * component for a tag replaces the default completely — merging inside would
 * force direction opinions onto components we don't control.
 */
const BIDI_DEFAULT_COMPONENTS: Components = Object.fromEntries(
  BIDI_BLOCK_TAGS.map((tag) => [tag, withDirAuto(tag)])
) as Components;

function shallowEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (Object.is(a, b)) return true;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every(
    (key) => Object.prototype.hasOwnProperty.call(b, key) && Object.is(a[key], b[key])
  );
}

function ResponseComponent({ className, components, ...props }: ResponseProps) {
  // The merged map is memoized on the USER'S object identity: inline object
  // literals in a parent render no longer invalidate every markdown block.
  const merged = useMemo<Components>(
    () => ({ ...BIDI_DEFAULT_COMPONENTS, ...components }),
    [components]
  );

  // The outer div is the component's root: it carries data-slot, the className
  // merge and a root-level dir='auto'. Streamdown renders its own container
  // inside (which deliberately omits dir when set to 'auto' — direction lives
  // per block, exactly where it belongs).
  return (
    <div data-slot='response' dir='auto' className={cn('wrap-break-word', className)}>
      <Streamdown dir='auto' components={merged} {...props} />
    </div>
  );
}

export const Response = memo(ResponseComponent, (before, after) =>
  // Explicit shallow comparator over ALL props — the anti-ElevenLabs clause.
  shallowEqual(
    before as unknown as Record<string, unknown>,
    after as unknown as Record<string, unknown>
  )
);

Response.displayName = 'Response';

// Re-exported so users typing against this file can extend the map without
// importing streamdown types directly.
export type { Components as ResponseComponents, ExtraProps as ResponseExtraProps };
