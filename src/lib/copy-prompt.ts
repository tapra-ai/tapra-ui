/**
 * Copy-prompt generation — the per-component agent export. One paste for
 * Claude Code, Cursor or Codex that carries everything needed to install and
 * correctly integrate one registry item: the shadcn install command, a
 * minimal usage example, the key props, the theming pointer and the RTL note.
 *
 * Everything here is GENERATED, never hand-written: the install command comes
 * from the registry manifest, the props tables are parsed out of the shipped
 * TypeScript sources (the same bytes the registry serves), the usage skeleton
 * is derived from those same prop interfaces plus the compound-part exports.
 * When a component's props change, the prompt changes with the next build —
 * no doc copy can drift away from the truth.
 *
 * Honesty of the extraction, written down because the readers are agents:
 * this is a deliberately shallow parse — interface blocks, JSDoc lines and
 * member declarations, brace-matched. It carries every prop a consumer sets
 * day to day; it does not attempt conditional types, mapped types or generic
 * inference, which no prose table could represent honestly anyway.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { REGISTRY_ITEMS } from '../../registry-items.mjs';
import { catalogEntry } from './catalog';

const REGISTRY_BASE = 'https://ui.tapra.tn/r';

/* ------------------------------------------------------------------ */
/*  Prop extraction — the shallow honest parser                        */
/* ------------------------------------------------------------------ */

export interface ExtractedProp {
  name: string;
  type: string;
  optional: boolean;
  description: string;
}

export interface ExtractedInterface {
  name: string;
  extendsClause: string;
  props: ExtractedProp[];
}

/** Collapse a multi-line TS type into one readable line. */
function compactType(type: string): string {
  return type
    .replace(/\s+/g, ' ')
    .replace(/\s*([<>|&(),;:?])\s*/g, '$1')
    .trim();
}

/**
 * Parse `export interface …` blocks out of a TypeScript source. Handles the
 * shapes registry components actually use: JSDoc on the interface and on
 * each member, single-line and multi-line member types, optional markers,
 * extends clauses. Skips nested object literals inside member types by
 * brace counting — that is the whole depth of the honesty contract.
 */
export function parseInterfaces(source: string): ExtractedInterface[] {
  const interfaces: ExtractedInterface[] = [];
  const interfacePattern = /export interface (\w+)(?:\s+extends\s+([^{]+))?\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = interfacePattern.exec(source)) !== null) {
    const [, name, extendsClause] = match;
    const openBrace = match.index + match[0].length - 1;
    // Brace-match the interface body.
    let depth = 0;
    let end = openBrace;
    for (let index = openBrace; index < source.length; index += 1) {
      const char = source[index];
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          end = index;
          break;
        }
      }
    }
    const body = source.slice(openBrace + 1, end);
    interfaces.push({
      name,
      extendsClause: (extendsClause ?? '').trim(),
      props: parseMembers(body)
    });
    interfacePattern.lastIndex = end;
  }
  return interfaces;
}

