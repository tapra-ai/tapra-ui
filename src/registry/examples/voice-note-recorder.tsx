'use client';

import { useEffect, useRef, useState } from 'react';

import { VoiceNoteRecorder, type VoiceNoteCommit } from '@/components/ui/voice-note-recorder';
import { VoiceNoteBubble } from '@/components/ui/voice-note-bubble';
import { Message, MessageAvatar, MessageTimestamp } from '@/components/ui/message';
import { useMicrophoneStream } from '@/hooks/use-audio-analyser';
import { seededRandom } from '@/lib/voice-core';
import { cn } from '@/lib/utils';

export const demoMeta = [
  {
    id: 'canonical',
    title: 'The recorder, end to end — no permission needed',
    component: 'RecorderCanonical'
  },
  {
    id: 'real-mic',
    title: 'Real microphone: hold, slide, lock, pause, send',
    component: 'RecorderRealMic'
  },
  {
    id: 'arming',
    title: 'The arming protocol: press before permission',
    component: 'RecorderArming'
  },
  {
    id: 'blocked',
    title: 'When capture cannot happen: three honest verdicts',
    component: 'RecorderBlocked'
  },
  {
    id: 'rtl',
    title: 'An RTL composer, natively',
    component: 'RecorderRtl'
  }
];

/* ------------------------------------------------------------------------ */
/* The synthetic voice: a permissionless, deterministic input               */
/* ------------------------------------------------------------------------ */

/**
 * A speech-shaped loudness envelope rendered as audio: phrase bursts with
 * real silence between them, exactly the structure a voice note has. The
 * recorder cannot tell this from a microphone — it measures whatever the
 * stream carries — so every gesture, meter reading, peak shape and pause
 * behavior in the canonical demo is the production truth, without a single
 * permission prompt.
 */
function useSyntheticStream(): MediaStream | null {
  const [stream, setStream] = useState<MediaStream | null>(null);
  useEffect(() => {
    const context = new AudioContext();
    const rate = context.sampleRate;
    const seconds = 9;
    const count = Math.floor(rate * seconds);
    const random = seededRandom(7);
    const data = new Float32Array(count);

    // Word-level amplitude planning, the same trick the bubble demos use:
    // continuous energy reads as noise; speech is bursts and breaths.
    const words: Array<{ from: number; to: number; gain: number; syllable: number }> = [];
    let cursor = Math.floor(rate * 0.3);
    while (cursor < count - rate * 0.4) {
      const length = Math.floor(rate * (0.2 + random() * 0.5));
      const to = Math.min(count - Math.floor(rate * 0.25), cursor + length);
      if (to - cursor < rate * 0.08) break;
      words.push({
        from: cursor,
        to,
        gain: 0.35 + random() * 0.5,
        syllable: 2.5 + random() * 2.5
      });
      cursor = to + Math.floor(rate * (0.12 + random() * 0.35));
      if (random() < 0.22) cursor += Math.floor(rate * (0.2 + random() * 0.3));
    }

    let phase = 0;
    const baseFreq = 3.4 + random();
    for (let index = 0; index < count; index += 1) {
      let amplitude = 0;
      for (const word of words) {
        if (index < word.from || index >= word.to) continue;
        const t = (index - word.from) / rate;
        const span = (word.to - word.from) / rate;
        const syllables = Math.pow(Math.abs(Math.sin(Math.PI * word.syllable * t)), 1.4);
        const attack = Math.min(1, t * 30);
        const release = Math.min(1, (span - t) * 22);
        amplitude = word.gain * syllables * Math.min(attack, release);
        break;
      }
      phase += baseFreq * (0.9 + random() * 0.2) * 0.045;
      // A hum nobody hears: the destination is a stream, not the speakers.
      data[index] = Math.sin(phase * Math.PI * 2) * amplitude * 0.8;
    }

    const buffer = context.createBuffer(1, count, rate);
    buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const destination = context.createMediaStreamDestination();
    source.connect(destination);
    source.start();
    setStream(destination.stream);

    return () => {
      try {
        source.stop();
      } catch {
        // already stopped
      }
      source.disconnect();
      void context.close().catch(() => undefined);
    };
  }, []);
  return stream;
}

