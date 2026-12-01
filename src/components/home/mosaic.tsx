'use client';

import type { ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';

import { cn } from '@/lib/utils';
import { OrbCardDemo } from '@/components/home/orb-card-demo';

/**
 * Every demo on the mosaic is its own dynamic boundary, exactly like the
 * component pages: the home wall is live content (SSR stays on, chunks are
 * preloaded for this route), but the example modules must never enter the
 * static module graph — a single static import edge is what used to merge
 * all 21 modules into the app-wide shared chunks every route paid for.
 * Keeping every edge dynamic confines each module's bytes to the routes
 * that actually mount it. The import() specifier must sit syntactically
 * inside dynamic() for Next's preload matching.
 */
const BarVisualizerStates = dynamic(() =>
  import('@/registry/examples/bar-visualizer').then((mod) => mod.BarVisualizerStates)
);
const WaveformInteractive = dynamic(() =>
  import('@/registry/examples/waveform').then((mod) => mod.WaveformInteractive)
);
const LiveWaveformProcessing = dynamic(() =>
  import('@/registry/examples/live-waveform').then((mod) => mod.LiveWaveformProcessing)
);
const MatrixTheming = dynamic(() =>
  import('@/registry/examples/matrix').then((mod) => mod.MatrixTheming)
);
const VoicePickerGrid = dynamic(() =>
  import('@/registry/examples/voice-picker').then((mod) => mod.VoicePickerGrid)
);
const ShimmeringTextPhrases = dynamic(() =>
  import('@/registry/examples/shimmering-text').then((mod) => mod.ShimmeringTextPhrases)
);
const TranscriptPlayback = dynamic(() =>
  import('@/registry/examples/transcript-viewer').then((mod) => mod.TranscriptPlayback)
);
const SpeechInputBasic = dynamic(() =>
  import('@/registry/examples/speech-input').then((mod) => mod.SpeechInputBasic)
);
const ConversationStreaming = dynamic(() =>
  import('@/registry/examples/conversation').then((mod) => mod.ConversationStreaming)
);
const ConversationBarStates = dynamic(() =>
  import('@/registry/examples/conversation-bar').then((mod) => mod.ConversationBarStates)
);
const AudioPlayerTransport = dynamic(() =>
  import('@/registry/examples/audio-player').then((mod) => mod.AudioPlayerTransport)
);
const ArabiziFlipInteractive = dynamic(() =>
  import('@/registry/examples/arabizi-flip').then((mod) => mod.ArabiziFlipInteractive)
);
const EmotionEditorPrefilled = dynamic(() =>
  import('@/registry/examples/emotion-tag-editor').then((mod) => mod.EmotionEditorPrefilled)
);
const SubtitlesVideo = dynamic(() =>
  import('@/registry/examples/subtitles-preview').then((mod) => mod.SubtitlesVideo)
);
const MessageThread = dynamic(() =>
  import('@/registry/examples/message').then((mod) => mod.MessageThread)
);
const ResponseStreaming = dynamic(() =>
  import('@/registry/examples/response').then((mod) => mod.ResponseStreaming)
);
const VoiceButtonStates = dynamic(() =>
  import('@/registry/examples/voice-button').then((mod) => mod.VoiceButtonStates)
);

/** One framed cell of the mosaic: hairline shell, named header, live demo. */
function MosaicCard({
  name,
  slug,
  children,
  className
}: {
  name: string;
  slug: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cn('border-border bg-background group flex flex-col border', className)}>
      <figcaption className='border-border flex h-10 items-center justify-between gap-3 border-b px-3'>
        <span className='text-[13px] font-medium'>{name}</span>
        <Link
          href={`/${slug}`}
          aria-label={`Open the ${name} documentation`}
          className='text-muted-foreground/50 hover:text-foreground focus-visible:ring-ring/50 flex items-center p-1 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
        >
          <ArrowUpRight
            aria-hidden='true'
            className='size-3.5 opacity-40 transition-opacity duration-150 group-hover:opacity-100'
          />
        </Link>
      </figcaption>
      <div className='flex flex-1 flex-col items-center justify-center overflow-x-clip p-4 sm:p-5'>
        {children}
      </div>
    </figure>
  );
}

