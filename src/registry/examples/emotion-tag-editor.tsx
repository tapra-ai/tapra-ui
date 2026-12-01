'use client';

import { useState } from 'react';

import { EmotionTagEditor } from '@/components/ui/emotion-tag-editor';

export const demoMeta = [
  { id: 'interactive', title: 'Script composer', component: 'EmotionEditorInteractive' },
  { id: 'prefilled', title: 'Emotional script', component: 'EmotionEditorPrefilled' },
  { id: 'unknown-tags', title: 'Unknown tags stay visible', component: 'EmotionEditorUnknown' }
];

/** Empty composer: insert tags, watch the chipified preview. */
export function EmotionEditorInteractive() {
  const [value, setValue] = useState('');
  return (
    <div className='w-full max-w-2xl'>
      <EmotionTagEditor
        value={value}
        onValueChange={setValue}
        placeholder='اكتب السكريبت متاعك… استعمل الـ tags باش تبدل الـ delivery'
      />
    </div>
  );
}

/** A realistic mixed-script script with several emotion switches. */
export function EmotionEditorPrefilled() {
  const [value, setValue] = useState(
    'مرحبا بيكم في الـ podcast! [happy] اليوم عندنا حلقة خاصة برشا [whisper] بصح كاين سر صغير… [normal] نبدا على بركة الله. [sad] للأسف الضيف ما نجمتش تجي اليوم.'
  );
  return (
    <div className='w-full max-w-2xl'>
      <EmotionTagEditor value={value} onValueChange={setValue} />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        Chips are a rendered view over the plain string — the exact text the API consumes. Tags
        count as billed characters; the footer shows both numbers.
      </p>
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
    <div className='w-full max-w-2xl'>
      <EmotionTagEditor value={value} onValueChange={setValue} />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        <code>[excited]</code>, <code>[laughs]</code> and <code>[screaming]</code> are not in this
        vocabulary: they render as struck broken chips — honest about what the API would reject or
        speak literally — and a click removes them.
      </p>
    </div>
  );
}
