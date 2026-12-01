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
 * (same groupId + label — watch it collapse), one pair of identical-label
 * headsets (distinct groupIds — watch the occurrence suffixes), one driver
 * that reports an empty label even when granted, one pathologically long
 * device name, and per-device loudness profiles so the meter visibly
 * prefers the right mic. Streams are silent oscillators: the meter moves
 * without a prompt and without a hot mic.
 *
 * The patch is process-wide while active — the banner says so, and 'Real
 * devices' restores passthrough without unmounting.
 */

type SimScenario = 'real' | 'unlock' | 'firefox' | 'denied' | 'empty' | 'unsupported' | 'hotplug';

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
  },
  {
    // Two identical headsets: distinct hardware, identical cleaned label —
    // the picker's occurrence suffixes are the only way to tell them apart
    // before speaking.
    id: 'sim-headset-a',
    groupId: 'sim-group-headset-a',
    noisyLabel: 'Microphone (Jabra EVOLVE 20) (0b0e:0301)',
    kind: 'normal'
  },
  {
    id: 'sim-headset-b',
    groupId: 'sim-group-headset-b',
    noisyLabel: 'Microphone (Jabra EVOLVE 20) (0b0e:0301)',
    kind: 'quiet'
  },
  {
    // A virtual driver that reports NO label even once permission is
    // granted — the numbered fallback is its permanent name.
    id: 'sim-cable',
    groupId: 'sim-group-cable',
    noisyLabel: '',
    kind: 'normal'
  },
  {
    id: 'sim-long',
    groupId: 'sim-group-long',
    noisyLabel:
      'Microphone Array (Synaptics SmartAudio HD with Voice Isolation Technology, Second Generation USB-C Conference Speakerphone) (06cb:5207)',
    kind: 'normal'
  }
];

interface SimState {
  scenario: SimScenario;
  granted: boolean;
  devices: SimDevice[];
  /** Firefox models a prompt DISMISSAL, not a denial: the first burst of
      captures rejects together (browsers merge concurrent requests into one
      prompt), and captures after the dismissal window — the retry's prompt —
      succeed. */
  firefoxDismissedOnce: boolean;
  firefoxDismissedAt: number;
}

function initialSimState(scenario: SimScenario): SimState {
  return {
    scenario,
    granted: scenario === 'hotplug',
    firefoxDismissedOnce: false,
    firefoxDismissedAt: 0,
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
  // The hot profile genuinely clips: its loud syllables cross the meter's
  // 0.45 RMS clipping gate while the soft ones fall back below the 0.3
  // release — the clipping indicator visibly pulses with hysteresis, the
  // behavior a real user sees on an overdriven input.
  const base = kind === 'quiet' ? 0.012 : kind === 'hot' ? 0.95 : 0.1;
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
    id: 'firefox',
    label: 'Firefox-style',
    hint: 'Firefox has no permissions API for mic and enumerates one anonymous device pre-permission. The first prompt dismisses (NotAllowedError) — the recovery hint correctly says Try again re-prompts, not site settings — and the retry grants.'
  },
  {
    id: 'denied',
    label: 'Access denied',
    hint: 'getUserMedia rejects with NotAllowedError and the permissions flag is sticky: the popup becomes site-settings recovery instructions with a retry, never a dead end.'
  },
  {
    id: 'empty',
    label: 'No microphones',
    hint: 'Zero inputs enumerated: the trigger says so, and the popup explains instead of disabling into silence.'
  },
  {
    id: 'unsupported',
    label: 'Unsupported context',
    hint: 'As if enumerateDevices did not exist (insecure origin): the control still opens and explains itself, no throw.'
  },
  {
    id: 'hotplug',
    label: 'Hotplug',
    hint: 'Granted and named. Plug or unplug the earbuds — devicechange re-lists live; unplugging the SELECTED device falls back to the system default.'
  }
];

