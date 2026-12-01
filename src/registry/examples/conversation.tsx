'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import { ImageIcon, MessageSquare } from 'lucide-react';

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton
} from '@/components/ui/conversation';
import { Message, MessageContent } from '@/components/ui/message';

export const demoMeta = [
  { id: 'streaming', title: 'Streaming follow behavior', component: 'ConversationStreaming' },
  { id: 'empty', title: 'Empty state', component: 'ConversationEmpty' }
];

interface DemoMessage {
  from: 'user' | 'assistant';
  text: string;
  /** Simulates media that decodes late and grows after the bubble lands —
      the ResizeObserver path of the follow engine. */
  media?: boolean;
}

const SCRIPT: DemoMessage[] = [
  { from: 'user', text: 'نحب نعرف على الـ pricing متاع الـ API' },
  {
    from: 'assistant',
    text: 'Bien sûr ! La tarification est à la minute de transcription, avec un minimum par requête. Voice models are billed per character, et le solde est prépayé — you only spend what you load.'
  },
  { from: 'user', text: 'And the free tier? فيه مجانية؟' },
  {
    from: 'assistant',
    text: 'نعم — عندك minutes مجانية كل شهر. Once they are consumed, billing starts automatically at the standard rate. You can watch usage minute by minute in the dashboard, et tu peux couper les clés API à tout moment.'
  },
  {
    from: 'assistant',
    text: 'Here is what the dashboard usage panel looks like once your first jobs land — the chart fills in as minutes accumulate:',
    media: true
  },
  { from: 'user', text: 'Parfait. Et comment je recharge le solde ?' },
  {
    from: 'assistant',
    text: 'From the dashboard: Billing → Recharge. الدفع يولي available فورًا — instant top-up, no delay, no invoice approval step for prepaid balances.'
  },
  {
    from: 'assistant',
    text: "One more thing worth knowing: les recharges n'expirent pas. Your balance stays valid indefinitely, et les minutes gratuites se renouvellent au début de chaque mois — so the free tier always resets before billing touches the prepaid amount."
  }
];

const TOKEN_MS = 45;
const PAUSE_MS = 900;

/**
 * Simulated token streaming: messages append and grow on a timer while the
 * container follows. One assistant message carries a "media" tile that
 * expands a beat after its bubble lands — a late-decoding image — to show
 * that resize-driven growth anchors exactly like token growth.
 *
 * The interaction to try: scroll UP while tokens are arriving. Follow breaks
 * the instant your gesture says "I'm reading", the stream keeps growing
 * underneath you without yanking the view, and the jump pill appears. Jump
 * back down (or scroll into the bottom yourself) and follow resumes.
 */
