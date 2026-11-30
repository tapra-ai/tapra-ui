'use client';

import { useState } from 'react';

import { EmotionTagEditor } from '@/components/ui/emotion-tag-editor';

export const demoMeta = [
  { id: 'interactive', title: 'Script composer', component: 'EmotionEditorInteractive' },
  { id: 'prefilled', title: 'Emotional script', component: 'EmotionEditorPrefilled' }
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
