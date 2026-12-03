'use client';

import { useEffect, useState } from 'react';

import { Orb, type OrbAgentState } from '@/components/ui/orb';
import { cn } from '@/lib/utils';

const STATES: OrbAgentState[] = [
  'idle',
  'connecting',
  'listening',
  'thinking',
  'speaking',
  'error'
];

/**
 * The mosaic-size orb demo: one orb walking the canonical state machine on a
 * loop, with a chip row that pins any state. Auto-cycling stops the first
 * time the visitor takes over — the machine never fights the hand.
 *
 * Unlike the docs page demo there is no frozen comparison strip: at mosaic
 * width six frozen orbs would overlap their cells, so this card carries the
 * live transition itself — which is the actual point of the component.
 */
export function OrbCardDemo() {
  const [state, setState] = useState<OrbAgentState>('idle');
  const [cycling, setCycling] = useState(true);

  useEffect(() => {
    if (!cycling) return;
    const interval = window.setInterval(() => {
      setState((current) => STATES[(STATES.indexOf(current) + 1) % STATES.length]!);
    }, 2200);
    return () => window.clearInterval(interval);
  }, [cycling]);

  const pick = (value: OrbAgentState) => {
    setCycling(false);
    setState(value);
  };

  return (
    <div className='flex w-full flex-col items-center gap-4'>
      <div className='size-32 sm:size-36'>
        <Orb agentState={state} seed={3} />
      </div>
      <div className='flex flex-wrap items-center justify-center gap-1'>
        {STATES.map((value) => {
          const active = !cycling && state === value;
          return (
            <button
              key={value}
              type='button'
              aria-pressed={active}
              onClick={() => pick(value)}
              className={cn(
                /* The pseudo-element grows the hit area past the chip's
                   visual padding — the chips keep their instrument-tight
                   spacing while meeting the coarse-pointer floor. */
                'relative px-1.5 py-1 font-mono text-[10px] transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none',
                active
                  ? 'bg-selection text-selection-foreground'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {value}
            </button>
          );
        })}
        <button
          type='button'
          aria-pressed={cycling}
          onClick={() => setCycling((value) => !value)}
          className={cn(
            'relative px-1.5 py-1 font-mono text-[10px] transition-colors duration-150 before:absolute before:-inset-1 before:content-[""] focus-visible:ring-ring/50 focus-visible:ring-3 focus-visible:outline-none',
            cycling
              ? 'bg-selection text-selection-foreground'
              : 'text-muted-foreground hover:text-foreground'
          )}
        >
          auto
        </button>
      </div>
    </div>
  );
}
