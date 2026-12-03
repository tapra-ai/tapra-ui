'use client';

import { useState, type ReactNode } from 'react';

import { EmotionTagEditor, DEFAULT_EMOTION_TAGS } from '@/components/ui/emotion-tag-editor';

export const demoMeta = [
  { id: 'interactive', title: 'Script composer', component: 'EmotionEditorInteractive' },
  { id: 'insert-menu', title: 'The insert menu', component: 'EmotionEditorMenu' },
  { id: 'inline-rhythm', title: 'Inline rhythm', component: 'EmotionEditorRhythm' },
  { id: 'direction', title: 'Direction truth', component: 'EmotionEditorDirection' },
  { id: 'unknown-tags', title: 'Unknown tags stay visible', component: 'EmotionEditorUnknown' }
];

/* Instrument-grade micro label — mono, uppercase, tracked; the caption
   register the docs demos speak in. dir auto so Arabic copy shapes in the
   same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'
    >
      {children}
    </span>
  );
}

function DemoNote({ children }: { children: ReactNode }) {
  return (
    <p dir='auto' className='text-muted-foreground m-0 max-w-2xl px-1 text-xs leading-5'>
      {children}
    </p>
  );
}

/**
 * The canonical thing, perfectly framed: an empty composer at shipping
 * scale. Two insertion paths, one mechanism — the menu is the discoverable
 * instrument (open it: the full vocabulary, filterable, each row carrying
 * its hint and the exact syntax it inserts), and typing "[" mid-script is
 * the fluent path: the same vocabulary answers at the caret, anchored where
 * you are writing. Both land in the textarea's native undo stack — Ctrl+Z
 * takes an insertion back exactly. Click a chip in the preview and the tag
 * leaves the script, eating exactly the space insertion put in: insert,
 * click, and the document is byte-identical to before.
 */
