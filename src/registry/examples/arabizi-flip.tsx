'use client';

import { useState, type ReactNode } from 'react';

import { ArabiziFlip, type ArabiziConverter } from '@/components/ui/arabizi-flip';
import { arabicToArabizi, arabiziToArabic } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'interactive', title: 'Type — the other script keeps up', component: 'ArabiziFlipInteractive' },
  { id: 'arabic-input', title: 'Arabic input: the lanes re-dress', component: 'ArabiziFlipArabicInput' },
  { id: 'honesty', title: 'What a letter table cannot know', component: 'ArabiziFlipHonesty' },
  { id: 'manual', title: 'The commit gate, for metered backends', component: 'ArabiziFlipManual' },
  { id: 'pinned', title: 'Pinned direction, injected converter', component: 'ArabiziFlipPinned' },
  { id: 'rtl', title: 'Inside an RTL page', component: 'ArabiziFlipRtl' }
];

/* Instrument-grade caption: mono, uppercase, tracked — vitals, not prose.
   Arabic captions are plain Arabic typography instead: letter-spacing
   breaks the joining, uppercase is meaningless. */
function Caption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span
      dir='ltr'
      className={`text-muted-foreground font-mono text-[10px] tracking-[0.08em] uppercase tabular-nums select-none ${className}`}
    >
      {children}
    </span>
  );
}