/** A full-width band card, for demos that need room to breathe. */
function BandCard({
  name,
  slug,
  children,
  bleed = false
}: {
  name: string;
  slug: string;
  children: ReactNode;
  bleed?: boolean;
}) {
  return (
    <figure className='border-border bg-background group flex flex-col border'>
      <figcaption className='border-border flex h-10 items-center justify-between gap-3 border-b px-3 sm:px-5'>
        <span className='text-[13px] font-medium'>{name}</span>
        <Link
          href={`/${slug}`}
          aria-label={`Open the ${name} documentation`}
          className='text-muted-foreground/50 hover:text-foreground focus-visible:ring-ring/50 flex items-center p-1 transition-colors duration-150 focus-visible:ring-3 focus-visible:outline-none'
        >
          <ArrowUpRight
            aria-hidden='true'
            className='size-3.5 opacity-40 transition-opacity duration-150 group-hover:opacity-100'
          />
        </Link>
      </figcaption>
      <div className={cn('overflow-x-clip', !bleed && 'flex justify-center p-4 sm:p-6')}>
        {children}
      </div>
    </figure>
  );
}

/**
 * The mosaic: the whole library, live, in one view. Vertical rhythm is the
 * editorial move — a full-width band (the transcript, then the subtitles)
 * framing column groups of mixed-height cards, print-spread style. At md
 * the columns merge into two streams; on phones it becomes one quiet feed.
 */
export function Mosaic() {
  return (
    <div className='flex flex-col gap-4 sm:gap-5'>
      {/* Band one: the crown jewel. */}
      <BandCard name='Transcript Viewer' slug='transcript-viewer'>
        <TranscriptPlayback />
      </BandCard>

      <div className='flex flex-wrap gap-4 sm:gap-5'>
        <div className='flex min-w-0 flex-1 basis-72 flex-col gap-4 max-lg:order-1 sm:gap-5'>
          <MosaicCard name='Orb' slug='orb'>
            <OrbCardDemo />
          </MosaicCard>
          <MosaicCard name='Speech Input' slug='speech-input'>
            <SpeechInputBasic />
          </MosaicCard>
          <MosaicCard name='Voice Picker' slug='voice-picker'>
            <VoicePickerGrid />
          </MosaicCard>
          <MosaicCard name='Emotion Tag Editor' slug='emotion-tag-editor'>
            <EmotionEditorPrefilled />
          </MosaicCard>
          <MosaicCard name='Arabizi Flip' slug='arabizi-flip'>
            <ArabiziFlipInteractive />
          </MosaicCard>
        </div>

        <div className='flex min-w-0 flex-1 basis-72 flex-col gap-4 max-lg:order-3 sm:gap-5 lg:order-2'>
          <MosaicCard name='Waveform' slug='waveform'>
            <WaveformInteractive />
          </MosaicCard>
          <MosaicCard name='Live Waveform' slug='live-waveform'>
            <LiveWaveformProcessing />
          </MosaicCard>
          <MosaicCard name='Matrix' slug='matrix'>
            <MatrixTheming />
          </MosaicCard>
          <MosaicCard name='Shimmering Text' slug='shimmering-text'>
            <ShimmeringTextPhrases />
          </MosaicCard>
          <MosaicCard name='Voice Button' slug='voice-button'>
            <VoiceButtonStates />
          </MosaicCard>
          <MosaicCard name='Bar Visualizer' slug='bar-visualizer'>
            <BarVisualizerStates />
          </MosaicCard>
        </div>

        <div className='flex min-w-0 flex-1 basis-72 flex-col gap-4 max-lg:order-2 sm:gap-5 lg:order-3'>
          <MosaicCard name='Conversation' slug='conversation'>
            <ConversationStreaming />
          </MosaicCard>
          <MosaicCard name='Conversation Bar' slug='conversation-bar'>
            <ConversationBarStates />
          </MosaicCard>
          <MosaicCard name='Audio Player' slug='audio-player'>
            <AudioPlayerTransport />
          </MosaicCard>
          <MosaicCard name='Message' slug='message'>
            <MessageThread />
          </MosaicCard>
          <MosaicCard name='Response' slug='response'>
            <ResponseStreaming />
          </MosaicCard>
        </div>
      </div>

      {/* Band two: karaoke over media. The caption surface lives in the
          video itself, so the frame bleeds edge to edge. */}
      <BandCard name='Subtitles Preview' slug='subtitles-preview' bleed>
        <div className='p-4 sm:p-6'>
          <SubtitlesVideo />
        </div>
      </BandCard>
    </div>
  );
}