/** Parse the members of one interface body: JSDoc + `name?: type;` lines. */
function parseMembers(body: string): ExtractedProp[] {
  const props: ExtractedProp[] = [];
  let pendingDoc = '';
  let cursor = 0;

  while (cursor < body.length) {
    const rest = body.slice(cursor);
    const trimmed = rest.trimStart();
    const skipped = rest.length - trimmed.length;
    cursor += skipped;

    if (body.startsWith('/**', cursor)) {
      const close = body.indexOf('*/', cursor);
      if (close === -1) break;
      const doc = body
        .slice(cursor + 3, close)
        .split('\n')
        .map((line) => line.replace(/^\s*\*\s?/, '').trim())
        .filter(Boolean)
        .join(' ');
      pendingDoc = doc;
      cursor = close + 2;
      continue;
    }

    // A member line: identifier, optional `?`, colon, type up to the
    // semicolon that closes the member at brace depth zero.
    const memberMatch = /^([A-Za-z_$][\w$]*)(\?)?\s*:\s*/.exec(body.slice(cursor));
    if (!memberMatch) {
      // Not a member (comment residue or index signature) — skip the line.
      const newline = body.indexOf('\n', cursor);
      if (newline === -1) break;
      cursor = newline + 1;
      continue;
    }
    const [, name, optional] = memberMatch;
    cursor += memberMatch[0].length;

    // Consume the type: semicolons can hide inside object literals, unions
    // of function types use parens and braces — count everything.
    let depth = 0;
    let typeEnd = cursor;
    while (typeEnd < body.length) {
      const char = body[typeEnd];
      if (char === '{' || char === '(' || char === '[' || char === '<') depth += 1;
      else if (char === '}' || char === ')' || char === ']' || char === '>') depth -= 1;
      else if (char === ';' && depth <= 0) break;
      else if (char === '\n' && depth <= 0) break;
      typeEnd += 1;
    }
    const type = compactType(body.slice(cursor, typeEnd).replace(/;+\s*$/, ''));
    cursor = typeEnd + 1;

    if (name && type) {
      props.push({ name, type, optional: optional === '?', description: pendingDoc });
    }
    pendingDoc = '';
  }
  return props;
}

/* ------------------------------------------------------------------ */
/*  Usage generation — derived, never hand-written                     */
/* ------------------------------------------------------------------ */

interface UsagePart {
  exportName: string;
  propsInterface?: ExtractedInterface;
  compound: boolean;
}

