'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { Plug, Unplug } from 'lucide-react';

import { MicSelector } from '@/components/ui/mic-selector';

export const demoMeta = [
  { id: 'live', title: 'The instrument, live', component: 'MicSelectorLive' },
  { id: 'simulation', title: 'Every machine state, simulated', component: 'MicSelectorSimulation' },
  { id: 'context', title: 'Where it ships', component: 'MicSelectorContext' },
  { id: 'localized', title: 'Localized labels', component: 'MicSelectorLocalized' }
];

/* Instrument-grade micro label: the docs' own caption voice — mono,
   uppercase, tracked — the same register the voice-button demos speak in.
   dir auto because a consumer's Arabic copy must still shape correctly in
   the same slot. */
function MicroLabel({ children }: { children: ReactNode }) {
  return (
    <span
      dir='auto'
      className='text-muted-foreground font-mono text-[10px] font-medium tracking-[0.14em] uppercase select-none'
    >
      {children}
    </span>
  );
}

/**
 * The telemetry row: the picker's own state read back as instrument
 * telemetry — the canonical deviceId (mono, dir=ltr because ids are
 * machine strings, not prose) and the permission lifecycle position. The
 * permission reads live off the picker's data attribute: it is the same
 * truth the styling consumes, never a React mirror that could drift.
 */
function MicTelemetry({ deviceId, rootRef }: { deviceId: string; rootRef: RefObject<HTMLDivElement | null> }) {
  const [permission, setPermission] = useState('…');
  useEffect(() => {
    const read = () => {
      const root = rootRef.current?.querySelector('[data-slot="mic-selector"]');
      setPermission(root?.getAttribute('data-permission') ?? 'unknown');
    };
    read();
    const observer = new MutationObserver(read);
    if (rootRef.current) {
      observer.observe(rootRef.current, { attributes: true, subtree: true, attributeFilter: ['data-permission'] });
    }
    return () => observer.disconnect();
  }, [rootRef]);
  return (
    <div dir='ltr' className='flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-mono text-[10px] tracking-[0.1em]'>
      <span className='text-muted-foreground uppercase'>device</span>
      <span className='text-foreground max-w-56 truncate tabular-nums'>{deviceId}</span>
      <span className='text-muted-foreground uppercase'>permission</span>
      <span className='text-foreground tabular-nums'>{permission}</span>
    </div>
  );
}

/**
 * The canonical demo, first in the story order: your real hardware, real
 * metering, at the width the control ships at. Open the picker and speak:
 * the header meter measures the selected input RAW — processing off, so a
 * quiet webcam mic and a hot headset read differently, which is the entire
 * point of metering while you choose. First open on a fresh browser runs
 * the unlock dance: labels arrive mid-popup as permission lands, and the
 * rows cascade once. Deny permission and the control degrades into its
 * recovery panel instead of throwing. No mic at all (or a headless
 * capture rig)? The states demo below simulates every machine for you.
 */