/** The composer chrome, shared by the thread demos: a static message field
    with the recorder riding its inline-end — the shape every messaging app
    converged on. While the recorder is live the dead input steps out: a
    composer cannot pretend you are typing a message and recording one at
    the same time, and the strip owns the row it is measuring in. */
function ComposerRow({
  placeholder,
  recording,
  children
}: {
  placeholder: string;
  recording?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className='border-border bg-card flex items-center gap-2 rounded-xl border p-2'>
      {recording ? null : (
        <div dir='auto' className='text-muted-foreground min-w-0 flex-1 px-2 text-sm select-none'>
          {placeholder}
        </div>
      )}
      {children}
    </div>
  );
}

/** Committed notes land as real playable bubbles — the round trip in one frame. */
function useNoteThread() {
  const [notes, setNotes] = useState<
    Array<{ id: number; url: string; peaks: number[]; durationMs: number }>
  >([]);
  const nextId = useRef(0);
  const commit = (note: VoiceNoteCommit) => {
    nextId.current += 1;
    const id = nextId.current;
    setNotes((existing) => [
      ...existing,
      {
        id,
        url: URL.createObjectURL(note.blob),
        peaks: note.peaks,
        durationMs: note.durationMs
      }
    ]);
  };
  return { notes, commit };
}

/**
 * The canonical thing first: the whole instrument, end to end, driven by a
 * deterministic synthetic voice — no permission prompt, no hardware, the
 * exact production behavior. Hold the mic: the tape measures the voice in
 * --voice-ring ink, the timer counts recorded time, and release sends the
 * note into the thread above — where the bubble's waveform IS the shape you
 * just watched being measured, because both derive from the same samples.
 *
 * Slide toward the thread edge mid-hold and watch the strip drain while the
 * hint reddens — continuously, never a snap. Slide up to lock hands-free:
 * the pause control morphs between pause bars and the mic, the timer freezes
 * with the encoder, and Escape discards from anywhere.
 */
export function RecorderCanonical() {
  const stream = useSyntheticStream();
  const { notes, commit } = useNoteThread();
  const [live, setLive] = useState(false);
  return (
    <div className='w-full max-w-md space-y-4'>
      <div className='space-y-4'>
        {notes.map((note) => (
          <Message key={note.id} from='user'>
            <MessageAvatar name='You' />
            <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
            <MessageTimestamp status='delivered'>now</MessageTimestamp>
          </Message>
        ))}
        {notes.length === 0 && (
          <p className='text-muted-foreground text-sm italic'>
            Nothing sent yet — hold the mic button. The voice is synthetic; everything else is real.
          </p>
        )}
      </div>
      <ComposerRow placeholder='Message…' recording={live}>
        <VoiceNoteRecorder
          stream={stream}
          onCommit={commit}
          onStateChange={(state) => setLive(state !== 'idle')}
        />
      </ComposerRow>
      <p className='text-muted-foreground text-xs leading-5'>
        Hold to record, release to send. Slide toward the thread edge to cancel — the strip drains
        as the zone nears. Slide up to lock: pause freezes the timer AND the encoder, resume
        continues seamlessly. Keyboard: Enter starts a locked recording, Enter again sends, Escape
        discards. Notes under half a second die silently, exactly like the messaging apps.
      </p>
    </div>
  );
}

/**
 * The real input: your own microphone through the host-owned acquisition
 * boundary. The recorder never calls getUserMedia — pressing the mic with no
 * stream fires onStartRequested, and THIS demo's host code decides to start
 * acquisition there, inside the gesture.
 */
