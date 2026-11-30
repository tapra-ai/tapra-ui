/**
 * The demo manifest: component slug → example module. The docs page renders
 * each demo inside a PreviewFrame (LTR/RTL + light/dark toggles), in the
 * order declared by the module's demoMeta.
 *
 * Example modules live outside the shipped registry — they are docs-only
 * and must never be referenced by registry source.
 */
import type { ComponentType } from 'react';

import * as waveformDemos from '@/registry/examples/waveform';
import * as liveWaveformDemos from '@/registry/examples/live-waveform';
import * as barVisualizerDemos from '@/registry/examples/bar-visualizer';
import * as matrixDemos from '@/registry/examples/matrix';
import * as orbDemos from '@/registry/examples/orb';
import * as scrubBarDemos from '@/registry/examples/scrub-bar';
import * as audioPlayerDemos from '@/registry/examples/audio-player';
import * as transcriptViewerDemos from '@/registry/examples/transcript-viewer';
import * as subtitlesPreviewDemos from '@/registry/examples/subtitles-preview';
import * as arabiziFlipDemos from '@/registry/examples/arabizi-flip';
import * as emotionTagEditorDemos from '@/registry/examples/emotion-tag-editor';
import * as voiceCallDemos from '@/registry/examples/voice-call';
import * as messageDemos from '@/registry/examples/message';
import * as conversationDemos from '@/registry/examples/conversation';
import * as conversationBarDemos from '@/registry/examples/conversation-bar';
import * as shimmeringTextDemos from '@/registry/examples/shimmering-text';
import * as voiceButtonDemos from '@/registry/examples/voice-button';
import * as responseDemos from '@/registry/examples/response';
import * as speechInputDemos from '@/registry/examples/speech-input';
import * as micSelectorDemos from '@/registry/examples/mic-selector';
import * as voicePickerDemos from '@/registry/examples/voice-picker';

interface DemoModule {
  demoMeta: Array<{ id: string; title: string; component: string }>;
  [key: string]: unknown;
}

export interface Demo {
  id: string;
  title: string;
  Component: ComponentType;
}

function resolve(demoModule: DemoModule): Demo[] {
  return demoModule.demoMeta
    .map((meta) => {
      const Component = demoModule[meta.component];
      if (typeof Component !== 'function') return null;
      return { id: meta.id, title: meta.title, Component: Component as ComponentType };
    })
    .filter((demo): demo is Demo => demo !== null);
}

const MODULES: Record<string, DemoModule> = {
  waveform: waveformDemos as DemoModule,
  'live-waveform': liveWaveformDemos as DemoModule,
  'bar-visualizer': barVisualizerDemos as DemoModule,
  matrix: matrixDemos as DemoModule,
  orb: orbDemos as DemoModule,
  'scrub-bar': scrubBarDemos as DemoModule,
  'audio-player': audioPlayerDemos as DemoModule,
  'transcript-viewer': transcriptViewerDemos as DemoModule,
  'subtitles-preview': subtitlesPreviewDemos as DemoModule,
  'arabizi-flip': arabiziFlipDemos as DemoModule,
  'emotion-tag-editor': emotionTagEditorDemos as DemoModule,
  'voice-call': voiceCallDemos as DemoModule,
  message: messageDemos as DemoModule,
  conversation: conversationDemos as DemoModule,
  'conversation-bar': conversationBarDemos as DemoModule,
  'shimmering-text': shimmeringTextDemos as DemoModule,
  'voice-button': voiceButtonDemos as DemoModule,
  response: responseDemos as DemoModule,
  'speech-input': speechInputDemos as DemoModule,
  'mic-selector': micSelectorDemos as DemoModule,
  'voice-picker': voicePickerDemos as DemoModule
};

export function demosFor(slug: string): Demo[] {
  const demoModule = MODULES[slug];
  return demoModule ? resolve(demoModule) : [];
}