function ArabicCaption({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <span className={`text-muted-foreground text-[11px] ${className}`}>{children}</span>;
}

/**
 * The canonical thing, first: Derja in Latin letters on the left, Arabic
 * script answering on the right, live. The conversion IS the motion — every
 * keystroke rewrites the other side before your finger is off the key, and
 * nothing animates because nothing needs to: latency zero is the entire
 * spectacle. Type past the end of the prefill, edit a word the heuristic
 * got wrong (conversion here is supervised by definition — that is its
 * honest use), or clear the input: the answer goes blank with it, never
 * lying about having something to say.
 *
 * Read the lanes: INPUT/ARABIZI on the left in mono instrument caps, the
 * gutter arrow pointing at OUTPUT/عربي — and the عربي chip carries no
 * tracking, because letter-spacing would break its joining. The output
 * surface is a document: text-base at 1.7 leading, because Arabic ascenders
 * and kasra crowd each other below that, and this text is read, not typed.
 */
export function ArabiziFlipInteractive() {
  const [value, setValue] = useState(
    'chnowa el 7al? kol chay mrigel\net la réservation pour ce soir, 3la 8?'
  );
  return (
    <div className='w-full max-w-2xl space-y-2.5'>
      <ArabiziFlip value={value} onValueChange={setValue} />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>type — the answer keeps up · edit what it got wrong</Caption>
        <Caption>offline heuristic · inject your own</Caption>
      </div>
      <p className='text-muted-foreground m-0 text-xs leading-5'>
        The bundled converter is an offline letter-table heuristic — exact conversion is a model
        job. Production apps inject their backend through the convert prop; this one exists so the
        field works with no backend at all.
      </p>
    </div>
  );
}

/**
 * Start from Arabic script and the composition re-dresses itself: direction
 * auto-detects toward Arabizi from the first strong characters, the input
 * text right-aligns inside the same left lane — your hands never moved —
 * and the script chips cross the gutter. The arrow does not. The layout is
 * anchored to INPUT and OUTPUT, never to scripts: what flows is always
 * input → output, so the connector is a permanent flow statement that never
 * has to re-orient or re-animate itself. Flip the arrow and watch the lanes
 * trade scripts again — the state is instant, only the output content
 * settles (140ms, opacity only, because transforms on text are cheapness).
 *
 * Note what Arabizi loses: the Arabic script carries ة, definite articles
 * and vowel texture that Latin letters never spelled. 'الليلة' comes out
 * llila — an honest mirror of how Tunisians actually type it back.
 */
export function ArabiziFlipArabicInput() {
  const [value, setValue] = useState('نحب نحجز تابليت لاربعة لليلة، شنية الأسعار؟');
  return (
    <div className='w-full max-w-2xl space-y-2.5'>
      <ArabiziFlip value={value} onValueChange={setValue} />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>auto-detect from the first strong character</Caption>
        <Caption>flip the arrow — the lanes trade scripts</Caption>
      </div>
    </div>
  );
}

/**
 * The honest edge of the heuristic, as three supervised conversions. The
 * bundled table is documented to fail in exactly these ways — the demo
 * shows them as what they are: draft output you correct by hand, not bugs
 * and not magic. Read the output, then fix it in the INPUT side and watch
 * the correction land — that loop is the product.
 *
 * 1. Gemination never collapses: doubled Latin letters double in Arabic,
 *    because shadda information is real in Derja ("yalli" IS ياليّ to some
 *    writers) — the table cannot tell a loanword from a geminate, so
 *    "tickets" gains a ك it shouldn't have. Correct: تيكيتس.
 * 2. Digits corrupt inside numbers: 7/3/9 are letters here by design, and
 *    no context-free rule can tell "7 keys" (ح) from a count of seven.
 *    Phone numbers and prices need a human or a model, every time.
 * 3. Vowels are positional noise: e/i map to ي by letter shape, ة cannot
 *    be told from ا — "9hawa" ends with the wrong tail. Correct: قهوة.
 */
export function ArabiziFlipHonesty() {
  const [tickets, setTickets] = useState('2 tickets');
  const [keys, setKeys] = useState('7 keys w 2024');
  const [coffee, setCoffee] = useState('9hawa');
  return (
    <div className='w-full max-w-2xl space-y-4'>
      <div className='space-y-1.5'>
        <Caption>01 · gemination — doubled letters double · correct: <bdi>تيكيتس</bdi></Caption>
        <ArabiziFlip value={tickets} onValueChange={setTickets} rows={1} />
      </div>
      <div className='space-y-1.5'>
        <Caption>02 · digits — 7 is <bdi>ح</bdi> here by design · counts corrupt</Caption>
        <ArabiziFlip value={keys} onValueChange={setKeys} rows={1} />
      </div>
      <div className='space-y-1.5'>
        <Caption>03 · vowels — noise by position · correct: <bdi>قهوة</bdi></Caption>
        <ArabiziFlip value={coffee} onValueChange={setCoffee} rows={1} />
      </div>
      <p className='text-muted-foreground m-0 text-xs leading-5'>
        None of this makes the heuristic useless — interactive conversion is supervised by
        definition, and the editor is right there. An unsupervised pipeline over this output would
        ship these artifacts; the convert prop is where a model earns its keep.
      </p>
    </div>
  );
}

/**
 * live={false}: conversion happens only when the Convert button is pressed
 * — the wiring for model-backed converters where per-keystroke calls cost
 * money. The button lives in the output lane and only exists while there is
 * un-converted work: press it, then edit the input, and the frozen answer
 * dims instead of vanishing — a stale conversion must never read as a
 * current one, and a disappeared one reads as a bug. Commit again and it
 * returns to full strength.
 */
export function ArabiziFlipManual() {
  const [value, setValue] = useState('chni7eb njib coupons waktse7 el matloob?');
  return (
    <div className='w-full max-w-2xl space-y-2.5'>
      <ArabiziFlip value={value} onValueChange={setValue} live={false} />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>convert, then edit — the answer dims</Caption>
        <Caption>keystroke billing is a choice</Caption>
      </div>
    </div>
  );
}

/**
 * direction pins the conversion and hides the flip control — a control that
 * cannot change anything is a lie. The connector arrow stays as pure flow
 * chrome, dimmer now that it carries no interaction. The convert prop is
 * the injection point for a model-backed converter; production apps replace
 * the bundled heuristic wholesale, right here.
 */
/* The injected converter is module-stable: no closure over component state,
   so it is declared once outside — the prop the consumer replaces wholesale. */
const pinnedConvert: ArabiziConverter = (text, direction) =>
  direction === 'to-arabizi' ? arabicToArabizi(text) : arabiziToArabic(text);

export function ArabiziFlipPinned() {
  const [value, setValue] = useState('نحب نحجز طاولة لأربعة الليلة');
  const convert = pinnedConvert;
  return (
    <div className='w-full max-w-2xl space-y-2.5'>
      <ArabiziFlip
        value={value}
        onValueChange={setValue}
        direction='to-arabizi'
        convert={convert}
      />
      <div className='flex items-baseline justify-between gap-3'>
        <Caption>pinned arabic → arabizi · no flip control to lie with</Caption>
        <Caption>output is whatever your converter returns</Caption>
      </div>
    </div>
  );
}

/**
 * RTL is not a flipped copy of the English demos — it is the composition
 * this component is built for, inside a natively Arabic page direction.
 * Everything derives direction, nothing hard-codes it: the input lane sits
 * at the inline-start (the physical right), the arrow mirrors to point
 * inline-end with zero mirroring logic of its own, and the chips keep
 * their logical alignment. Direction auto-detects to Arabizi off the Arabic
 * input, exactly as it does anywhere else — the page direction around the
 * component changes nothing about what it converts, only where it stands.
 *
 * The demo pins dir='rtl' itself so it is natively Arabic regardless of the
 * frame; use the frame's direction control to flip it back and watch every
 * piece recompose without a single breakpoint.
 */
export function ArabiziFlipRtl() {
  const [value, setValue] = useState('نجيبلك تابليت لاربعة؟');
  return (
    <div dir='rtl' className='w-full max-w-2xl space-y-2.5'>
      <ArabiziFlip value={value} onValueChange={setValue} />
      <div className='flex items-baseline justify-between gap-3'>
        <ArabicCaption>كل شيء ينعكس من تلقاء نفسه — السهم يتبع الاتجاه المنطقي لا الفيزيائي</ArabicCaption>
        <Caption>flip the frame direction — nothing breaks</Caption>
      </div>
    </div>
  );
}