export function RecorderRealMic() {
  const [wantsMic, setWantsMic] = useState(false);
  const { stream, permission, error } = useMicrophoneStream({ active: wantsMic });
  const { notes, commit } = useNoteThread();
  const [live, setLive] = useState(false);

  // The distilled verdict, exactly the hand-off the component documents:
  // NotAllowedError is a denial, missing or busy hardware is unavailable,
  // no mediaDevices at all is unsupported. Anything else stays invisible —
  // the retry is the recovery.
  const captureBlocked =
    permission === 'unsupported'
      ? ('unsupported' as const)
      : permission === 'denied'
        ? error?.name === 'NotAllowedError'
          ? ('denied' as const)
          : ('unavailable' as const)
        : null;

  return (
    <div className='w-full max-w-md space-y-4'>
      <div className='space-y-4'>
        {notes.map((note) => (
          <Message key={note.id} from='user'>
            <MessageAvatar name='You' />
            <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
            <MessageTimestamp status='delivered'>now</MessageTimestamp>
          </Message>
        ))}
        {notes.length === 0 && (
          <p className='text-muted-foreground text-sm italic'>
            Nothing sent yet — hold the mic button and speak.
          </p>
        )}
      </div>
      <ComposerRow placeholder='Message…' recording={live}>
        <VoiceNoteRecorder
          stream={stream}
          captureBlocked={captureBlocked}
          onStartRequested={() => setWantsMic(true)}
          onCommit={commit}
          onStateChange={(state) => setLive(state !== 'idle')}
        />
      </ComposerRow>
      <p className='text-muted-foreground text-xs leading-5'>
        Deny the permission and watch: the spinner never lies — arming exits into the honest card,
        the mic face admits the blockage, and the recovery is written for the failure that actually
        happened. Grant it and press again: the retry is the press itself.
      </p>
    </div>
  );
}

/**
 * The boundary demo, slowed down: the mic button is pressed BEFORE any
 * stream exists. onStartRequested fires inside the gesture, the mic face
 * morphs to the spinner (a morph, not a swap), and when the permission
 * resolves the recording starts without re-pressing — because the press
 * never ended. Releasing early kills the pending start silently.
 */