/** PascalCase from a kebab slug: scrub-bar → ScrubBar. */
function pascal(slug: string): string {
  return slug
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

interface SkeletonNode {
  name: string;
  children: SkeletonNode[];
}

interface TagEvent {
  closing: boolean;
  name: string;
  selfClosing: boolean;
  end: number;
}

/**
 * Scan JSX tags honestly. The naive regex `<(\/)?Name[^>]*>` breaks the
 * moment an attribute expression carries `>` — comparisons inside handler
 * braces, arrow generics — and multi-line props are the norm in the docs
 * examples. The scanner is a tiny state machine instead: braces nest,
 * strings quote, and the tag only ends at a depth-zero `>`. That is the
 * whole grammar the skeleton extraction needs.
 */
function* scanTags(source: string, from: number): Generator<TagEvent> {
  let cursor = from;
  while (cursor < source.length) {
    const open = source.indexOf('<', cursor);
    if (open === -1) return;
    const rest = source.slice(open + 1);
    const headMatch = /^(\/)?([A-Z][\w]*)/.exec(rest);
    if (!headMatch) {
      cursor = open + 1;
      continue;
    }
    const closing = headMatch[1] === '/';
    const name = headMatch[2];
    let index = open + 1 + headMatch[0].length;
    let depth = 0;
    let quote: string | null = null;
    let selfClosing = false;
    while (index < source.length) {
      const char = source[index];
      if (quote) {
        if (char === quote) quote = null;
        else if (char === '\\') index += 1;
      } else if (char === '"' || char === "'" || char === '`') {
        quote = char;
      } else if (char === '{') {
        depth += 1;
      } else if (char === '}') {
        depth -= 1;
      } else if (char === '>' && depth <= 0) {
        selfClosing = source[index - 1] === '/';
        index += 1;
        break;
      }
      index += 1;
    }
    yield { closing, name, selfClosing, end: index };
    cursor = index;
    if (closing) {
      // A closing tag of the root ends the walk — handled by the caller.
    }
  }
}

/**
 * Extract the compound nesting the docs example actually uses: parse the
 * first example module's first demo and walk the JSX tree of the root
 * component, keeping only elements that are parts of this component. The
 * result is the honest composition shape — where a rail nests inside a
 * track, the skeleton says so, because that is what the shipped examples
 * themselves demonstrate. Attribute-less by design: props live in the root
 * usage and the tables, the skeleton carries structure only.
 */
function compoundSkeleton(slug: string, root: string, partNames: string[]): SkeletonNode[] | null {
  const examplePath = join(process.cwd(), 'src/registry/examples', `${slug}.tsx`);
  if (!existsSync(examplePath)) return null;
  const source = readFileSync(examplePath, 'utf8');
  const rootIndex = source.indexOf(`<${root}`);
  if (rootIndex === -1) return null;

  const known = new Set([root, ...partNames]);
  const stack: SkeletonNode[] = [];
  let rootNode: SkeletonNode | null = null;
  for (const tag of scanTags(source, rootIndex)) {
    if (tag.closing) {
      if (tag.name === root) break;
      // Tolerant unwind: closing something above the current leaf pops back
      // to it — expression-nested elements never corrupt the known parts.
      const at = stack.map((node) => node.name).lastIndexOf(tag.name);
      if (at !== -1) stack.length = at;
      continue;
    }
    if (!known.has(tag.name)) continue;
    const node: SkeletonNode = { name: tag.name, children: [] };
    if (tag.name === root && !rootNode) {
      rootNode = node;
    } else if (stack.length) {
      stack[stack.length - 1].children.push(node);
    } else {
      continue;
    }
    if (!tag.selfClosing) {
      stack.push(node);
    }
  }
  return rootNode?.children ?? null;
}

/** Render one level of the skeleton, recursing into nested parts. */
function renderSkeletonNodes(nodes: SkeletonNode[], depth: number): string[] {
  return nodes.flatMap((node) => {
    const pad = '  '.repeat(depth);
    if (!node.children.length) return [`${pad}<${node.name} />`];
    return [
      `${pad}<${node.name}>`,
      ...renderSkeletonNodes(node.children, depth + 1),
      `${pad}</${node.name}>`
    ];
  });
}

/** Render the root element with the extracted skeleton as its children. */
function renderWithRoot(root: string, attrs: string, children: SkeletonNode[]): string {
  return [`<${root}${attrs}>`, ...renderSkeletonNodes(children, 1), `</${root}>`].join('\n');
}

/**
 * The primary interface for the primary export of a component: the one
 * named after it (Waveform → WaveformProps), or for compounds the interface
 * of the root part (ScrubBar → ScrubBarProps).
 */
function primaryInterface(
  interfaces: ExtractedInterface[],
  rootName: string
): ExtractedInterface | undefined {
  return (
    interfaces.find((entry) => entry.name === `${rootName}Props`) ??
    interfaces.find((entry) => entry.name.endsWith('Props'))
  );
}

/** A placeholder expression for a prop, honest about shape. */
function placeholderFor(prop: ExtractedProp): string {
  if (/=>/.test(prop.type)) return '{() => {}}';
  if (/readonly\s+number\[\]|number\[\]/.test(prop.type)) return `{${prop.name}}`;
  if (/\[\]|Array</.test(prop.type)) return `{${prop.name}}`;
  if (/\bnumber\b/.test(prop.type) && !/\|/.test(prop.type)) {
    if (/duration/i.test(prop.name)) return '{duration}';
    if (/value|time|position/i.test(prop.name)) return '{position}';
    return '{0}';
  }
  if (/\bboolean\b/.test(prop.type)) return '';
  if (/\bstring\b/.test(prop.type) && !/\|/.test(prop.type)) {
    // Required strings carry their name as a variable — `<X src={src}>` is
    // honest about needing a value without inventing a fake URL or text
    // that an agent might paste verbatim into production.
    return prop.optional ? `"${prop.name}"` : `{${prop.name}}`;
  }
  return `{${prop.name}}`;
}

/**
 * Resolve one level of type aliasing: `agentState?: OrbAgentState` in the
 * interface against `type OrbAgentState = 'idle' | …` in the same file.
 * Interfaces speak in aliases; the state-machine detection needs the
 * literals.
 */
function resolveAlias(type: string, source: string): string {
  if (!/^\w+$/.test(type)) return type;
  const alias = new RegExp(`(?:export )?type ${type} =([^;]+);`).exec(source);
  return alias ? compactType(alias[1]) : type;
}

/**
 * Build the minimal usage block for a component from its own interfaces.
 * Required props are always present; the rest is left to the props table —
 * a "minimal" usage that demonstrates mandatory wiring, not a demo.
 */
function buildUsage(
  slug: string,
  interfaces: ExtractedInterface[],
  source: string
): { imports: string; jsx: string; notes: string[] } | null {
  const root = pascal(slug);
  // The component part exports: exported functions/consts that are not the
  // internal utilities. Compound parts share the root prefix.
  const exportNames = Array.from(
    source.matchAll(/export (?:function|const) ([A-Z]\w+)/g),
    (match) => match[1]
  );
  if (!exportNames.includes(root)) return null;
  const primary = primaryInterface(interfaces, root);
  if (!primary) return null;

  const parts: UsagePart[] = exportNames.map((exportName) => ({
    exportName,
    propsInterface: interfaces.find((entry) => entry.name === `${exportName}Props`),
    compound: exportName !== root && exportName.startsWith(root)
  }));

  const compoundParts = parts.filter((part) => part.compound);
  const required = primary.props.filter(
    (prop) => !prop.optional && !/^(className|children|style|id|key|ref)$/.test(prop.name)
  );

  /* The data payload prop: when nothing is required, a usage of `<X />`
     alone renders a hollow shell — the one prop that carries content belongs
     in the minimal example. Detected by shape (an array of numbers or
     items), never by hand-picked names. The state prop joins it for the same
     reason: a literal-union prop IS the component's state machine, and a
     voice component without its state wired is a screenshot, not a control. */
  const dataProp =
    required.length === 0
      ? primary.props.find(
          (prop) =>
            prop.optional &&
            /(\[\]|Array<)/.test(prop.type) &&
            !/^(className|children|style|id|key|ref)$/.test(prop.name)
        )
      : undefined;
  const stateProp =
    required.length === 0 && !dataProp
      ? primary.props.find((prop) => {
          if (!prop.optional) return false;
          if (/^(className|children|style|id|key|ref)$/.test(prop.name)) return false;
          const resolved = resolveAlias(prop.type, source);
          // A state-machine prop is a union of string literals. Leading
          // pipes (`type X =\n  | 'idle'`) are a formatting choice, not a
          // different type — the test looks for the first literal anywhere.
          return /'[^']+'/.test(resolved) && resolved.includes('|');
        })
      : undefined;

  const notes: string[] = [];
  const attr = (prop: ExtractedProp): string => {
    // The state prop renders with its first literal — a runnable default —
    // not a placeholder the agent still has to fill in.
    if (prop === stateProp) {
      const first = /'([^']+)'/.exec(resolveAlias(prop.type, source))?.[1];
      if (first) return `${prop.name}='${first}'`;
    }
    const value = placeholderFor(prop);
    if (value === '') return prop.name;
    return `${prop.name}=${value}`;
  };
  const shownProps = [dataProp, stateProp].filter(Boolean).length
    ? [...required, ...[dataProp, stateProp].filter((prop): prop is ExtractedProp => Boolean(prop))]
    : required;
  const requiredAttrs = shownProps.map(attr);
  for (const prop of shownProps) {
    if (prop === stateProp) {
      notes.push(
        `\`${prop.name}\` — the state machine value; drive it from your agent's realtime events.`
      );
      continue;
    }
    if (/=>/.test(prop.type)) notes.push(`\`${prop.name}\` — wire your handler.`);
    if (/number\[\]|readonly\s+number\[\]/.test(prop.type))
      notes.push(`\`${prop.name}\` — measured magnitudes in [0,1].`);
    if (/duration/i.test(prop.name) && /\bnumber\b/.test(prop.type))
      notes.push('`duration` — media length in seconds.');
    if (/^value$|^position$|^time$/i.test(prop.name) && /\bnumber\b/.test(prop.type))
      notes.push('`position` — the controlled playhead in seconds.');
  }

  let jsx: string;
  if (compoundParts.length > 0) {
    // Compound usage: the skeleton mirrors the REAL nesting of the first
    // docs example — extracted, not flattened. Where no example resolves,
    // the parts degrade to a flat composition (still valid JSX, and the
    // props tables carry the hierarchy detail).
    const skeleton = compoundSkeleton(
      slug,
      root,
      compoundParts.map((part) => part.exportName)
    );
    const attrs = requiredAttrs.length ? ' ' + requiredAttrs.join(' ') : '';
    jsx = skeleton
      ? renderWithRoot(root, attrs, skeleton)
      : `<${root}${attrs}>\n${compoundParts
          .map((part) => `  <${part.exportName} />`)
          .join('\n')}\n</${root}>`;
    notes.push('Compose only the parts you need — every part is optional.');
  } else {
    const attrs = requiredAttrs.length ? ' ' + requiredAttrs.join(' ') : '';
    const childrenProp = primary.props.find((prop) => prop.name === 'children');
    if (childrenProp) {
      jsx = `<${root}${attrs}>\n  …\n</${root}>`;
    } else {
      jsx = `<${root}${attrs} />`;
    }
  }

  const allParts = [root, ...compoundParts.map((part) => part.exportName)];
  // Only import what the usage actually renders — an import line longer
  // than the example it feeds is the first thing an agent has to prune,
  // and pruning is exactly what the paste exists to save.
  const shownNames = new Set<string>([root]);
  const collectShown = (nodes: SkeletonNode[] | null) => {
    for (const node of nodes ?? []) {
      shownNames.add(node.name);
      collectShown(node.children);
    }
  };
  if (compoundParts.length > 0) {
    collectShown(
      compoundSkeleton(
        slug,
        root,
        compoundParts.map((part) => part.exportName)
      )
    );
    if (shownNames.size === 1) for (const part of allParts) shownNames.add(part);
  }
  const shown = allParts.filter((name) => shownNames.has(name));
  const imports = `import { ${shown.join(', ')} } from '@/components/ui/${slug}';`;
  return { imports, jsx, notes };
}

