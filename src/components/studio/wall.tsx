'use client';

import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';

import { cn } from '@/lib/utils';
import type { TranscriptWord } from '@/lib/voice-core';
import { TranscriptViewer } from '@/components/ui/transcript-viewer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';

import { getMotionPref, subscribeMotionPref } from './motion-pref';

import { OrbStates } from '@/registry/examples/orb';
import { VoiceButtonSizes } from '@/registry/examples/voice-button';
import { MessageThread } from '@/registry/examples/message';
import { ScrubBarPlayback } from '@/registry/examples/scrub-bar';
import { BarVisualizerStates } from '@/registry/examples/bar-visualizer';

/**
 * The preview wall: real registry demos mounted inside the token scope.
 * Nothing here knows the studio exists — no props, no wiring — which is the
 * entire argument being made: the components read their theme off CSS custom
 * properties, so re-theming is a DOM write, not a re-render.
 */

function WallPanel({
  name,
  note,
  children,
  className
}: {
  name: string;
  note: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure
      data-slot='card'
      className={cn(
        'border-border bg-card text-card-foreground mb-4 flex flex-col overflow-hidden rounded-xl border break-inside-avoid',
        className
      )}
    >
      <figcaption className='border-border flex h-9 items-center justify-between gap-3 border-b px-3'>
        <span className='text-[13px] font-medium'>{name}</span>
        <span className='text-muted-foreground truncate font-mono text-[10px]' dir='ltr'>
          {note}
        </span>
      </figcaption>
      <div className='flex flex-1 flex-col items-center justify-center overflow-x-clip p-4'>
        {children}
      </div>
    </figure>
  );
}

/* ------------------------------------------------------------------------ */
/*  Transcript — a compact mount so the wall carries the crown jewel         */
/* ------------------------------------------------------------------------ */

function studioWords(): TranscriptWord[] {
  const lines: Array<[speaker: string, text: string, startMs: number, perWordMs: number]> = [
    ['agent', 'Bonjour ! Welcome back — شنوة نجمت نعاونك اليوم؟', 300, 520],
    ['user', 'نحب نحجز table for two الليلة، around 8pm if possible.', 4300, 500],
    ['agent', 'Parfait — لقيت table à 20h. نكمل الـ confirmation?', 9000, 520],
    ['user', 'Yes please — و zid الـ note متاع الـ birthday.', 14000, 500]
  ];
  return lines.flatMap(([speaker, text, startMs, perWordMs]) =>
    text
      .split(/\s+/)
      .filter(Boolean)
      .map((word, index) => ({
        text: word,
        t0Ms: startMs + index * perWordMs,
        t1Ms: startMs + index * perWordMs + perWordMs * 0.85,
        speakerId: speaker
      }))
  );
}