/**
 * The media patch is PROCESS-WIDE by design (the banner says so), so its
 * bookkeeping lives at module scope — honestly. Two forcing constraints:
 *
 * 1. Install must happen during the first RENDER, not in an effect. The
 *    picker's own effects query navigator.permissions synchronously on
 *    mount, and child effects run BEFORE parent effects — an effect-installed
 *    patch arrives one commit too late and the picker caches the viewer's
 *    REAL permission state, stranding every scenario. Render-phase side
 *    effects are defensible here precisely because the install is idempotent
 *    and the children it must precede render in the same pass.
 * 2. Restore must survive StrictMode's effect replay. StrictMode double-
 *    invokes effects in development (mount → cleanup → setup) — a naive
 *    effect cleanup deletes the patch during the REPLAY, and every query
 *    after that hits the real implementations. The ref count below is the
 *    classic escape hatch: the teardown decision defers one microtask, by
 *    which time a replayed setup has re-acquired, while a real unmount has
 *    not.
 */
const patchState: {
  restore: (() => void) | null;
  refCount: number;
  simRef: { current: SimState } | null;
  permissionListeners: Set<() => void> | null;
  realMediaDevices: MediaDevices | null;
} = { restore: null, refCount: 0, simRef: null, permissionListeners: null, realMediaDevices: null };