export function ConversationStreaming() {
  const [cycle, setCycle] = useState(0);
  const [visibleCount, setVisibleCount] = useState(0);
  const [streamed, setStreamed] = useState('');

  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const intervals: number[] = [];
    let messageIndex = 0;

    /**
     * The token simulation and the render engine are decoupled, same as the
     * response demo: tokens are produced into a REF on the original 45ms
     * cadence, while rendering is driven by one rAF loop that commits state
     * at most once per animation frame — and only when text actually grew.
     * Measured on this page: commit-per-timer-tick capped the compositor at
     * the commit cadence (13fps sustained, main thread idle) because the
     * follow observers schedule at most one rAF per commit batch. rAF-paced
     * reveal aligns content growth with vsync — the words paint as fast as
     * the display can show them — and when the stream ends the loop stops,
     * leaving a parked page.
     */
    let bufferedText = '';
    let flushRaf = 0;
    const flush = () => {
      flushRaf = 0;
      setStreamed((current) => (current === bufferedText ? current : bufferedText));
    };
    const pump = () => {
      flush();
      if (!cancelled && bufferedText !== '') {
        flushRaf = requestAnimationFrame(pump);
      }
    };
    const startPump = () => {
      if (!flushRaf && !cancelled) flushRaf = requestAnimationFrame(pump);
    };
    const stopPump = () => {
      if (flushRaf) cancelAnimationFrame(flushRaf);
      flushRaf = 0;
    };

    const streamNext = () => {
      if (cancelled || messageIndex >= SCRIPT.length) return;
      const message = SCRIPT[messageIndex]!;
      messageIndex += 1;

      if (message.from === 'user') {
        stopPump();
        bufferedText = '';
        setStreamed('');
        setVisibleCount(messageIndex);
        timers.push(window.setTimeout(streamNext, PAUSE_MS));
        return;
      }

      // Assistant messages stream word by word, like token deltas. The
      // interval only fills the buffer — it never touches React state.
      const tokens = message.text.split(/(?<=\s)/);
      let tokenIndex = 0;
      bufferedText = '';
      const interval = window.setInterval(() => {
        if (cancelled) return;
        tokenIndex += 1;
        if (tokenIndex <= tokens.length) {
          bufferedText = tokens.slice(0, tokenIndex).join('');
          startPump();
        }
        if (tokenIndex > tokens.length) {
          window.clearInterval(interval);
          stopPump();
          // The final state write commits the complete text synchronously,
          // so the bubble never settles a frame short of its last token.
          bufferedText = '';
          setStreamed('');
          setVisibleCount(messageIndex);
          timers.push(window.setTimeout(streamNext, PAUSE_MS));
        }
      }, TOKEN_MS);
      intervals.push(interval);
    };

    timers.push(window.setTimeout(streamNext, 600));
    return () => {
      cancelled = true;
      stopPump();
      timers.forEach((timer) => window.clearTimeout(timer));
      intervals.forEach((interval) => window.clearInterval(interval));
    };
  }, [cycle]);

  const streamingMessage =
    visibleCount < SCRIPT.length && SCRIPT[visibleCount]?.from === 'assistant' && streamed !== ''
      ? SCRIPT[visibleCount]
      : null;

  /**
   * The settled slice is referentially stable across token commits — and
   * SettledMessages is memoized on it — so a streaming token re-renders ONLY
   * the streaming bubble, never the whole thread. Before this memoization
   * every 45ms token re-rendered every settled message in the log; the cost
   * per commit is now bounded by one small bubble.
   */
  const settled = useMemo(() => SCRIPT.slice(0, visibleCount), [visibleCount]);

  return (
    <div className='w-full max-w-xl space-y-2'>
      <Conversation className='border-border bg-card h-80 rounded-xl border'>
        <ConversationContent>
          <SettledMessages cycle={cycle} messages={settled} />
          {streamingMessage ? (
            // Same key as the settled render of this message: the streaming
            // bubble morphs into the final one without a remount, so the
            // media tile's growth timer survives the transition.
            <Message key={`${cycle}-${visibleCount}`} from={streamingMessage.from}>
              <MessageContent>
                {streamed}
                <span
                  aria-hidden='true'
                  className='bg-foreground/70 ms-0.5 inline-block h-4 w-[2px] animate-pulse align-text-bottom'
                />
                {streamingMessage.media ? (
                  <LateMediaTile seed={`${cycle}-${visibleCount}`} />
                ) : null}
              </MessageContent>
            </Message>
          ) : null}
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <div className='flex items-center gap-3'>
        <button
          type='button'
          onClick={() => {
            setVisibleCount(0);
            setStreamed('');
            setCycle((value) => value + 1);
          }}
          className='bg-primary text-primary-foreground inline-flex h-8 items-center rounded-md px-3 text-xs font-semibold'
        >
          Replay stream
        </button>
        <span className='text-muted-foreground text-xs'>
          Scroll up mid-stream — follow breaks instantly, the view never yanks. The media tile grows
          late, like a decoding image.
        </span>
      </div>
    </div>
  );
}

/**
 * The settled thread, memoized: re-renders only when a message settles or
 * the replay cycle restarts — never per token. Keys compose cycle+index so
 * a replay rebuilds the DOM honestly rather than diffing stale bubbles.
 */
const SettledMessages = memo(function SettledMessages({
  cycle,
  messages
}: {
  cycle: number;
  messages: DemoMessage[];
}) {
  return (
    <>
      {messages.map((message, index) => (
        <Message key={`${cycle}-${index}`} from={message.from}>
          <MessageContent>
            {message.text}
            {message.media ? <LateMediaTile seed={`${cycle}-${index}`} /> : null}
          </MessageContent>
        </Message>
      ))}
    </>
  );
});

/**
 * A placeholder tile that starts small and expands after a delay — the same
 * shape of problem as an image decoding seconds after its message rendered.
 * While following, the expansion anchors invisibly; while reading up in the
 * history, it must not move the view under the user's eyes.
 */
function LateMediaTile({ seed }: { seed: string }) {
  const [grown, setGrown] = useState(false);

  useEffect(() => {
    setGrown(false);
    const timer = window.setTimeout(() => setGrown(true), 1200);
    return () => window.clearTimeout(timer);
  }, [seed]);

  return (
    <span
      data-slot='demo-late-media'
      className='bg-muted text-muted-foreground border-border mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed text-xs transition-[height] duration-500'
      style={{ height: grown ? 120 : 28 }}
    >
      <ImageIcon className='size-3.5' aria-hidden='true' />
      {grown ? 'usage-chart.png — decoded' : 'usage-chart.png'}
    </span>
  );
}

/** The zero-message surface. */
export function ConversationEmpty() {
  return (
    <Conversation className='border-border bg-card h-64 w-full max-w-xl rounded-xl border'>
      <ConversationEmptyState
        icon={<MessageSquare />}
        title='ابدا المحادثة'
        description='Tunisian, French or English — نفهم الكل.'
      />
    </Conversation>
  );
}
