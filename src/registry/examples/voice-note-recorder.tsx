'use client';

import { useRef, useState } from 'react';

import { VoiceNoteRecorder, type VoiceNoteCommit } from '@/components/ui/voice-note-recorder';
import { VoiceNoteBubble } from '@/components/ui/voice-note-bubble';
import { Message, MessageAvatar, MessageTimestamp } from '@/components/ui/message';
import { useMicrophoneStream } from '@/hooks/use-audio-analyser';

export const demoMeta = [
  {
    id: 'real-mic',
    title: 'Real microphone: hold, slide, lock, send',
    component: 'RecorderRealMic'
  },
  {
    id: 'arming',
    title: 'The arming protocol: press before permission',
    component: 'RecorderArming'
  }
];

/**
 * The full round trip: the host owns acquisition (useMicrophoneStream, armed
 * on first press through onStartRequested), the recorder owns everything
 * downstream. Committed notes land in the thread above as real playable
 * bubbles — the peaks the meter measured are the waveform you see, so the
 * rendering can never disagree with what the meter showed.
 */
export function RecorderRealMic() {
  const [wantsMic, setWantsMic] = useState(false);
  const { stream, permission } = useMicrophoneStream({ active: wantsMic });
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
      <div className='border-border bg-card flex items-center rounded-xl border p-2'>
        <div className='text-muted-foreground flex-1 px-2 text-sm select-none'>Message…</div>
        <VoiceNoteRecorder
          stream={stream}
          onStartRequested={() => setWantsMic(true)}
          onCommit={commit}
        />
      </div>
      <p className='text-muted-foreground text-xs'>
        {permission === 'denied'
          ? 'Microphone denied — the recorder stays honest: no stream, no fake recording surface.'
          : 'Hold to record, release to send. Slide toward the thread edge to cancel — watch the hint redden. Slide up to lock hands-free. Keyboard: Enter starts a locked recording, Enter again sends, Escape cancels. Notes under half a second discard silently.'}
      </p>
    </div>
  );
}

/**
 * The boundary demo, slowed down: the mic button is pressed BEFORE any
 * stream exists. onStartRequested fires inside the gesture, the strip arms
 * (spinner), and when the permission resolves the recording starts without
 * re-pressing — because the press never ended. Releasing early kills the
 * pending start silently.
 */
export function RecorderArming() {
  const [wantsMic, setWantsMic] = useState(false);
  const { stream } = useMicrophoneStream({ active: wantsMic });
  const [log, setLog] = useState<string[]>([]);
  const say = (line: string) =>
    setLog((existing) => [...existing.slice(-4), `${new Date().toLocaleTimeString()} — ${line}`]);

  return (
    <div className='w-full max-w-md space-y-3'>
      <div className='border-border bg-card flex items-center rounded-xl border p-2'>
        <div className='text-muted-foreground flex-1 px-2 text-sm select-none'>Message…</div>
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
      </div>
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
