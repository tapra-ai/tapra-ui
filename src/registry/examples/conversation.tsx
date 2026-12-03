'use client';

import { Fragment, memo, useEffect, useMemo, useState } from 'react';
import { ImageIcon, MessageSquare } from 'lucide-react';

import {
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
  ConversationSeparator
} from '@/components/ui/conversation';
import { Message, MessageContent, MessageTimestamp, MessageTyping } from '@/components/ui/message';

export const demoMeta = [
  { id: 'canonical', title: 'The canonical thread', component: 'ConversationCanonical' },
  { id: 'streaming', title: 'Streaming follow behavior', component: 'ConversationStreaming' },
  { id: 'long-scroll', title: 'Long-scroll composition', component: 'ConversationLongScroll' },
  { id: 'rtl', title: 'RTL thread', component: 'ConversationRtl' },
  { id: 'empty', title: 'Empty state', component: 'ConversationEmpty' }
];

/**
 * Streaming arrivals ONLY: a bubble that mounts while a stream is in flight
 * is a genuine arrival, and its rise IS information — the exact case the
 * message component's no-animation rule carves out (initial loads and
 * history pagination are not arrivals, and CSS cannot tell them apart, but
 * a demo-scoped class on stream-driven mounts can). The animation is
 * scoped to these demos, plays once on mount, and never replays — scrolling
 * does not remount anything. Reduced motion parks it: the arrival loses no
 * information because the bubble simply IS there.
 */
const STREAMING_ARRIVAL_CSS = `
@keyframes tapra-conversation-demo-arrival {
  from {
    opacity: 0;
    translate: 0 8px;
  }
  to {
    opacity: 1;
    translate: 0 0;
  }
}
[data-slot='demo-streaming'] [data-slot='message'] {
  animation: tapra-conversation-demo-arrival 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='demo-streaming'] [data-slot='message'] {
    animation: none;
  }
}
`;

interface DemoMessage {
  from: 'user' | 'assistant';
  text: string;
  /** Simulates media that decodes late and grows after the bubble lands —
      the ResizeObserver path of the follow engine. */
  media?: boolean;
}

/* ------------------------------------------------------------------------ */
/* 1. The canonical thread                                                   */
/* ------------------------------------------------------------------------ */

/**
 * The quiet surface first: a settled conversation at rest, exactly as a user
 * opening a history finds it. Nothing moves — the composition IS the demo:
 * lane rhythm, the grouping cascade, and the edge fade telling the truth
 * about the content that continues above. Scroll it: the top fade appears
 * only once history exists past the edge, and the bottom edge never fades
 * at rest because nothing continues past it.
 */
const CANONICAL_THREAD: DemoMessage[] = [
  { from: 'user', text: 'نحب نسجّل الـ meeting متاع البارح — فيه حل؟' },
  {
    from: 'assistant',
    text: "Yes — upload the recording in Speech to Text and you'll get a full transcript with speakers separated. فيه حتى live dictation إذا تحب تقرأ النتيجة في نفس الوقت."
  },
  { from: 'user', text: 'How long does an hour of audio take?' },
  {
    from: 'assistant',
    text: 'A fraction of the duration — typically a few minutes for an hour of audio. The job runs in the background and the transcript lands in your history when it finishes.'
  },
  {
    from: 'assistant',
    text: 'You can correct words inline afterwards, and corrections teach your account vocabulary — the next transcription already knows them.'
  },
  { from: 'user', text: 'Parfait. Et les sous-titres, même pipeline ?' },
  {
    from: 'assistant',
    text: 'Same engine, different export — Subtitles Studio hands you timed captions in SRT or VTT, with per-language layout tuned for Arabic script.'
  }
];

