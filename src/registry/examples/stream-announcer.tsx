'use client';

import { useEffect, useRef, useState } from 'react';

import { StreamAnnouncer } from '@/components/ui/stream-announcer';
import { Button } from '@/components/ui/button';

export const demoMeta = [
  {
    id: 'streaming',
    title: 'Streaming reply: tokens in, sentences out',
    component: 'AnnouncerStreaming'
  },
  {
    id: 'interrupt',
    title: 'Barge-in: the queue dies with the reply',
    component: 'AnnouncerInterrupt'
  }
];

const REPLY =
  'تمام، الحجز متاعك تثبت. The reference is TN-4821, keep it for the pickup. ' +
  'تحب نبعثلك التفاصيل بالsms؟ The driver arrives at 3.5 minutes past noon, give or take. ' +
  'Merci et à demain!';

/**
 * The demo is honest about what you can NOT see: the announcer renders
 * nothing — its output is what a screenreader says. The mirrored "announced"
 * log below reproduces the same sentence boundaries visually (it accumulates
 * the exact additions the live region commits), so sighted developers can
 * watch token streams become sentence batches. Run an actual screenreader
 * and compare: polite, once per sentence, never a word cascade.
 */
export function AnnouncerStreaming() {
  const [text, setText] = useState('');
  const [flushed, setFlushed] = useState(false);
  const [running, setRunning] = useState(false);
  const [spoken, setSpoken] = useState<string[]>([]);
  const observerRef = useRef<HTMLDivElement | null>(null);
  // Cumulative additions since the last restart — what a screenreader SAID,
  // not what the region's trimmed DOM happens to hold right now.
  const spokenAccRef = useRef<string[]>([]);

  // Demo-only mirror: watch the announcer's live region and copy ADDITIONS
  // into a visible log. Announcement semantics are additions-only, so the
  // mirror must be too — reading the whole DOM would re-list stale trimmed
  // history after a restart. The announcer itself never needs any of this.
  useEffect(() => {
    const root = observerRef.current;
    if (!root) return;
    const region = root.querySelector('[data-slot="stream-announcer"]');
    if (!region) return;
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((node) => {
          if (node instanceof HTMLElement) {
            spokenAccRef.current.push(node.textContent ?? '');
          }
        });
      }
      setSpoken([...spokenAccRef.current]);
    });
    observer.observe(region, { childList: true });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!running) return;
    let index = 0;
    const timer = window.setInterval(() => {
      index += 1 + Math.floor(Math.random() * 3);
      const next = REPLY.slice(0, index);
      setText(next);
      if (index >= REPLY.length) {
        window.clearInterval(timer);
        setFlushed(true);
        setRunning(false);
      }
    }, 90);
    // Restart mid-stream must kill the in-flight interval, or the orphaned
    // timer keeps overwriting the restarted stream from its own index.
    return () => window.clearInterval(timer);
  }, [running]);

  const restart = () => {
    // Stop first: the cleanup above detaches the old timer before the new
    // run starts. Setting running true while it already was true is a no-op
    // state write, so the stop/start pair is what guarantees a fresh effect.
    setRunning(false);
    setText('');
    setFlushed(false);
    spokenAccRef.current = [];
    setSpoken([]);
    window.setTimeout(() => setRunning(true), 0);
  };

  return (
    <div className='w-full max-w-xl space-y-3' ref={observerRef}>
      <StreamAnnouncer text={text} flush={flushed} />
      <div className='flex items-center gap-2'>
        <Button type='button' size='sm' onClick={restart}>
          {text ? 'Restart stream' : 'Start stream'}
        </Button>
        <span className='text-muted-foreground text-xs'>
          {text.length} / {REPLY.length} chars
        </span>
      </div>
      <div className='border-border rounded-lg border p-3'>
        <p className='text-muted-foreground mb-1 text-[11px] font-semibold tracking-widest uppercase'>
          Visible stream (what sighted users read)
        </p>
        <p className='m-0 text-sm' dir='auto'>
          {text || '—'}
        </p>
      </div>
      <div className='border-border rounded-lg border p-3'>
        <p className='text-muted-foreground mb-1 text-[11px] font-semibold tracking-widest uppercase'>
          Announced sentences (what a screenreader says — once each, in order)
        </p>
        {spoken.length ? (
          <ol className='m-0 space-y-1 ps-4 text-sm' style={{ listStyle: 'decimal' }}>
            {spoken.map((sentence, index) => (
              <li key={index} dir='auto' className='text-start'>
                {sentence}
              </li>
            ))}
          </ol>
        ) : (
          <p className='text-muted-foreground m-0 text-sm italic'>
            Nothing yet — a sentence announces only when its punctuation closes.
          </p>
        )}
      </div>
      <p className='text-muted-foreground text-xs'>
        Watch the first chunk wait: "3.5 minutes" carries a mid-token dot that must NOT split the
        sentence. Arabic punctuation (؟) closes sentences exactly like Latin. Mixed directions
        announce per sentence, each in its own resolved direction.
      </p>
    </div>
  );
}

/**
 * Barge-in: the user interrupts mid-reply. Everything pending — complete but
 * unspoken sentences and the in-flight tail — dies instantly, because
 * announcing a reply the user interrupted is a lie about what happened.
 */
export function AnnouncerInterrupt() {
  const [text, setText] = useState('');
  const [interrupts, setInterrupts] = useState(0);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    if (!running) return;
    let index = 0;
    const timer = window.setInterval(() => {
      index += 2;
      const next = REPLY.slice(0, index);
      setText(next);
      if (index >= REPLY.length) {
        window.clearInterval(timer);
        setRunning(false);
      }
    }, 90);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <div className='w-full max-w-xl space-y-3'>
      <StreamAnnouncer text={text} interruptSignal={interrupts} />
      <div className='flex items-center gap-2'>
        <Button
          type='button'
          size='sm'
          onClick={() => {
            setText('');
            setRunning(true);
          }}
        >
          Start reply
        </Button>
        <Button
          type='button'
          size='sm'
          variant='destructive'
          onClick={() => {
            setInterrupts((count) => count + 1);
            setText('');
            setRunning(false);
          }}
          disabled={!running && !text}
        >
          Interrupt (barge-in)
        </Button>
        <span className='text-muted-foreground text-xs'>{interrupts} interrupts</span>
      </div>
      <p className='text-muted-foreground text-xs'>
        Start the reply, then interrupt it mid-stream with a screenreader running: the announcement
        queue clears instantly — no zombie sentences from a dead reply. Focus never moves; the
        announcer has no chrome to steal it with.
      </p>
    </div>
  );
}