export function MicSelectorLive() {
  const [deviceId, setDeviceId] = useState('default');
  const scopeRef = useRef<HTMLDivElement | null>(null);

  return (
    <div ref={scopeRef} className='flex w-full max-w-md flex-col items-center gap-4 py-2'>
      <MicSelector value={deviceId} onValueChange={setDeviceId} />
      <div className='flex flex-col items-center gap-1.5'>
        <MicTelemetry deviceId={deviceId} rootRef={scopeRef} />
        <MicroLabel>open and speak — pick the mic that moves</MicroLabel>
      </div>
      <p dir='auto' className='text-muted-foreground m-0 max-w-md px-1 text-center text-xs leading-5'>
        Labels are a permission artifact, not data: before access, browsers enumerate devices with
        empty names, so the first open performs the unlock dance and real names arrive mid-popup.
        The meter reads raw hardware — echo cancellation and gain leveling are off, because those
        level exactly the differences you are comparing. Vendor noise (hex ids, ® marks, “Default
        -” prefixes) is stripped; meaningful parentheticals like (Built-in) survive.
      </p>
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
    hint: 'Pre-permission enumeration: labels are empty, fallbacks are numbered. Open the picker — the unlock dance runs and names arrive mid-popup, the footer hint retiring in place.'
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

/**
 * The states matrix: one deterministic lab for every machine the picker can
 * live on. The scenario chips speak the demo chrome voice — mono microtype,
 * selection instant (a machine state is a fact, not a position) — and the
 * picker below is remounted per scenario, because each scenario IS a
 * different machine: enumeration, permission query and latches all start
 * clean, exactly as a first-time visitor on that machine would see them.
 */
export function MicSelectorSimulation() {
  // Default 'real': passthrough is zero-impact — the live demo above keeps
  // its own hardware until the viewer opts into a scenario.
  const [scenario, setScenario] = useState<SimScenario>('real');
  const [deviceId, setDeviceId] = useState('default');
  const [earbudsPlugged, setEarbudsPlugged] = useState(false);
  const simRef = useRef<SimState>(initialSimState('real'));
  const scopeRef = useRef<HTMLDivElement | null>(null);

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
    <div ref={scopeRef} className='flex w-full max-w-md flex-col items-center gap-4 py-2'>
      {/* The scenario chips: instant selection, mono microtype, the demo
          chrome voice. Machine states are facts — no travel, no stagger. */}
      <div className='flex flex-wrap justify-center gap-1.5' role='group' aria-label='Simulation scenario'>
        {SCENARIOS.map((entry) => (
          <button
            key={entry.id}
            type='button'
            aria-pressed={scenario === entry.id}
            onClick={() => applyScenario(entry.id)}
            className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none motion-reduce:transition-none ${
              scenario === entry.id
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border text-muted-foreground hover:text-foreground'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {scenario === 'hotplug' && (
        <button
          type='button'
          onClick={toggleEarbuds}
          className='border-border text-muted-foreground hover:text-foreground hover:bg-accent/50 inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 font-mono text-[10px] tracking-[0.08em] uppercase transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100'
        >
          {earbudsPlugged ? (
            <Unplug aria-hidden='true' className='size-3' />
          ) : (
            <Plug aria-hidden='true' className='size-3' />
          )}
          {earbudsPlugged ? 'Unplug the earbuds' : 'Plug in the earbuds'}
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
      <div className='flex flex-col items-center gap-1.5'>
        <MicTelemetry deviceId={deviceId} rootRef={scopeRef} />
        <MicroLabel>seven machines, one picker — every state reachable</MicroLabel>
      </div>
      {scenario !== 'real' && (
        <p className='border-border bg-muted/50 text-muted-foreground m-0 max-w-md rounded-md border px-2.5 py-1.5 text-center text-xs leading-5'>
          Simulation active — mediaDevices is patched page-wide; the live demo above is affected
          until you switch back to Real devices. Streams are silent oscillators: the meter moves
          with no prompt and no hot mic.
        </p>
      )}
      <p dir='auto' className='text-muted-foreground m-0 max-w-md px-1 text-center text-xs leading-5'>
        {active?.hint}
      </p>
    </div>
  );
}

/**
 * Where the control actually ships: inside a settings surface, beside the
 * prose it answers. The row is the composition consumers paste into a
 * preferences page — label and description on the start edge, the picker
 * compressed to its own width on the end edge. Narrow the frame to 320:
 * the picker truncates its selected label instead of blowing the row out,
 * and the popup still hangs flush with its anchor's edge. Everything live:
 * the device choice round-trips through the same controlled state as the
 * demos above.
 */
export function MicSelectorContext() {
  const [deviceId, setDeviceId] = useState('default');
  const [sensitivity, setSensitivity] = useState(1);
  return (
    <div className='flex w-full max-w-md flex-col gap-6 py-2'>
      <div className='flex flex-col gap-2'>
        <MicroLabel>voice settings</MicroLabel>
        <div className='border-border bg-card rounded-xl border'>
          <div className='flex items-center justify-between gap-3 px-3.5 py-3'>
            <div className='flex min-w-0 flex-col gap-0.5'>
              <span className='text-sm font-medium'>Microphone</span>
              <span className='text-muted-foreground text-xs leading-4'>
                Open the list and speak — pick the input that moves.
              </span>
            </div>
            <MicSelector
              value={deviceId}
              onValueChange={setDeviceId}
              sensitivity={sensitivity}
              className='w-48 shrink-0'
            />
          </div>
          <div className='border-border flex items-center justify-between gap-3 border-t px-3.5 py-3'>
            <div className='flex min-w-0 flex-col gap-0.5'>
              <span className='text-sm font-medium'>Meter sensitivity</span>
              <span className='text-muted-foreground text-xs leading-4'>
                Rescales the meter — hardware level never lies.
              </span>
            </div>
            <div className='flex shrink-0 items-center gap-1.5' role='group' aria-label='Meter sensitivity'>
              {[0.5, 1, 2].map((factor) => (
                <button
                  key={factor}
                  type='button'
                  aria-pressed={sensitivity === factor}
                  onClick={() => setSensitivity(factor)}
                  className={`h-6 rounded-md border px-2 font-mono text-[10px] tracking-[0.08em] tabular-nums transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-ring/50 focus-visible:ring-2 focus-visible:outline-none active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 ${
                    sensitivity === factor
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {factor}×
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <p dir='auto' className='text-muted-foreground m-0 px-1 text-xs leading-5'>
        The picker is width-honest: give it a fixed width in a row and the selected label truncates
        with the full name a hover-tooltip away — the same discipline the open list keeps. The
        second row is live: switch sensitivity, reopen the list, and the same speech reads higher
        or lower on the meter — the rescaling the prop exists for.
      </p>
    </div>
  );
}

/**
 * Every user-facing string is a prop: here the picker speaks French inside
 * the same settings-row composition — labels localize as one object,
 * including the denied-state recovery flow and the numbered fallback for
 * devices whose labels are still locked.
 */
export function MicSelectorLocalized() {
  const [deviceId, setDeviceId] = useState('default');
  return (
    <div className='flex w-full max-w-md flex-col gap-2 py-2'>
      <MicroLabel>réglages audio</MicroLabel>
      <div className='border-border bg-card flex items-center justify-between gap-3 rounded-xl border px-3.5 py-3'>
        <div className='flex min-w-0 flex-col gap-0.5'>
          <span className='text-sm font-medium'>Microphone</span>
          <span className='text-muted-foreground text-xs leading-4'>
            Parlez en choisissant — le niveau ne ment pas.
          </span>
        </div>
        <MicSelector
          value={deviceId}
          onValueChange={setDeviceId}
          className='w-44 shrink-0'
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
    </div>
  );
}