function installPatchOnce() {
  if (patchState.restore) return;
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
  if (typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
  if (typeof navigator.mediaDevices.getUserMedia !== 'function') return;
  const realMediaDevices = navigator.mediaDevices;
  patchState.realMediaDevices = realMediaDevices;
  const mediaDevices = realMediaDevices as unknown as Record<string, unknown>;
  const originalEnumerate = realMediaDevices.enumerateDevices.bind(realMediaDevices);
  const originalGetUserMedia = realMediaDevices.getUserMedia.bind(realMediaDevices);

  const fakeEnumerate = async (): Promise<MediaDeviceInfo[]> => {
    const sim = patchState.simRef?.current;
    if (!sim || sim.scenario === 'real' || sim.scenario === 'unsupported') {
      return originalEnumerate();
    }
    if (sim.scenario === 'firefox' && !sim.granted) {
      // Firefox pre-permission: exactly ONE anonymous audioinput entry —
      // empty deviceId, empty label, empty groupId. Hardware does not
      // exist as far as the page can tell until a capture succeeds.
      const blank = { deviceId: '', kind: 'audioinput', label: '', groupId: '' };
      return [{ ...blank, toJSON: () => ({ ...blank }) } as unknown as MediaDeviceInfo];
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
    const sim = patchState.simRef?.current;
    if (!sim || sim.scenario === 'real' || sim.scenario === 'unsupported') {
      return originalGetUserMedia(constraints);
    }
    if (sim.scenario === 'denied') {
      throw new DOMException('Permission denied by user', 'NotAllowedError');
    }
    if (sim.scenario === 'firefox' && !sim.granted) {
      // One prompt, one decision — browsers MERGE concurrent getUserMedia
      // calls into a single user prompt, so a dismissal rejects every caller
      // in the same burst, not just the first. Modelling the calls
      // independently produces an impossible world: the unlock dance
      // dismisses while the simultaneous meter capture "succeeds", and the
      // picker never shows its recovery flow. After the burst, later calls
      // (the retry) are a NEW prompt — and this one the user accepts.
      if (!sim.firefoxDismissedOnce) {
        sim.firefoxDismissedOnce = true;
        sim.firefoxDismissedAt = performance.now();
        throw new DOMException('The prompt was dismissed', 'NotAllowedError');
      }
      if (performance.now() - sim.firefoxDismissedAt < 300) {
        throw new DOMException('The prompt was dismissed', 'NotAllowedError');
      }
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
      queueMicrotask(notifyDeviceChangeGlobal);
    }
    return makeSyntheticStream(spec.kind);
  };

  mediaDevices['enumerateDevices'] = fakeEnumerate;
  mediaDevices['getUserMedia'] = fakeGetUserMedia;
  const permissionListeners = new Set<() => void>();

  // 'unsupported' means mediaDevices itself is absent — the honest way to
  // fake that is a navigator-level shadow property, since the real one
  // lives on the prototype. Failure (a hardened browser) degrades the
  // scenario to 'empty', which is close enough for docs.
  let mediaDevicesShadowed = false;
  try {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      get: () => {
        const sim = patchState.simRef?.current;
        if (sim?.scenario === 'unsupported') return undefined;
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
    const sim = patchState.simRef?.current;
    if (descriptor.name !== 'microphone' || !sim || sim.scenario === 'real') {
      if (originalQuery) return originalQuery(descriptor);
    }
    // Firefox does not implement the permissions API for microphone: the
    // query REJECTS. That absence is exactly what the picker's 'unknown'
    // permission state exists for — the unlock dance's rejection is the
    // only honest denial signal in this world.
    if (sim?.scenario === 'firefox') {
      throw new TypeError("'microphone' is not a valid PermissionName");
    }
    // state is a live getter: the real PermissionStatus mutates when the OS
    // permission flips, and the picker's change handler re-reads it — a
    // snapshot frozen at query time would strand the watch on 'prompt'.
    return {
      get state(): PermissionState {
        const live = patchState.simRef?.current;
        if (!live) return 'prompt';
        return live.scenario === 'denied' ? 'denied' : live.granted ? 'granted' : 'prompt';
      },
      name: descriptor.name,
      onchange: null,
      addEventListener: (_type: string, listener: () => void) => permissionListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        permissionListeners.delete(listener),
      dispatchEvent: () => true
    } as unknown as PermissionStatus;
  };
  if (permissions && originalQuery) permissions['query'] = fakeQuery;

  patchState.restore = () => {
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
    patchState.realMediaDevices = null;
    permissionListeners.clear();
  };
  patchState.permissionListeners = permissionListeners;
}

function notifyDeviceChangeGlobal() {
  // During the 'unsupported' scenario navigator.mediaDevices reads as
  // undefined — but the picker's listeners live on the real object, so the
  // event must reach it either way.
  const target = navigator.mediaDevices ?? patchState.realMediaDevices;
  target?.dispatchEvent?.(new Event('devicechange'));
  for (const listener of patchState.permissionListeners ?? []) listener();
}

export function MicSelectorSimulation() {
  // Default 'real': passthrough is zero-impact — the live demo above keeps
  // its own hardware until the viewer opts into a scenario.
  const [scenario, setScenario] = useState<SimScenario>('real');
  const [deviceId, setDeviceId] = useState('default');
  const [earbudsPlugged, setEarbudsPlugged] = useState(false);
  const simRef = useRef<SimState>(initialSimState('real'));

  // Wire this instance into the module-scope patch and install it NOW —
  // during render, synchronously, before any child's mount effect can query
  // the real permissions API. See the patchState contract above for why
  // render-phase installation and ref-counted restoration are both required.
  patchState.simRef = simRef;
  installPatchOnce();
  useEffect(() => {
    patchState.refCount += 1;
    return () => {
      patchState.refCount -= 1;
      // StrictMode replays cleanup→setup synchronously inside one commit:
      // the ref count returns to 1 before this microtask runs. A REAL
      // unmount leaves it at 0 — only then do the shadows come off.
      queueMicrotask(() => {
        if (patchState.refCount <= 0) {
          patchState.restore?.();
          patchState.restore = null;
          patchState.refCount = 0;
        }
      });
    };
  }, []);

  const notifyDeviceChange = notifyDeviceChangeGlobal;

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
                ? 'bg-primary text-primary-foreground rounded-md px-2.5 py-1 text-xs font-medium transition-colors'
                : 'bg-muted text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1 text-xs font-medium transition-colors'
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
          className='bg-muted text-muted-foreground hover:text-foreground rounded-md px-2.5 py-1 text-xs font-medium transition-colors'
        >
          {earbudsPlugged ? '🔌 Unplug the earbuds' : '🎧 Plug in the earbuds'}
        </button>
      )}
      {/*
        key={scenario} remounts the picker on every scenario switch — this is
        load-bearing, not cosmetic. A mounted picker queried the permissions
        API ONCE at mount (when the scenario was still 'real' and the shadow
        deferred to the viewer's genuine site permission); a live switch
        would strand the simulation because browsers themselves never
        re-query. Each scenario IS a different machine, so a fresh mount is
        the honest model: enumeration, permission query, latches — everything
        starts clean, exactly as a first-time visitor on that machine would.
      */}
      <MicSelector key={scenario} value={deviceId} onValueChange={setDeviceId} />
      <p className='text-muted-foreground text-xs leading-5'>
        Selected deviceId:{' '}
        <code dir='ltr' className='text-[11px]'>
          {deviceId}
        </code>
      </p>
      {scenario !== 'real' && (
        <p className='border-border bg-muted/50 text-muted-foreground m-0 rounded-md border px-2 py-1.5 text-xs leading-5'>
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
