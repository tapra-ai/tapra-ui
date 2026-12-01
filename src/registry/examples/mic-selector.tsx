'use client';

import { useEffect, useRef, useState } from 'react';

import { MicSelector } from '@/components/ui/mic-selector';

export const demoMeta = [
  { id: 'live', title: 'Live enumeration with metering', component: 'MicSelectorLive' },
  { id: 'localized', title: 'Localized labels', component: 'MicSelectorLocalized' },
  {
    id: 'simulation',
    title: 'Simulated devices and permission states',
    component: 'MicSelectorSimulation'
  }
];

/**
 * Real devices, real metering. The interesting behavior is in the permission
 * lifecycle: before access is granted, browsers enumerate devices with EMPTY
 * labels — so the first time the dropdown opens, the picker performs the
 * unlock dance (one getUserMedia, tracks stopped immediately, re-enumeration)
 * and real names appear. Speak with the dropdown open: the header meter shows
 * the selected mic's level — that is how you tell three identical
 * "Microphone 1" entries apart. The meter is raw on purpose: processing is
 * off, so a quiet webcam mic and a hot headset read differently.
 */
export function MicSelectorLive() {
  const [deviceId, setDeviceId] = useState('default');

  return (
    <div className='w-full max-w-md space-y-3'>
      <MicSelector value={deviceId} onValueChange={setDeviceId} />
      <p className='text-muted-foreground text-xs leading-5'>
        Selected deviceId:{' '}
        <code dir='ltr' className='text-[11px]'>
          {deviceId}
        </code>
      </p>
      <p className='text-muted-foreground text-xs leading-5'>
        Deny permission and the control degrades into recovery instructions instead of throwing; run
        in an insecure context and it says so. The value normalizes across browsers: the empty
        string and Chromium&apos;s synthetic &quot;default&quot; alias are the same canonical entry.
        Vendor noise — hex ids like (046d:0a45), ® marks, &quot;Default -&quot; role prefixes — is
        stripped from labels; meaningful parentheticals like (Built-in) survive.
      </p>
    </div>
  );
}

/**
 * Every user-facing string is a prop: here the picker speaks French, including
 * the denied-state recovery flow and the numbered fallback for devices whose
 * labels are still locked.
 */