/* ------------------------------------------------------------------ */
/*  Prompt assembly                                                    */
/* ------------------------------------------------------------------ */

export interface ComponentPrompt {
  markdown: string;
  propCount: number;
  interfaceCount: number;
}

/** The RTL note per component, derived from what it is — not hand-written
    per page. Time-based media surfaces never mirror; text surfaces resolve
    direction themselves; purely spatial visuals are direction-neutral. */
function rtlNoteFor(slug: string): string {
  const timePhysical = new Set([
    'waveform',
    'live-waveform',
    'bar-visualizer',
    'matrix',
    'scrub-bar',
    'audio-player',
    'voice-note-bubble',
    'voice-note-recorder',
    'mic-selector'
  ]);
  const bidiText = new Set([
    'message',
    'conversation',
    'conversation-bar',
    'response',
    'transcript-viewer',
    'subtitles-preview',
    'arabizi-flip',
    'emotion-tag-editor',
    'speech-input',
    'voice-call',
    'stream-announcer'
  ]);
  if (timePhysical.has(slug)) {
    return 'Media time is physical: the control forces `dir="ltr"` internally, so it renders identically inside RTL layouts — do not wrap it in direction overrides.';
  }
  if (bidiText.has(slug)) {
    return 'Bidi-correct by construction: text direction re-resolves per segment from the content itself, so mixed Arabic/French/English renders correctly in either document direction. Logical properties throughout.';
  }
  return 'Direction-neutral: logical properties throughout; the visual is symmetric and needs no direction handling.';
}