export function ConversationCanonical() {
  return (
    <div className='w-full max-w-xl'>
      <Conversation className='border-border bg-card h-[420px] rounded-xl border'>
        <ConversationContent>
          <ConversationSeparator>Aujourd’hui</ConversationSeparator>
          {CANONICAL_THREAD.map((message, index) => (
            <Message key={index} from={message.from}>
              <MessageContent>{message.text}</MessageContent>
            </Message>
          ))}
          <Message from='user'>
            <MessageContent>تو نجربها الليلة. شكرا!</MessageContent>
            <MessageTimestamp status='read'>14:32</MessageTimestamp>
          </Message>
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <p dir='auto'
      className='text-muted-foreground mt-2 text-xs text-start'>
        A settled thread at rest. Scroll up — the top edge fades only while
        history continues past it.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 2. Streaming follow behavior                                              */
/* ------------------------------------------------------------------------ */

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
 * container follows. Each assistant reply is preceded by the typing
 * indicator — arrival is a three-beat sentence: the agent promises, the
 * tokens land, the thread settles. One assistant message carries a "media"
 * tile that expands a beat after its bubble lands — a late-decoding image —
 * to show that resize-driven growth anchors exactly like token growth.
 *
 * The interaction to try: scroll UP while tokens are arriving. Follow breaks
 * the instant your gesture says "I'm reading", the stream keeps growing
 * underneath you without yanking the view, and the jump pill appears — the
 * bottom edge fades in the same breath, because content now continues past
 * it. Jump back down (or scroll into the bottom yourself) and follow
 * resumes.
 */
export function ConversationStreaming() {
  const [cycle, setCycle] = useState(0);
  const [visibleCount, setVisibleCount] = useState(0);
  const [streamed, setStreamed] = useState('');
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const intervals: number[] = [];
    let messageIndex = 0;

    /**
     * The token simulation and the render engine are decoupled: tokens are
     * produced into a buffer on the original 45ms cadence, while rendering
     * is driven by one rAF loop that commits state at most once per
     * animation frame — and only when text actually grew. rAF-paced reveal
     * aligns content growth with vsync — the words paint as fast as the
     * display can show them — and when the stream ends the loop stops,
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
        setTyping(false);
        bufferedText = '';
        setStreamed('');
        setVisibleCount(messageIndex);
        // The agent's typing beat precedes every assistant reply.
        if (SCRIPT[messageIndex]?.from === 'assistant') {
          timers.push(
            window.setTimeout(() => {
              if (!cancelled) setTyping(true);
            }, PAUSE_MS / 2)
          );
        }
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
        // The first token ends the typing beat: the promise is kept the
        // moment real content exists.
        if (tokenIndex === 0) setTyping(false);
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
          if (SCRIPT[messageIndex]?.from === 'assistant') {
            timers.push(
              window.setTimeout(() => {
                if (!cancelled) setTyping(true);
              }, PAUSE_MS / 2)
            );
          }
          timers.push(window.setTimeout(streamNext, PAUSE_MS));
        }
      }, TOKEN_MS);
      intervals.push(interval);
    };

    // The script opens with a USER message — no typing beat precedes it;
    // the indicator only ever promises an assistant reply, never echoes
    // the user back at themselves.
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
   * the streaming bubble, never the whole thread.
   */
  const settled = useMemo(() => SCRIPT.slice(0, visibleCount), [visibleCount]);

  return (
    <div className='w-full max-w-xl space-y-2'>
      <style>{STREAMING_ARRIVAL_CSS}</style>
      <Conversation className='border-border bg-card h-80 rounded-xl border'>
        <ConversationContent data-slot='demo-streaming'>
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
          {typing && !streamingMessage ? (
            <Message key={`typing-${cycle}-${visibleCount}`} from='assistant'>
              <MessageTyping label='The agent is typing' />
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
            setTyping(false);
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

/* ------------------------------------------------------------------------ */
/* 3. Long-scroll composition                                                */
/* ------------------------------------------------------------------------ */

/**
 * A dense two-day thread — the reading-rhythm audit. Same-sender runs zip
 * into groups (4px rhythm), turns breathe at 16px, separators mark the days
 * with hairlines instead of chrome. This is the demo to scroll slowly and
 * watch the edges: both fades honest mid-thread, the top fade alone pinned
 * at the end, neither at the very start.
 */
const LONG_THREAD: Array<{ day: string; messages: DemoMessage[] }> = [
  {
    day: 'الثلاثاء — Tuesday',
    messages: [
      { from: 'user', text: 'صباح الخير — est-ce que le batch de nuit est passé ?' },
      {
        from: 'assistant',
        text: "Bonjour ! Yes — 412 files processed overnight, 6 flagged for review. Le rapport complet est dans le dashboard."
      },
      { from: 'user', text: 'شنوة المشكلة في الستة؟' },
      {
        from: 'assistant',
        text: 'Mostly audio quality — heavy compression artifacts on phone recordings. Two files have overlapping speakers in the first minute, which lowers diarization confidence.'
      },
      {
        from: 'assistant',
        text: 'I can re-run those two with the high-overlap profile if you want. It costs the same per minute, just takes longer.'
      },
      { from: 'user', text: 'أي نعم، أعدهم. And ping me when done.' },
      {
        from: 'assistant',
        text: 'Done — both re-queued with the overlap profile. Expected in about twenty minutes.'
      }
    ]
  },
  {
    day: 'الأربعاء — Wednesday',
    messages: [
      { from: 'user', text: 'Les re-runs sont arrivés ?' },
      {
        from: 'assistant',
        text: 'Oui — both finished overnight. Diarization confidence went from 0.71 to 0.93 on the first file, 0.68 to 0.9 on the second. النتائج أحسن برشا.'
      },
      { from: 'user', text: 'Parfait. نحب نصدّر الكل avec les timestamps.' },
      {
        from: 'assistant',
        text: 'Export is ready in three formats: plain text with speaker labels, SRT with per-turn timing, or JSON with word-level alignment.'
      },
      {
        from: 'assistant',
        text: 'Pour le JSON, each word carries start, end and confidence — useful if you want to build your own review UI.'
      },
      {
        from: 'assistant',
        text: 'The SRT is the fastest path into any video tool.'
      },
      { from: 'user', text: 'SRT يكفي. شكرا!' },
      {
        from: 'assistant',
        text: "De rien — ils sont dans votre historique, disponibles pour 30 jours. Bon montage !"
      }
    ]
  }
];

export function ConversationLongScroll() {
  return (
    <div className='w-full max-w-xl'>
      <Conversation className='border-border bg-card h-[420px] rounded-xl border'>
        <ConversationContent>
          {LONG_THREAD.map((day) => (
            // Fragment, not a wrapper: the message grouping cascade keys
            // off flat siblings, and a wrapping div would break adjacency.
            // The separator itself intentionally breaks runs across days.
            <Fragment key={day.day}>
              <ConversationSeparator>{day.day}</ConversationSeparator>
              {day.messages.map((message, index) => (
                <Message key={`${day.day}-${index}`} from={message.from}>
                  <MessageContent>{message.text}</MessageContent>
                </Message>
              ))}
            </Fragment>
          ))}
          <Message from='user'>
            <MessageContent>تم التصدير، كل شي وصل</MessageContent>
            <MessageTimestamp status='read'>09:14</MessageTimestamp>
          </Message>
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <p dir='auto'
      className='text-muted-foreground mt-2 text-xs text-start'>
        Two days, sixteen turns. Scroll slowly — both edges fade honestly
        mid-thread, and the end never fades at rest.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 4. RTL thread                                                             */
/* ------------------------------------------------------------------------ */

/**
 * The RTL-native composition, embedded in the demo (not just the frame's
 * dir toggle — this one forces it). In RTL the user's lane mirrors to the
 * left edge, tail corners mirror with it, the jump pill centers identically
 * (flex, no physical geometry anywhere) and the scrollbar flips to the left
 * gutter — where the scrollbar-drag gesture detection reads it correctly.
 */
const RTL_THREAD: DemoMessage[] = [
  { from: 'user', text: 'شنوة تعمل الـ Flip؟' },
  {
    from: 'assistant',
    text: 'تحوّل العربيزي للعربية والعكس — تكتب "3lech" تولي "علاش". الاستوديو مجاني ومافيه حتى تسجيل.'
  },
  { from: 'user', text: 'والفرنسية؟ تخرب ولا تتنجن؟' },
  {
    from: 'assistant',
    text: 'تتنجن — الكلمات الفرنسية والإنقليزية تبقى في بلاصتها. الدردشة التونسية مخلوطة، والنظام فاهم الخليط.'
  },
  { from: 'user', text: 'برشا برشا. نجرب تو.' },
  {
    from: 'assistant',
    text: 'بش نستنياك! إذا حبيت تعمق في الـ API، الدوكيومنتاسيون فيه أمثلة حية لكل خدمة.'
  }
];

export function ConversationRtl() {
  return (
    <div className='w-full max-w-xl' dir='rtl'>
      <Conversation className='border-border bg-card h-[380px] rounded-xl border'>
        <ConversationContent>
          <ConversationSeparator>اليوم</ConversationSeparator>
          {RTL_THREAD.map((message, index) => (
            <Message key={index} from={message.from}>
              <MessageContent>{message.text}</MessageContent>
            </Message>
          ))}
          <Message from='user'>
            <MessageContent>تمام، التحويل خدم — برشا شكرا</MessageContent>
            <MessageTimestamp status='read'>16:47</MessageTimestamp>
          </Message>
        </ConversationContent>
        <ConversationScrollButton />
      </Conversation>
      <p dir='auto'
      className='text-muted-foreground mt-2 text-xs text-start'>
        The full composition mirrored: lanes, tails, pill, scrollbar gutter —
        nothing physical anywhere.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* 5. Empty state                                                            */
/* ------------------------------------------------------------------------ */

/** The zero-message surface. */
export function ConversationEmpty() {
  return (
    <Conversation className='border-border bg-card h-64 w-full max-w-xl rounded-xl border'>
      <ConversationEmptyState
        icon={<MessageSquare />}
        title='ابدا المحادثة'
        description='Tunisian, French or English — نفهم الكل. Ask anything in the language you think in.'
      />
    </Conversation>
  );
}
