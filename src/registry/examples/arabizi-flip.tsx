'use client';

import { useState } from 'react';

import { ArabiziFlip, type ArabiziConverter } from '@/components/ui/arabizi-flip';
import { arabicToArabizi, arabiziToArabic } from '@/lib/voice-core';

export const demoMeta = [
  { id: 'interactive', title: 'Interactive converter', component: 'ArabiziFlipInteractive' },
  { id: 'prefilled', title: 'Arabic input, auto-detected', component: 'ArabiziFlipArabicInput' },
  { id: 'manual', title: 'Manual conversion (live off)', component: 'ArabiziFlipManual' },
  { id: 'pinned', title: 'Pinned direction, injected converter', component: 'ArabiziFlipPinned' }
];

/** Type Derja in Latin letters; watch the Arabic script appear live. */
export function ArabiziFlipInteractive() {
  const [value, setValue] = useState('nheb nhez 4 tickets lil concert, chnowa el prix?');
  return (
    <div className='w-full max-w-2xl'>
      <ArabiziFlip value={value} onValueChange={setValue} />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        The bundled converter is an offline heuristic — production apps inject their model-backed
        converter through the convert prop.
      </p>
    </div>
  );
}

/** Starting from Arabic script: direction auto-detects toward Arabizi. */
export function ArabiziFlipArabicInput() {
  const [value, setValue] = useState('نحب نحجز تابليت لاربعة لليلة، شنية الأسعار؟');
  return (
    <div className='w-full max-w-2xl'>
      <ArabiziFlip value={value} onValueChange={setValue} />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        Output pins to its own script direction — Arabic renders right-to-left with proper shaping
        whatever the page direction.
      </p>
    </div>
  );
}

/**
 * live={false}: conversion happens only on the Convert button — the wiring for
 * model-backed converters where per-keystroke calls cost money. Edit the input
 * after converting: the frozen result stays but dims, so a stale conversion
 * never reads as the current answer.
 */
export function ArabiziFlipManual() {
  const [value, setValue] = useState('chni7eb njib coupons waktse7 el matloob?');
  return (
    <div className='w-full max-w-2xl'>
      <ArabiziFlip value={value} onValueChange={setValue} live={false} />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        Press Convert — then edit the text and watch the frozen output dim until you commit again.
      </p>
    </div>
  );
}

/**
 * direction pins the conversion and hides the flip button — a control that
 * cannot change anything would be a lie. The convert prop is the injection
 * point for a model-backed converter; production apps replace the bundled
 * heuristic with their backend call here.
 */
export function ArabiziFlipPinned() {
  const [value, setValue] = useState('نحب نحجز طاولة لأربعة الليلة');
  const convert: ArabiziConverter = (text, direction) =>
    direction === 'to-arabizi' ? arabicToArabizi(text) : arabiziToArabic(text);
  return (
    <div className='w-full max-w-2xl'>
      <ArabiziFlip
        value={value}
        onValueChange={setValue}
        direction='to-arabizi'
        convert={convert}
      />
      <p className='text-muted-foreground mt-2 text-xs leading-5'>
        Pinned to Arabic → Arabizi with the converter injected explicitly — the flip control steps
        aside, and the output is whatever your converter returns.
      </p>
    </div>
  );
}