export function EmotionEditorInteractive() {
  const [value, setValue] = useState('');
  return (
    <div className='flex w-full max-w-2xl flex-col gap-3 py-1'>
      <MicroLabel>compose — open the menu, or type [ mid-script</MicroLabel>
      <EmotionTagEditor
        value={value}
        onValueChange={setValue}
        placeholder='اكتب السكريبت متاعك… استعمل الـ tags باش تبدل الـ delivery'
      />
      <DemoNote>
        The source of truth is the plain string with tags inline — the exact text the TTS API
        consumes. Chips are a rendered reading of it, never a parallel model: what you copy out of
        the textarea is what the provider meters.
      </DemoNote>
    </div>
  );
}

/**
 * The insert menu as the subject. This vocabulary is extended past the
 * default six — expressive providers ship overlapping emotions, and the
 * menu is where disambiguation lives: the hint line says what the voice
 * does, the mono bracket at the end edge is the exact syntax the row
 * inserts. Type to filter; the highlight rides the arrow keys; Enter
 * inserts. The disclosure is the canonical sentence — open on the 200ms
 * ease from the trigger's own corner, close in 120.
 */
export function EmotionEditorMenu() {
  const [value, setValue] = useState('أهلا [happy] ');
  return (
    <div className='flex w-full max-w-2xl flex-col gap-3 py-1'>
      <MicroLabel>the vocabulary, filterable — hints and syntax per row</MicroLabel>
      <EmotionTagEditor
        value={value}
        onValueChange={setValue}
        tags={[
          ...DEFAULT_EMOTION_TAGS,
          { tag: 'sigh', label: 'Sigh', hint: 'Audible breath out' },
          { tag: 'laughs', label: 'Laughs', hint: 'A short laugh before the line' },
          { tag: 'emphatic', label: 'Emphatic', hint: 'Every word lands' },
          { tag: 'calm', label: 'Calm', hint: 'Slow, unhurried' }
        ]}
      />
      <DemoNote>
        Rows teach their own markup the way macOS menus teach shortcuts: the bracketed mono chip at
        the end edge is literally what lands in the script. Filter matches tag, label and hint —
        typing "loud" finds Angry.
      </DemoNote>
    </div>
  );
}

/**
 * Inline rhythm proof: a dense script where chips live inside flowing
 * Arabic prose. The contract being demonstrated — tagged lines keep the
 * same 28px rhythm as plain lines (the chip is 22px, vertically centered,
 * never jacking the line box open), the dismiss affordance trails the
 * label in both writing directions, and removal never glues words:
 * "أهلا [happy] صباح" un-tags to "أهلا صباح" — one space, never two,
 * never none.
 */
export function EmotionEditorRhythm() {
  const [value, setValue] = useState(
    'مرحبا بيكم في الـ podcast! [happy] اليوم عندنا حلقة خاصة برشا على الـ startup scene في تونس. [whisper] بصح كاين سر صغير ما قلتوش لحد… [normal] نبدا على بركة الله. [sad] للأسف الضيف متاعنا ما نجمتش تجي اليوم، [angry] و الـ production اضطرت تعيد التسجيل مرتين. [surprised] بصح المفاجأة الكبيرة: عندنا ضيف بديل مستعد يحكي الكل. [happy] يلزمكم تتفرجوا للآخر.'
  );
  return (
    <div className='flex w-full max-w-2xl flex-col gap-3 py-1'>
      <MicroLabel>chips in flowing prose — rhythm never breaks</MicroLabel>
      <EmotionTagEditor value={value} onValueChange={setValue} rows={6} />
      <DemoNote>
        Six switches in one paragraph, and the preview reads as continuous spoken prose: chips ride
        the line without disturbing it. Delete any of them and watch the spacing close exactly —
        removal is surgery on the source string, so the preview can never disagree with the text.
      </DemoNote>
    </div>
  );
}

/**
 * Direction truth. Two scripts side by side, in one frame you can flip
 * with the control above: the Arabic script STARTS with a Latin tag —
 * native dir='auto' on the raw string would lay it out LTR although
 * everything spoken is RTL — and the English one is pure LTR prose with
 * the same Latin markup. Both composers resolve direction over the SPOKEN
 * text with tags stripped, so the Arabic editor is RTL and the English
 * one LTR no matter which way the frame points. Tags themselves are
 * machine ASCII: they never reorder against the prose.
 */
export function EmotionEditorDirection() {
  const [arabic, setArabic] = useState('[whisper] والله ما نسمع فيك. [normal] توة نسمعك مليح.');
  const [english, setEnglish] = useState(
    '[happy] Welcome back to the show. [whisper] This part is just for you.'
  );
  return (
    <div className='flex w-full max-w-2xl flex-col gap-5 py-1'>
      <div className='flex flex-col gap-2'>
        <MicroLabel>arabic script — latin tags first</MicroLabel>
        <EmotionTagEditor value={arabic} onValueChange={setArabic} rows={2} showCounts={false} />
      </div>
      <div className='flex flex-col gap-2'>
        <MicroLabel>english script — same markup, opposite direction</MicroLabel>
        <EmotionTagEditor value={english} onValueChange={setEnglish} rows={2} showCounts={false} />
      </div>
      <DemoNote>
        Flip the frame direction above: layout chrome mirrors, but neither editor follows it — base
        direction is computed per script from the spoken words. The Arabic one stays RTL, the
        English one stays LTR, and mixed lines never reorder their punctuation.
      </DemoNote>
    </div>
  );
}

/** Bracketed markup outside the vocabulary: providers reject it or read it
 *  aloud, so the editor shows it as a broken chip instead of hiding it in
 *  the flow. Paste a script written for a different provider to see. */
export function EmotionEditorUnknown() {
  const [value, setValue] = useState(
    'السلام عليكم [excited] ومرحبا بيكم [laughs] اليوم الحلقة متاعنا [screaming] مختلفة شوية.'
  );
  return (
    <div className='flex w-full max-w-2xl flex-col gap-3 py-1'>
      <MicroLabel>foreign markup — honest, struck, removable</MicroLabel>
      <EmotionTagEditor value={value} onValueChange={setValue} />
      <DemoNote>
        <code>[excited]</code>, <code>[laughs]</code> and <code>[screaming]</code> are not in this
        vocabulary: they render as struck broken chips — honest about what the API would reject or
        speak literally — and a click removes them. The insert menu never offers them; they can
        only arrive by typing or pasting, exactly like in production.
      </DemoNote>
    </div>
  );
}

/**
 * Compact prefilled composer — NOT a catalog demo: the home mosaic mounts
 * this inside its component card, where the full annotated demos are too
 * tall. A realistic script with switches across the emotional range, at
 * the density the card format can carry.
 */
export function EmotionEditorPrefilled() {
  const [value, setValue] = useState(
    'مرحبا بيكم في الـ podcast! [happy] اليوم حلقة خاصة [whisper] بصح كاين سر… [normal] نبدا على بركة الله.'
  );
  return (
    <EmotionTagEditor value={value} onValueChange={setValue} rows={3} showCounts={false} />
  );
}