export function MicSelectorLocalized() {
  return (
    <div className='w-full max-w-md'>
      <MicSelector
        defaultValue='default'
        labels={{
          trigger: 'Choisir le microphone',
          loading: 'Microphone…',
          systemDefault: 'Microphone par défaut',
          noMicrophone: 'Aucun microphone',
          unsupported: 'Microphone indisponible',
          emptyHint:
            'Aucun microphone détecté — connectez-en un et il apparaît ici automatiquement.',
          unsupportedHint:
            'Le microphone nécessite un contexte sécurisé (HTTPS) et un navigateur compatible.',
          systemGroup: 'Système',
          inputsGroup: 'Entrées',
          meter: 'Niveau d’entrée',
          permissionDenied: 'Accès au microphone bloqué',
          permissionDeniedHint:
            'Réactivez l’accès au microphone dans les paramètres du site, puis réessayez.',
          tryAgain: 'Réessayer',
          labelsLockedHint: 'Les noms des appareils apparaissent une fois l’accès autorisé.',
          meterSignal: 'Audio reçu',
          meterSilent: 'Aucun signal',
          unnamedDevice: (index) => `Microphone ${index}`
        }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* Deterministic hardware simulation                                         */
/* ------------------------------------------------------------------------ */

/**
 * Docs cannot assume the viewer owns three microphones — or any. This lab
 * patches navigator.mediaDevices (instance-level shadows, restored exactly)
 * so every viewer sees the SAME device zoo: realistic Windows-style noisy
 * labels, a bidi Arabic/French earbud name, one duplicated physical input
 * (same groupId + label — watch it collapse), and per-device loudness
 * profiles so the meter visibly prefers the right mic. Streams are silent
 * oscillators: the meter moves without a prompt and without a hot mic.
 *
 * The patch is process-wide while active — the banner says so, and 'Real
 * devices' restores passthrough without unmounting.
 */

type SimScenario = 'real' | 'unlock' | 'denied' | 'empty' | 'unsupported' | 'hotplug';

interface SimDevice {
  id: string;
  groupId: string;
  /** The raw post-permission label — vendor noise included on purpose. */
  noisyLabel: string;
  /** Loudness profile of the synthetic stream. */
  kind: 'quiet' | 'normal' | 'hot';
}

const SIM_DEVICES: SimDevice[] = [
  {
    id: 'default',
    groupId: 'sim-group-internal',
    noisyLabel: 'Default - MacBook Pro Microphone',
    kind: 'normal'
  },
  {
    id: 'sim-internal',
    groupId: 'sim-group-internal',
    noisyLabel: 'MacBook Pro Microphone (Built-in)',
    kind: 'quiet'
  },
  {
    id: 'sim-usb',
    groupId: 'sim-group-usb',
    noisyLabel: 'Microphone (Realtek(R) Audio) (10ec:0295)',
    kind: 'hot'
  },
  {
    // Same groupId AND same cleaned label as sim-usb: a duplicate exposure of
    // one physical input — the picker collapses it.
    id: 'sim-usb-alias',
    groupId: 'sim-group-usb',
    noisyLabel: 'Microphone (Realtek(R) Audio) (10ec:0295)',
    kind: 'hot'
  },
  {
    id: 'sim-earbuds',
    groupId: 'sim-group-earbuds',
    noisyLabel: 'Sons Earbuds ميكروفون mains libres (1538:0a1b)',
    kind: 'normal'
  }
];

interface SimState {
  scenario: SimScenario;
  granted: boolean;
  devices: SimDevice[];
}

function initialSimState(scenario: SimScenario): SimState {
  return {
    scenario,
    granted: scenario === 'hotplug',
    devices:
      scenario === 'empty' || scenario === 'unsupported'
        ? []
        : scenario === 'hotplug'
          ? SIM_DEVICES.filter((device) => device.id !== 'sim-earbuds')
          : SIM_DEVICES
  };
}

/** A silent but meter-moving stream: sawtooth syllables through a gain envelope. */
function makeSyntheticStream(kind: SimDevice['kind']): MediaStream {
  const context = new AudioContext();
  if (context.state === 'suspended') void context.resume().catch(() => undefined);
  const oscillator = context.createOscillator();
  oscillator.type = 'sawtooth';
  oscillator.frequency.value = kind === 'hot' ? 210 : 130;

  const gain = context.createGain();
  const base = kind === 'quiet' ? 0.012 : kind === 'hot' ? 0.38 : 0.1;
  const start = context.currentTime;
  // Speech-ish syllable pattern: loud-soft-soft-rest, every 280 ms. Ten
  // minutes of envelope so a stream forgotten open never goes quiet.
  for (let step = 0; step < 2048; step += 1) {
    const syllable = step % 4 === 3 ? 0.12 : step % 2 === 0 ? 1 : 0.5;
    gain.gain.setTargetAtTime(base * syllable, start + step * 0.28, 0.05);
  }

  const noise = context.createBufferSource();
  const noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  for (let index = 0; index < samples.length; index += 1) {
    samples[index] = (Math.random() * 2 - 1) * 0.02;
  }
  noise.buffer = noiseBuffer;
  noise.loop = true;
  const noiseGain = context.createGain();
  noiseGain.gain.value = kind === 'quiet' ? 0.5 : 0.15;

  const destination = context.createMediaStreamDestination();
  oscillator.connect(gain);
  gain.connect(destination);
  noise.connect(noiseGain);
  noiseGain.connect(destination);
  oscillator.start();
  noise.start();

  const stream = destination.stream;
  for (const track of stream.getTracks()) {
    const originalStop = track.stop.bind(track);
    // The picker's unlock dance stops the throwaway stream's tracks — hooking
    // stop is the correct teardown for the synthetic graph: the AudioContext
    // dies exactly when its last consumer does.
    track.stop = () => {
      originalStop();
      void context.close().catch(() => undefined);
    };
  }
  return stream;
}

function deviceIdConstraint(constraints: MediaStreamConstraints | undefined): string | null {
  const audio = constraints?.audio;
  if (!audio || typeof audio === 'boolean') return null;
  const raw = audio.deviceId;
  if (!raw) return null;
  if (typeof raw === 'string') return raw;
  if ('exact' in raw && typeof raw.exact === 'string') return raw.exact;
  if ('ideal' in raw && typeof raw.ideal === 'string') return raw.ideal;
  return null;
}

const SCENARIOS: Array<{ id: SimScenario; label: string; hint: string }> = [
  { id: 'real', label: 'Real devices', hint: 'Simulation off — passthrough to your hardware.' },
  {
    id: 'unlock',
    label: 'Locked labels',
    hint: 'Pre-permission enumeration: labels are empty, fallbacks are numbered. Open the picker — the unlock dance runs and names appear.'
  },
  {
    id: 'denied',
    label: 'Access denied',
    hint: 'getUserMedia rejects with NotAllowedError: the popup becomes recovery instructions with a retry, never a dead end.'
  },
  {
    id: 'empty',
    label: 'No microphones',
    hint: 'Zero inputs enumerated: the trigger says so, and the popup explains instead of disabling into silence.'
  },
  {
    id: 'unsupported',
    label: 'Unsupported context',
    hint: 'As if enumerateDevices did not exist (insecure origin): disabled, honest copy, no throw.'
  },
  {
    id: 'hotplug',
    label: 'Hotplug',
    hint: 'Granted and named. Plug or unplug the earbuds — devicechange re-lists live; unplugging the SELECTED device falls back to the system default.'
  }
];

export function MicSelectorSimulation() {
  // Default 'real': passthrough is zero-impact — the live demo above keeps
  // its own hardware until the viewer opts into a scenario.
  const [scenario, setScenario] = useState<SimScenario>('real');
  const [deviceId, setDeviceId] = useState('default');
  const [earbudsPlugged, setEarbudsPlugged] = useState(false);
  const simRef = useRef<SimState>(initialSimState('real'));
  const permissionListenersRef = useRef(new Set<() => void>());
  const realMediaDevicesRef = useRef<MediaDevices | null>(null);

  const notifyDeviceChange = () => {
    // During the 'unsupported' scenario navigator.mediaDevices reads as
    // undefined — but the picker's listeners live on the real object, so the
    // event must reach it either way.
    const target = navigator.mediaDevices ?? realMediaDevicesRef.current;
    target?.dispatchEvent?.(new Event('devicechange'));
    for (const listener of permissionListenersRef.current) listener();
  };

  // The patch: instance-level shadows over navigator.mediaDevices and
  // navigator.permissions, installed once and restored exactly on unmount.
  // Instance shadows (not prototype surgery) mean the real implementations
  // are one `delete` away at all times.
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    if (typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
    if (typeof navigator.mediaDevices.getUserMedia !== 'function') return;
    const realMediaDevices = navigator.mediaDevices;
    realMediaDevicesRef.current = realMediaDevices;
    const mediaDevices = realMediaDevices as unknown as Record<string, unknown>;
    const originalEnumerate = realMediaDevices.enumerateDevices.bind(realMediaDevices);
    const originalGetUserMedia = realMediaDevices.getUserMedia.bind(realMediaDevices);

    const fakeEnumerate = async (): Promise<MediaDeviceInfo[]> => {
      const sim = simRef.current;
      if (sim.scenario === 'real' || sim.scenario === 'unsupported') {
        return originalEnumerate();
      }
      return sim.devices.map((device) => {
        // Chrome-like locking: ids stable, labels empty pre-permission.
        const label = sim.granted ? device.noisyLabel : '';
        return {
          deviceId: device.id,
          kind: 'audioinput',
          label,
          groupId: device.groupId,
          toJSON: () => ({
            deviceId: device.id,
            kind: 'audioinput',
            label,
            groupId: device.groupId
          })
        } as MediaDeviceInfo;
      });
    };

    const fakeGetUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
      const sim = simRef.current;
      if (sim.scenario === 'real' || sim.scenario === 'unsupported') {
        return originalGetUserMedia(constraints);
      }
      if (sim.scenario === 'denied') {
        throw new DOMException('Permission denied by user', 'NotAllowedError');
      }
      if (!sim.devices.length) {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      const requested = deviceIdConstraint(constraints);
      const spec =
        (requested ? sim.devices.find((device) => device.id === requested) : undefined) ??
        sim.devices.find((device) => device.id === 'default') ??
        sim.devices[0];
      if (!spec) {
        throw new DOMException('Requested device not found', 'NotFoundError');
      }
      // The unlock dance works by side effect: ANY successful capture flips
      // the permission bit, and labels unlock on the next enumeration.
      if (!sim.granted) {
        sim.granted = true;
        queueMicrotask(notifyDeviceChange);
      }
      return makeSyntheticStream(spec.kind);
    };

    mediaDevices['enumerateDevices'] = fakeEnumerate;
    mediaDevices['getUserMedia'] = fakeGetUserMedia;
    const permissionListeners = permissionListenersRef.current;

    // 'unsupported' means mediaDevices itself is absent — the honest way to
    // fake that is a navigator-level shadow property, since the real one
    // lives on the prototype. Failure (a hardened browser) degrades the
    // scenario to 'empty', which is close enough for docs.
    let mediaDevicesShadowed = false;
    try {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        get: () => {
          const sim = simRef.current;
          if (sim.scenario === 'unsupported') return undefined;
          return realMediaDevices;
        }
      });
      mediaDevicesShadowed = true;
    } catch {
      // degrade silently: the scenario falls back to whatever real support is
    }

    // Permission query shadow: the demo's denied/prompt/granted truth must be
    // independent of the viewer's real site permission, or the states are not
    // deterministic.
    const permissions = (typeof navigator.permissions === 'object'
      ? navigator.permissions
      : undefined) as unknown as Record<string, unknown> | undefined;
    const originalQuery =
      typeof navigator.permissions?.query === 'function'
        ? navigator.permissions.query.bind(navigator.permissions)
        : undefined;
    const fakeQuery = async (descriptor: PermissionDescriptor): Promise<PermissionStatus> => {
      const sim = simRef.current;
      if (descriptor.name !== 'microphone' || sim.scenario === 'real') {
        if (originalQuery) return originalQuery(descriptor);
      }
      const listeners = permissionListenersRef.current;
      // state is a live getter: the real PermissionStatus mutates when the OS
      // permission flips, and the picker's change handler re-reads it — a
      // snapshot frozen at query time would strand the watch on 'prompt'.
      return {
        get state(): PermissionState {
          const live = simRef.current;
          return live.scenario === 'denied' ? 'denied' : live.granted ? 'granted' : 'prompt';
        },
        name: descriptor.name,
        onchange: null,
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
        dispatchEvent: () => true
      } as unknown as PermissionStatus;
    };
    if (permissions && originalQuery) permissions['query'] = fakeQuery;

    return () => {
      delete mediaDevices['enumerateDevices'];
      delete mediaDevices['getUserMedia'];
      if (permissions && originalQuery) delete permissions['query'];
      if (mediaDevicesShadowed) {
        try {
          delete (navigator as unknown as Record<string, unknown>)['mediaDevices'];
        } catch {
          // nothing to do — the shadow dies with the page either way
        }
      }
      realMediaDevicesRef.current = null;
      permissionListeners.clear();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, []);

  // Scenario switching rewrites the simulation and broadcasts the change the
  // same way the OS would: a devicechange (plus permission re-query).
  const applyScenario = (next: SimScenario) => {
    simRef.current = initialSimState(next);
    setScenario(next);
    setEarbudsPlugged(false);
    notifyDeviceChange();
  };

  const toggleEarbuds = () => {
    const sim = simRef.current;
    const earbuds = SIM_DEVICES.find((device) => device.id === 'sim-earbuds');
    if (!earbuds) return;
    if (earbudsPlugged) {
      sim.devices = sim.devices.filter((device) => device.id !== 'sim-earbuds');
    } else if (!sim.devices.some((device) => device.id === 'sim-earbuds')) {
      sim.devices = [...sim.devices, earbuds];
    }
    setEarbudsPlugged(!earbudsPlugged);
    notifyDeviceChange();
  };

  const active = SCENARIOS.find((entry) => entry.id === scenario);

  return (
    <div className='w-full max-w-md space-y-3'>
      <div className='flex flex-wrap gap-1.5' role='group' aria-label='Simulation scenario'>
        {SCENARIOS.map((entry) => (
          <button
            key={entry.id}
            type='button'
            aria-pressed={scenario === entry.id}
            onClick={() => applyScenario(entry.id)}
            className={
              scenario === entry.id
                ? 'bg-primary text-primary-foreground rounded-none px-2.5 py-1 text-xs font-medium transition-colors'
                : 'bg-muted text-muted-foreground hover:text-foreground rounded-none px-2.5 py-1 text-xs font-medium transition-colors'
            }
          >
            {entry.label}
          </button>
        ))}
      </div>
      {scenario === 'hotplug' && (
        <button
          type='button'
          onClick={toggleEarbuds}
          className='bg-muted text-muted-foreground hover:text-foreground rounded-none px-2.5 py-1 text-xs font-medium transition-colors'
        >
          {earbudsPlugged ? '🔌 Unplug the earbuds' : '🎧 Plug in the earbuds'}
        </button>
      )}
      <MicSelector value={deviceId} onValueChange={setDeviceId} />
      <p className='text-muted-foreground text-xs leading-5'>
        Selected deviceId:{' '}
        <code dir='ltr' className='text-[11px]'>
          {deviceId}
        </code>
      </p>
      {scenario !== 'real' && (
        <p className='border-border bg-muted/50 text-muted-foreground m-0 rounded-none border px-2 py-1.5 text-xs leading-5'>
          Simulation active — mediaDevices is patched page-wide; the live demo above is affected
          until you switch back to Real devices. Streams are silent oscillators: the meter moves
          with no prompt and no hot mic. Each device has its own loudness, so switching mics while
          the meter runs visibly changes the level.
        </p>
      )}
      <p className='text-muted-foreground text-xs leading-5'>{active?.hint}</p>
    </div>
  );
}