function sourcePathFor(slug: string): string | null {
  const item = REGISTRY_ITEMS[slug as keyof typeof REGISTRY_ITEMS];
  if (!item || !('files' in item) || !item.files.length) return null;
  const first = item.files[0] as { path: string };
  return first.path;
}

/**
 * Generate the copy-prompt markdown for one catalog slug. Returns null for
 * entries that have no shipped source files to extract from (the theme item
 * is cssVars-only; hooks ship from src/hooks).
 */
export function generateComponentPrompt(slug: string): ComponentPrompt | null {
  const entry = catalogEntry(slug);
  if (!entry) return null;

  const install = `npx shadcn@latest add ${REGISTRY_BASE}/${slug}.json`;

  /* Hooks and the theme layer get a leaner but still fully generated prompt:
     install + usage import + what it carries. No prop table where there are
     no component props. */
  const manifestPath = sourcePathFor(slug);
  const source =
    manifestPath && existsSync(join(process.cwd(), manifestPath))
      ? readFileSync(join(process.cwd(), manifestPath), 'utf8')
      : '';

  const sections: string[] = [];
  sections.push(
    `Add the Tapra UI **${entry.name}** ${entry.kind === 'block' ? 'block' : entry.kind === 'theme' ? 'token layer' : entry.kind} to my project.`,
    '',
    `> ${entry.tagline}.`,
    '',
    '## 1. Install',
    '',
    '```sh',
    install,
    '```',
    ''
  );
  if (entry.registryDependencies?.length) {
    const internal = entry.registryDependencies.filter((dep) => dep in REGISTRY_ITEMS);
    const primitives = entry.registryDependencies.filter((dep) => !(dep in REGISTRY_ITEMS));
    const parts: string[] = [];
    if (internal.length) {
      parts.push(
        `the registry chains ${internal.map((dep) => `\`${dep}\``).join(', ')} automatically`
      );
    }
    if (primitives.length) {
      parts.push(
        `it composes onto my own shadcn primitives (${primitives.map((dep) => `\`${dep}\``).join(', ')}) — install those with \`npx shadcn@latest add ${primitives.join(' ')}\` if my project does not have them yet`
      );
    }
    sections.push(`One command is the complete install: ${parts.join('; ')}.`, '');
  } else {
    sections.push(
      'One command is the complete install — the registry chains internal dependencies automatically.',
      ''
    );
  }

  /* Usage + props, extracted from the shipped source. Section numbers are
     a counter, not literals: a kind that skips a section must renumber the
     rest, and literals were the drift bug this generator exists to prevent. */
  let propCount = 0;
  let interfaceCount = 0;
  let section = 1;
  const nextSection = (title: string) => {
    section += 1;
    return `## ${section}. ${title}`;
  };
  if (source && entry.kind !== 'theme') {
    const interfaces = parseInterfaces(source);
    interfaceCount = interfaces.filter((item) => item.name.endsWith('Props')).length;
    const usage = buildUsage(slug, interfaces, source);

    sections.push(nextSection('Use'), '', '```tsx');
    if (usage) {
      sections.push(usage.imports, '', usage.jsx, '```', '');
    } else {
      // Hooks, libs and type-forwarded components (Response = memo over
      // streamdown): the import IS the usage. The target mirrors the
      // manifest path — hooks into hooks, libs into lib, UI into ui.
      const exportMatch = /export (?:function|const) ([A-Za-z]\w+)/.exec(source);
      const hookName = exportMatch?.[1] ?? pascal(slug);
      const target = manifestPath?.startsWith('src/hooks/')
        ? `@/hooks/${slug}`
        : manifestPath?.startsWith('src/components/')
          ? `@/components/ui/${slug}`
          : `@/lib/${slug}`;
      if (manifestPath?.startsWith('src/components/')) {
        sections.push(
          `import { ${pascal(slug)} } from '${target}';`,
          '',
          `<${pascal(slug)}>{/* your streaming markdown */}</${pascal(slug)}>`,
          '```',
          '',
          '- Props type-forward to the underlying renderer (`ResponseProps = StreamdownProps`) — every prop is exported and documented inline in the shipped source.',
          ''
        );
      } else {
        sections.push(`import { ${hookName} } from '${target}';`, '```', '');
      }
    }

    if (usage?.notes.length) {
      sections.push(...usage.notes.map((note) => `- ${note}`), '');
    }

    /* The props table: the primary interface first, compound part interfaces
       after, inherited HTML attributes acknowledged once rather than repeated
       per row. */
    const propsInterfaces = interfaces.filter((item) => item.name.endsWith('Props'));
    if (propsInterfaces.length) {
      sections.push(nextSection('Key props'), '');
      const root = pascal(slug);
      const ordered = [
        ...propsInterfaces.filter((item) => item.name === `${root}Props`),
        ...propsInterfaces.filter((item) => item.name !== `${root}Props`)
      ];
      // The root interface plus the compound parts a minimal composition
      // touches — tables beyond the third part are reference material, and
      // their content is in the shipped source one import away.
      const shown = ordered.slice(0, 3);
      for (const iface of shown) {
        const visibleProps = iface.props.filter(
          (prop) => !/^(className|style|id|key|ref|children)$/.test(prop.name)
        );
        if (!visibleProps.length) continue;
        propCount += visibleProps.length;
        const heading =
          iface.name === `${root}Props` ? `### ${root}` : `### ${iface.name.replace(/Props$/, '')}`;
        sections.push(heading, '');
        sections.push('| Prop | Type | Notes |', '| --- | --- | --- |');
        for (const prop of visibleProps.slice(0, 8)) {
          const type = prop.type.length > 60 ? prop.type.slice(0, 57) + '…' : prop.type;
          const notes = prop.description.split('.')[0] ?? '';
          sections.push(
            `| \`${prop.name}${prop.optional ? '?' : ''}\` | \`${type.replace(/\|/g, '\\|')}\` | ${notes} |`
          );
        }
        if (visibleProps.length > 8) {
          sections.push(
            `| … | | ${visibleProps.length - 8} more in the shipped source — every prop is exported and documented inline |`
          );
        }
        if (/HTMLAttributes|ComponentProps/.test(iface.extendsClause)) {
          sections.push(
            '',
            `_Plus all inherited \`${iface.extendsClause.replace(/</g, '\\<')}\` attributes._`
          );
        }
        sections.push('');
      }
    }
  }

  if (entry.kind === 'theme') {
    /* The theme item is the only one whose Theming section IS its body —
       repeating the generic theming advice after it would be self-
       referential noise, so the item gets its own closing pair instead. */
    sections.push(
      nextSection('What it is'),
      '',
      'Pure CSS custom properties — aliases over my own shadcn tokens, so every voice surface re-themes from one place: `--voice-user`/`--voice-agent` bubble lanes, `--transcript-*` honesty palette, speaker lanes, orb colors, plus the matching Tailwind utilities (`bg-voice-user`, `text-transcript-active`…). Optional by design: every component reads these tokens through use-site fallbacks and works without this item; installing it only centralizes control.',
      '',
      nextSection('RTL'),
      '',
      rtlNoteFor(slug),
      '',
      `Reference: https://ui.tapra.tn/${slug}`,
      ''
    );

    return {
      markdown: sections.join('\n'),
      propCount,
      interfaceCount
    };
  }

  sections.push(
    nextSection('Theming'),
    '',
    'No component code changes are needed to re-theme: the components read their entire look off CSS custom properties. Install `voice-theme-tokens` for the semantic voice layer (`--voice-user`, `--voice-agent`, `--transcript-*` — pure aliases over my shadcn tokens) and re-point the tokens at my brand; radii resolve against my `--radius` scale, so a square theme flattens pill chrome automatically.',
    '',
    nextSection('RTL'),
    '',
    rtlNoteFor(slug),
    '',
    `Reference: https://ui.tapra.tn/${slug}`,
    ''
  );

  return {
    markdown: sections.join('\n'),
    propCount,
    interfaceCount
  };
}