export function RecorderArming() {
  const [wantsMic, setWantsMic] = useState(false);
  const { stream } = useMicrophoneStream({ active: wantsMic });
  const [log, setLog] = useState<string[]>([]);
  const say = (line: string) =>
    setLog((existing) => [...existing.slice(-4), `${new Date().toLocaleTimeString()} — ${line}`]);

  return (
    <div className='w-full max-w-md space-y-3'>
      <ComposerRow placeholder='Message…'>
        <VoiceNoteRecorder
          stream={stream}
          onStartRequested={() => {
            setWantsMic(true);
            say('onStartRequested — host begins acquisition inside the gesture');
          }}
          onCommit={(note) =>
            say(
              `committed ${(note.durationMs / 1000).toFixed(1)}s, ${note.peaks.length} peaks, ${note.mimeType}`
            )
          }
          onCancel={() => say('discarded')}
          onError={(error) => say(`error: ${error.message}`)}
        />
      </ComposerRow>
      <div className='text-muted-foreground min-h-20 space-y-0.5 font-mono text-[11px]' dir='ltr'>
        {log.length ? (
          log.map((line, index) => (
            <p key={index} className='m-0'>
              {line}
            </p>
          ))
        ) : (
          <p className='m-0 italic'>Event log — press the mic.</p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* The verdicts comparison                                                   */
/* ------------------------------------------------------------------------ */

/**
 * The states comparison: three verdicts, three honest compositions. One
 * composer, one verdict at a time — the cards float above the row they
 * belong to, so stacking three live instances would collapse them into
 * noise. The switcher is the comparison instrument: flip flavors and watch
 * the copy change because the recovery is different, while the mic face
 * admits the blockage the same way throughout. Capture never lies — each
 * card names the failure that actually happened, and pressing the mic is
 * always the retry.
 */
export function RecorderBlocked() {
  const [verdict, setVerdict] = useState<'denied' | 'unavailable' | 'unsupported'>('denied');
  return (
    <div className='w-full max-w-md space-y-3 pt-16'>
      <div className='flex items-center gap-1' role='group' aria-label='Verdict flavor'>
        {(
          [
            { id: 'denied' as const, label: 'denied', note: 'the browser said no' },
            { id: 'unavailable' as const, label: 'unavailable', note: 'nothing to capture from' },
            { id: 'unsupported' as const, label: 'unsupported', note: 'the platform cannot' }
          ] as const
        ).map(({ id, label }) => (
          <button
            key={id}
            type='button'
            aria-pressed={verdict === id}
            onClick={() => setVerdict(id)}
            className={cn(
              'rounded-full px-2.5 py-1 font-mono text-[10px] font-medium tracking-[0.12em] uppercase transition-colors duration-150',
              verdict === id
                ? 'bg-foreground text-background'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div className='border-border bg-card flex items-center gap-2 rounded-xl border p-2'>
        <div className='text-muted-foreground min-w-0 flex-1 px-2 text-sm select-none'>
          Message…
        </div>
        {/* key remounts per flavor: each verdict arrives as its own composed
            event, the way a fresh failure would — the card's entrance IS
            the machine admitting something new. */}
        <VoiceNoteRecorder key={verdict} stream={null} captureBlocked={verdict} />
      </div>
      <p className='text-muted-foreground text-xs leading-5'>
        Press the mic: the press itself is the retry — onStartRequested fires even against a known
        verdict, because access may have been fixed in the browser's settings since. Escape or the
        small × dismisses the card; the MicOff face stays honest for as long as the verdict does.
        The live version of this exact hand-off is the real-mic demo above.
      </p>
    </div>
  );
}

/**
 * RTL is not a mirror of the English demo — it is the composition the
 * library is built for. The cancel gesture reverses physically: slide
 * RIGHT, toward the thread edge the inline-start lives on in RTL. The tape
 * still streams right-to-left-physically in every locale (media time is
 * physical), the timer digits run Latin, and the send glyph mirrors because
 * "forward" in a conversation IS a direction.
 */
export function RecorderRtl() {
  const stream = useSyntheticStream();
  const { notes, commit } = useNoteThread();
  const [live, setLive] = useState(false);
  return (
    <div dir='rtl' className='w-full max-w-md space-y-4'>
      <div className='space-y-4'>
        {notes.map((note) => (
          <Message key={note.id} from='user'>
            <MessageAvatar name='أنت' />
            <VoiceNoteBubble src={note.url} peaks={note.peaks} durationMs={note.durationMs} />
            <MessageTimestamp status='delivered'>الآن</MessageTimestamp>
          </Message>
        ))}
        {notes.length === 0 && (
          <p className='text-muted-foreground text-sm italic'>
            لا شيء بعد — اضغط مطولًا على زر الميكروفون.
          </p>
        )}
      </div>
      <div className='border-border bg-card flex items-center gap-2 rounded-xl border p-2'>
        {live ? null : (
          <div dir='auto' className='text-muted-foreground min-w-0 flex-1 px-2 text-sm select-none'>
            رسالة…
          </div>
        )}
        <VoiceNoteRecorder
          stream={stream}
          onCommit={commit}
          onStateChange={(state) => setLive(state !== 'idle')}
          labels={{
            record: 'سجّل رسالة صوتية',
            arming: 'جارٍ تشغيل الميكروفون',
            recording: 'جارٍ التسجيل — أفلت للإرسال',
            processing: 'جارٍ إنهاء الرسالة الصوتية',
            slideToCancel: 'اسحب للإلغاء',
            slideToLock: 'اسحب للأعلى للتثبيت',
            discard: 'تجاهل الرسالة الصوتية',
            pause: 'إيقاف التسجيل مؤقتًا',
            resume: 'استئناف التسجيل',
            send: 'أرسل الرسالة الصوتية',
            announcementRecording: 'جارٍ التسجيل',
            announcementPaused: 'تم إيقاف التسجيل مؤقتًا',
            announcementResumed: 'تم استئناف التسجيل',
            announcementSent: 'تم إرسال الرسالة الصوتية',
            announcementDiscarded: 'تم تجاهل التسجيل'
          }}
        />
      </div>
      <p className='text-muted-foreground text-xs leading-5'>
        اسحب نحو حافة المحادثة للإلغاء — الاتجاه يتبع اللغة، والزمن لا ينعكس أبدًا.
      </p>
    </div>
  );
}