function TranscriptMini() {
  const words = useMemo(studioWords, []);
  const positionRef = useRef(0);
  const [playing, setPlaying] = useState(true);
  const motion = useSyncExternalStore(subscribeMotionPref, getMotionPref, () => 'system' as const);
  const frozen = motion === 'freeze';
  const duration = 19000;

  useEffect(() => {
    if (!playing || frozen) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      positionRef.current += now - last;
      last = now;
      if (positionRef.current >= duration) positionRef.current -= duration;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, duration, frozen]);

  return (
    <div className='w-full space-y-3'>
      <div className='flex items-center gap-2'>
        <button
          type='button'
          onClick={() => setPlaying((value) => !value)}
          aria-label={playing && !frozen ? 'Pause transcript playback' : 'Play transcript playback'}
          className='bg-primary text-primary-foreground focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 px-2.5 text-xs font-semibold transition-colors focus-visible:ring-3 focus-visible:outline-none'
        >
          {playing ? (
            <Pause className='size-3' aria-hidden='true' />
          ) : (
            <Play className='size-3' aria-hidden='true' />
          )}
          {playing ? 'Pause' : 'Play'}
        </button>
        <button
          type='button'
          onClick={() => {
            positionRef.current = 0;
          }}
          aria-label='Restart transcript playback'
          className='border-border text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex h-7 items-center gap-1.5 border px-2.5 text-xs font-medium transition-colors focus-visible:ring-3 focus-visible:outline-none'
        >
          <RotateCcw className='size-3' aria-hidden='true' />
          Reset
        </button>
      </div>
      <div className='border-border bg-card h-56 w-full overflow-hidden border p-3'>
        <TranscriptViewer
          words={words}
          speakers={[
            { id: 'agent', label: 'Tapra Agent' },
            { id: 'user', label: 'ياسين' }
          ]}
          positionRef={positionRef}
          onSeekWord={(index) => {
            const word = words[index];
            if (word?.t0Ms !== undefined) positionRef.current = word.t0Ms;
          }}
        />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Chips, badges and buttons — the token surface in miniature               */
/* ------------------------------------------------------------------------ */

function ChipsSurface() {
  return (
    <div className='w-full space-y-4'>
      <div className='flex flex-wrap items-center gap-1.5'>
        <Badge>live</Badge>
        <Badge variant='secondary'>queued</Badge>
        <Badge variant='destructive'>error</Badge>
        <Badge variant='outline'>draft</Badge>
        <Badge variant='ghost'>silent</Badge>
      </div>
      <div className='flex flex-wrap items-center gap-1.5'>
        <Button size='sm'>Confirm booking</Button>
        <Button size='sm' variant='secondary'>
          Details
        </Button>
        <Button size='sm' variant='outline'>
          Cancel
        </Button>
        <Button size='sm' variant='ghost'>
          Skip
        </Button>
        <Button size='sm' variant='destructive'>
          End call
        </Button>
      </div>
      <div className='flex flex-wrap items-center gap-1.5'>
        <Button size='xs'>xs</Button>
        <Button size='sm'>sm</Button>
        <Button size='default'>default</Button>
        <Button size='lg'>lg</Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/*  Surfaces — the elevation mount. A real shadcn Card plus the interactive  */
/*  primitives that make surface judgment possible: inputs, a select whose   */
/*  floating panel is the overlay-elevation evaluand, a textarea state.      */
/* ------------------------------------------------------------------------ */

function SurfacesMount() {
  /* The Select overlay must render INSIDE the scope: portaled to body it
     escapes every token write and the elevation layer — the one surface the
     panel exists to evaluate would demo the page theme instead of the
     preset. Split mode mounts two scopes, so the container resolves as the
     NEAREST scope ancestor, never a global id. The trigger renders the item
     LABEL through Base UI's items prop, not the raw value. */
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputId = useId();
  const [overlayContainer, setOverlayContainer] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setOverlayContainer(rootRef.current?.closest<HTMLElement>('[data-slot="studio-preview-scope"]') ?? null);
  }, []);
  const voiceItems = {
    sarra: 'Sarra — warm',
    yassine: 'Yassine — deep',
    meriem: 'Meriem — bright',
    karim: 'Karim — calm'
  };
  return (
    <div ref={rootRef} className='w-full max-w-sm space-y-3'>
      <Card>
        <CardHeader>
          <CardTitle>Voice plan</CardTitle>
          <CardDescription>Monthly usage across the studio services.</CardDescription>
          <CardAction>
            <Badge variant='secondary'>pro</Badge>
          </CardAction>
        </CardHeader>
        <CardContent className='space-y-3'>
          <div className='space-y-1.5'>
            <label htmlFor={inputId} className='text-muted-foreground text-xs'>
              Agent name
            </label>
            <Input id={inputId} defaultValue='Receptionist' />
          </div>
          <div className='space-y-1.5'>
            <span className='text-muted-foreground text-xs'>Voice</span>
            <Select defaultValue='sarra' items={voiceItems}>
              <SelectTrigger className='w-full'>
                <SelectValue placeholder='Pick a voice' />
              </SelectTrigger>
              <SelectContent container={overlayContainer ?? undefined}>
                <SelectGroup>
                  <SelectLabel>Tunisian voices</SelectLabel>
                  <SelectItem value='sarra'>Sarra — warm</SelectItem>
                  <SelectItem value='yassine'>Yassine — deep</SelectItem>
                  <SelectItem value='meriem'>Meriem — bright</SelectItem>
                  <SelectItem value='karim'>Karim — calm</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>
        </CardContent>
        <CardFooter className='gap-1.5'>
          <Button size='sm'>Save</Button>
          <Button size='sm' variant='outline'>
            Cancel
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}

/* ------------------------------------------------------------------------ */

export function StudioWall() {
  return (
    /* Container-queried, never viewport-queried: the split view mounts two
       walls inside panes half the viewport wide, and each must collapse to
       one column on ITS OWN width. The container wraps the columns — a
       container cannot query itself. */
    <div className='@container' data-slot='studio-wall-container'>
      <div className='columns-1 gap-4 @2xl:columns-2' data-slot='studio-wall'>
      <WallPanel name='Orb' note='--orb-color-a / -b'>
        <OrbStates />
      </WallPanel>
      <WallPanel name='Voice Button' note='--primary · --ring · --muted'>
        <VoiceButtonSizes />
      </WallPanel>
      <WallPanel name='Transcript Viewer' note='--transcript-active · speaker lanes'>
        <TranscriptMini />
      </WallPanel>
      <WallPanel name='Messages' note='--voice-user · --voice-agent'>
        <MessageThread />
      </WallPanel>
      <WallPanel name='Surfaces' note='--card · --shadow-card · inputs' className='w-full'>
        <SurfacesMount />
      </WallPanel>
      <WallPanel name='Scrub Bar' note='--primary progress · --muted rail' className='w-full'>
        <div className='w-full'>
          <ScrubBarPlayback />
        </div>
      </WallPanel>
      <WallPanel name='Bar Visualizer' note='resolves at paint time'>
        <BarVisualizerStates />
      </WallPanel>
      <WallPanel name='Chips & buttons' note='--radius scale · --primary · --border'>
        <ChipsSurface />
      </WallPanel>
      </div>
    </div>
  );
}
