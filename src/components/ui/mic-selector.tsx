'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type HTMLAttributes,
  type RefObject
} from 'react';
import { Lock, Mic, MicOff } from 'lucide-react';

import { cn } from '@/lib/utils';
import { clamp01, clampValue } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { DirectionProvider } from '@base-ui/react/direction-provider';

/**
 * Microphone picker with live metering — the control every voice surface
 * needs and nobody ships correctly.
 *
 * What makes this hard, and how it is solved here:
 *
 * - Labels are a permission artifact, not data. Before the user grants mic
 *   access, enumerateDevices returns devices with EMPTY labels (and in some
 *   browsers empty ids). So opening the picker performs the unlock dance —
 *   one getUserMedia, tracks stopped immediately, re-enumeration — while a
 *   permissions-API watch keeps the state honest afterward. A denial is
 *   detected three ways (permissions API, unlock rejection, meter rejection)
 *   because Firefox does not implement the permissions API for mic: the
 *   NotAllowedError catch is the only honest signal there.
 * - The meter is a decision tool, not decoration: it lives in the dropdown
 *   header so users can SPEAK while switching devices and pick the mic that
 *   actually moves. It is dB-scaled like a real meter (linear RMS wastes the
 *   bottom half of the bar) with fast-attack/slow-release ballistics,
 *   meters the selected device RAW (processing constraints off — echo
 *   cancellation would level the very differences the user is comparing),
 *   and writes widths imperatively: zero React renders per frame. Until the
 *   capture stream exists the meter is INERT, dimmed — never pretending a
 *   dark reading means silence when it means "not powered yet".
 * - The popup is an instrument popover, not a mac menu: it HANGS below the
 *   trigger (alignItemWithTrigger off) so the meter header and the trigger
 *   stay visible mid-gesture, opens 200ms / closes 120ms on the canonical
 *   ease, and grows from the positioner's computed transform-origin —
 *   correct under collision flips and RTL with zero selector gymnastics.
 * - The 'default' alias is real: Chromium exposes a synthetic deviceId
 *   'default' that follows the OS default input; Firefox/Safari do not.
 *   The canonical empty string is normalized to 'default' so controlled
 *   values are stable across browsers, and auto-selection prefers the alias
 *   when present, the first device otherwise.
 * - Insecure contexts and SSR are first-class: no navigator.mediaDevices
 *   means a labeled, explanatory control — never a throw. Pre-hydration the
 *   trigger shows a neutral pending label: the server cannot know what
 *   microphones exist, so it must not guess (the mount-gate pattern that
 *   fixed a React #418 mismatch here).
 */

/* ------------------------------------------------------------------------ */
/* Arrival choreography                                                      */
/* ------------------------------------------------------------------------ */

/**
 * The popup's interior speaks once, quietly: state panels and device rows
 * arrive with a 4px lift and a short fade — content composing, not material
 * teleporting. Rows stagger by --row-index (capped at 7 so long lists never
 * amortize the welcome into a queue). Everything decorative is one-shot and
 * reduced-motion-clean: the information (which devices, which state) is
 * present from frame one either way — motion carries arrival order, never
 * existence. Because rows remount with the popup, the stagger IS the
 * open-composition and replays exactly once per open; a state resolution
 * mid-open (the Firefox unlock) replays it as an intentional refresh of the
 * list, which is precisely what happened.
 */
const MIC_SELECTOR_CSS = `
@keyframes tapra-mic-row-in {
  from {
    opacity: 0;
    translate: 0 4px;
  }
}
[data-slot='mic-selector-item'] {
  animation: tapra-mic-row-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
  animation-delay: calc(min(var(--row-index, 0), 7) * 26ms);
}
[data-slot='mic-selector-permission'],
[data-slot='mic-selector-empty'],
[data-slot='mic-selector-unsupported'],
[data-slot='mic-selector-enumerating'],
[data-slot='mic-selector-locked'] {
  animation: tapra-mic-row-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
}
@media (prefers-reduced-motion: reduce) {
  [data-slot='mic-selector-item'],
  [data-slot='mic-selector-permission'],
  [data-slot='mic-selector-empty'],
  [data-slot='mic-selector-unsupported'],
  [data-slot='mic-selector-enumerating'],
  [data-slot='mic-selector-locked'] {
    animation: none;
  }
}
`;

/* ------------------------------------------------------------------------ */
/* Label hygiene                                                             */
/* ------------------------------------------------------------------------ */

/**
 * Strip vendor noise from a browser device label. Real labels look like
 * "Microphone (Realtek(R) Audio) (10ec:0295)" or "Default - MacBook Pro
 * Microphone": the OS-role prefixes and vendor:product hex ids are noise for
 * a picker, while meaningful parentheticals ("(Built-in)") survive. Only
 * trailing parentheticals that carry nothing but hex or trademark boilerplate
 * are removed — a cleaner that strips every parenthetical (the ElevenLabs
 * approach) also deletes the informative ones, and it never sees the
 * role prefixes at all.
 */
export function cleanDeviceLabel(label: string): string {
  let cleaned = label.replace(/^(Default|Communications)\s+-\s+/i, '');
  // Trailing parentheticals that are ONLY vendor:product hex ("(0d8c:013c)",
  // "(046d:0a45, USB Audio)") or trademark boilerplate — repeat until clean.
  for (;;) {
    const next = cleaned
      .replace(/\s*\((?:\(r\)|\(tm\)|®|™)\)$/i, '')
      .replace(/\s*\([\da-f]{4}:[\da-f]{4}(?:\s*[,;][^)]*)?\)$/i, '');
    if (next === cleaned) break;
    cleaned = next;
  }
  cleaned = cleaned
    .replace(/\(r\)/gi, '')
    .replace(/\(tm\)/gi, '')
    .replace(/[®™]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned || label.trim();
}

/* ------------------------------------------------------------------------ */
/* Writing-direction truth                                                   */
/* ------------------------------------------------------------------------ */

/**
 * Track the direction the component is actually rendered in, reactively.
 * Base UI's positioner reads writing direction exclusively through its
 * DirectionContext — which defaults to 'ltr' when no DirectionProvider sits
 * above the tree, so in an unprovidered RTL document every logical alignment
 * silently computes backwards. A component cannot require provider plumbing:
 * the honest default is reading the element's own computed direction and
 * handing THAT down. Re-reading happens on any `dir` attribute mutation in
 * the document (cheap: attribute-only observer, no layout cost beyond the
 * flip itself, which relayouts the page anyway) — an RTL locale toggle must
 * never strand the popup aligned the wrong way. SSR renders 'ltr' like
 * everything else directional in this library: hydration corrects within a
 * frame, and the popup — the only consumer of the direction — cannot be
 * open pre-interaction regardless.
 */
function useWritingDirection(ref: RefObject<HTMLElement | null>): 'ltr' | 'rtl' {
  const [direction, setDirection] = useState<'ltr' | 'rtl'>('ltr');
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const read = () => {
      setDirection(getComputedStyle(element).direction === 'rtl' ? 'rtl' : 'ltr');
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['dir'],
      subtree: true
    });
    return () => observer.disconnect();
  }, [ref]);
  return direction;
}

/* ------------------------------------------------------------------------ */
/* Device enumeration hook                                                   */
/* ------------------------------------------------------------------------ */

export interface AudioInputDevice {
  deviceId: string;
  /** The browser-reported label, noise-stripped — EMPTY until mic permission is granted. */
  label: string;
  groupId: string;
}

/**
 * What the picker knows about mic permission. 'unknown' is honest: the
 * permissions API is not universal (Firefox lacks it for mic), and an absent
 * query result means "we cannot tell", not "prompt".
 */
export type MicLabelPermission = 'unknown' | 'prompt' | 'granted' | 'denied' | 'unsupported';

function mediaDevicesSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.enumerateDevices === 'function'
  );
}

/** True when two enumerations describe the same device set, same order. */
function sameDeviceList(a: AudioInputDevice[], b: AudioInputDevice[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    const first = a[index];
    const second = b[index];
    if (!first || !second) return false;
    if (
      first.deviceId !== second.deviceId ||
      first.label !== second.label ||
      first.groupId !== second.groupId
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Enumerate audio input devices, permission-aware and devicechange-reactive.
 *
 * Never throws: unsupported environments yield `supported: false` and an
 * empty list. `refresh` is stable and safe to call from anywhere — unlock
 * flows re-enumerate through it after permission flips. Labels are cleaned
 * of vendor noise here, once, so every consumer sees the display form.
 */
export function useAudioInputDevices(): {
  devices: AudioInputDevice[];
  permission: MicLabelPermission;
  supported: boolean;
  /** False until the first enumeration settles — pre-first-answer there is
      no difference between "no microphones" and "not asked yet", and only
      the second one deserves calm copy. */
  enumerated: boolean;
  refresh: () => void;
} {
  // Initial state must be IDENTICAL on server and client or hydration
  // mismatches: client components still server-render in Next, and
  // `typeof navigator` differs across the boundary. So everything starts in
  // the pessimistic state and the mount effect corrects it — the honest
  // trade for a media-device control: there is no meaningful server-rendered
  // answer to "what microphones exist" anyway.
  const [supported, setSupported] = useState(false);
  const [devices, setDevices] = useState<AudioInputDevice[]>([]);
  const [permission, setPermission] = useState<MicLabelPermission>('unknown');
  const [enumerated, setEnumerated] = useState(false);

  const refresh = useStableCallback(() => {
    if (!mediaDevicesSupported()) {
      setSupported(false);
      setPermission('unsupported');
      return;
    }
    // Support is re-asserted on every refresh: devicechange is the same event
    // that fires when a secure-context or permission-policy boundary moves,
    // and a one-way latch on 'unsupported' never recovers.
    setSupported(true);
    navigator.mediaDevices
      .enumerateDevices()
      .then((all) => {
        const seen = new Set<string>();
        const inputs: AudioInputDevice[] = [];
        for (const device of all) {
          if (device.kind !== 'audioinput') continue;
          // Firefox pre-permission hands out several entries sharing an empty
          // deviceId — collapsing them into one canonical default entry is
          // correct: they are indistinguishable until labels unlock.
          const id = device.deviceId || 'default';
          if (seen.has(id)) continue;
          seen.add(id);
          inputs.push({
            deviceId: id,
            label: cleanDeviceLabel(device.label),
            groupId: device.groupId
          });
        }
        // Content-equal lists reuse the previous array identity: the meter
        // stream keys its re-acquisition off this list, and devicechange
        // fires for events the picker does not care about (a webcam framing
        // change, a speaker re-plug). Equality is the noise gate.
        setDevices((previous) => (sameDeviceList(previous, inputs) ? previous : inputs));
      })
      .catch(() => setDevices([]))
      .finally(() => setEnumerated(true));
  });

  useEffect(() => {
    if (!mediaDevicesSupported()) {
      setSupported(false);
      setPermission('unsupported');
      return;
    }
    setSupported(true);
    refresh();

    // Plugging in a headset mid-session must re-list. devicechange is the
    // only signal — there is no per-device event. The object is captured:
    // cleanup must detach from the SAME instance the listener was added to,
    // and that instance can outlive `navigator.mediaDevices` itself in a
    // context transition.
    const mediaDevices = navigator.mediaDevices;
    const onDeviceChange = () => refresh();
    mediaDevices.addEventListener?.('devicechange', onDeviceChange);

    // Watch permission where the API exists. Absent (Firefox), permission
    // stays 'unknown' and the open-time unlock still does its job — the
    // re-enumeration after it is what actually unlocks labels.
    let permissionStatus: PermissionStatus | null = null;
    let cancelled = false;
    const applyPermission = (state: PermissionState) => {
      if (state === 'granted' || state === 'denied' || state === 'prompt') setPermission(state);
    };
    const onPermissionChange = () => {
      if (!permissionStatus) return;
      applyPermission(permissionStatus.state);
      refresh();
    };
    if (navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          permissionStatus = status;
          applyPermission(status.state);
          status.addEventListener('change', onPermissionChange);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      // `navigator.mediaDevices` itself may be GONE by cleanup time: the
      // object only exists in secure contexts, and a permissions-policy or
      // context transition can remove it mid-lifecycle. Unconditional access
      // here throws inside React's effect teardown — and an error in a
      // cleanup function propagates as an unmount crash that takes the whole
      // picker tree down with it. The mediaDevices the listener was attached
      // to is also the honest capture target, not whatever the current
      // lookup would return.
      mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
      permissionStatus?.removeEventListener('change', onPermissionChange);
    };
  }, [refresh]);

  return { devices, permission, supported, enumerated, refresh };
}

/* ------------------------------------------------------------------------ */
/* Level meter                                                               */
/* ------------------------------------------------------------------------ */

/**
 * Width-driven input meter with pro-audio behavior:
 *
 * - dB scaling: perception is logarithmic, so a linear RMS bar parks at 25%
 *   for normal speech and never communicates headroom. The floor/ceiling here
 *   (-50 dB … -8 dB) is the speech-useful window.
 * - Fast exponential attack (~20 ms), slow exponential release (~halves
 *   every 315 ms) — time-based, so the feel is identical at 30 Hz and
 *   144 Hz refresh (a fixed per-frame subtraction is not). Inert (capture
 *   off or stream not up yet) is zero and dimmed, never a frozen reading.
 * - A peak-hold tick marks the recent maximum for ~900 ms: the glanceable
 *   answer to "did that mic even move".
 * - Clipping (RMS over threshold, hysteresis-gated) surfaces as data-clipping,
 *   styled by CSS — state is data, never a JS color decision.
 * - prefers-reduced-motion quantizes updates to coarse steps at 4 Hz: the
 *   meter stays FUNCTIONAL (it is a decision tool, so a frozen meter would be
 *   a broken tool) but nothing moves continuously.
 * - Silence/signal transitions are announced to screen readers through a
 *   visually hidden live region, throttled to state flips only — never
 *   per-frame, never spammy.
 *
 * All writes are imperative: zero React renders per frame.
 */
function MicLevelMeter({
  binding,
  sensitivity,
  live,
  stateOn,
  stateOff,
  className
}: {
  binding: ReturnType<typeof useStreamAnalyser>['binding'];
  sensitivity: number;
  /** True once the capture stream exists and is being analyzed. Until then
      the meter is INERT, not silent: a dark meter reading 0% claims "this
      mic hears nothing" when the truth is "this meter is not on yet" — two
      different facts, so the instrument dims instead of lying. */
  live: boolean;
  stateOn: string;
  stateOff: string;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const peakRef = useRef<HTMLDivElement | null>(null);
  const announcerRef = useRef<HTMLSpanElement | null>(null);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const sensitivityRef = useRef(sensitivity);
  sensitivityRef.current = sensitivity;
  const liveRef = useRef(live);
  liveRef.current = live;
  const scratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let raf = 0;
    let interval = 0;
    let running = false;
    let inView = true;
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!scratchRef.current) {
      scratchRef.current = new Float32Array(2048) as Float32Array<ArrayBuffer>;
    }
    let smoothed = 0;
    let peak = 0;
    let peakHoldUntil = 0;
    let clipping = false;
    let lastTick = 0;
    // Signal announcement hysteresis: silence must persist 600 ms before it
    // flips back — a pause between words is not "no signal". The live region
    // speaks TRANSITIONS only: opening the popup in silence announces
    // nothing (the caption already says what the meter is).
    let signal = false;
    let silentSince = 0;
    let announced: string | null = stateOff;

    const readLevel = (): number => {
      const binding = bindingRef.current;
      if (!binding?.node || !scratchRef.current) return 0;
      const length = binding.readTimeDomain(scratchRef.current);
      if (!length) return 0;
      let power = 0;
      const samples = scratchRef.current;
      for (let index = 0; index < length; index += 1) {
        const sample = samples[index] ?? 0;
        power += sample * sample;
      }
      return Math.sqrt(power / length);
    };

    const tick = (now: number) => {
      const dt = Math.min(0.2, Math.max(0.005, (now - lastTick) / 1000 || 0.016));
      lastTick = now;
      const rms = liveRef.current ? readLevel() : 0;
      // dB window for speech: -50 dB floor (quiet room) to -8 dB ceiling
      // (hot signal). Sensitivity shifts the window linearly and is clamped
      // by the caller.
      const db = 20 * Math.log10(Math.max(rms, 1e-5));
      const normalized = clamp01(((db + 50) / 42) * sensitivityRef.current);

      if (!liveRef.current) {
        // Inert is zero, not frozen. The popup keeps this meter MOUNTED
        // across closes (Base UI keeps the positioner subtree alive), and
        // the loop parks while hidden — without the hard reset, reopening
        // the picker flashes the last session's frozen fill for the hundred
        // milliseconds the new stream takes to spin up: the single most
        // dishonest frame a meter can show. Decay physics belong to signal,
        // never to power state — a dead channel reads zero.
        smoothed = 0;
        peak = 0;
      } else if (normalized >= smoothed) {
        // Ballistics of a real meter, not a screensaver: a fast exponential
        // attack (~20 ms — three frames, so a hard transient is visibly
        // instant but the bar never strobes on one hot sample), the peak tick
        // snapping to the RAW level so transients are never missed, and a
        // slow exponential release (~halves every 315 ms) — the ear remembers
        // loudness longer than the sample does, and a meter that sags with
        // every phoneme gap reads as jitter, not measurement.
        smoothed = normalized + (smoothed - normalized) * Math.exp(-dt / 0.02);
      } else {
        smoothed = Math.max(normalized, smoothed * Math.exp(-dt * 2.2));
      }

      // Peak hold: snap up, hold 900 ms, then fall faster than the bar.
      if (normalized >= peak) {
        peak = normalized;
        peakHoldUntil = now + 900;
      } else if (now > peakHoldUntil) {
        peak = Math.max(normalized, peak * Math.exp(-dt * 4));
      }

      // Clipping with hysteresis: on past 0.45 RMS, off below 0.3 — a loud
      // voice hovers exactly at the boundary and must not flicker.
      if (!clipping && rms > 0.45) clipping = true;
      else if (clipping && rms < 0.3) clipping = false;

      // Signal state with 600 ms silence hangtime.
      if (normalized > 0.045) {
        silentSince = 0;
        if (!signal) signal = true;
      } else if (signal) {
        if (!silentSince) silentSince = now;
        else if (now - silentSince > 600) {
          signal = false;
          silentSince = 0;
        }
      }

      const reduced = motionQuery.matches;
      // Reduced motion: coarse 1/16 steps — state without continuous motion.
      const shown = reduced ? Math.round(smoothed * 16) / 16 : smoothed;
      const shownPeak = reduced ? Math.round(peak * 16) / 16 : peak;

      // Width writes only on 0.1% change: style writes are cheap but never free.
      const widthText = `${(clamp01(shown) * 100).toFixed(1)}%`;
      const fill = fillRef.current;
      if (fill && fill.style.width !== widthText) fill.style.width = widthText;
      const peakText = `${(clamp01(shownPeak) * 100).toFixed(1)}%`;
      const peakTick = peakRef.current;
      if (peakTick) {
        if (peakTick.style.insetInlineStart !== peakText)
          peakTick.style.insetInlineStart = peakText;
        const opacity = shownPeak > 0.02 ? '1' : '0';
        if (peakTick.style.opacity !== opacity) peakTick.style.opacity = opacity;
      }
      if (clipping) root.dataset.clipping = 'true';
      else delete root.dataset.clipping;
      if (signal) root.dataset.state = 'signal';
      else root.dataset.state = 'silent';
      // Inert truth as data: CSS dims the track while capture is off or the
      // stream is not up yet. Written per frame like everything else — the
      // transition smooths the flip, so the write is idempotent noise.
      root.dataset.live = liveRef.current ? 'true' : 'false';

      // Announce only transitions, and only the FIRST time each state
      // establishes — a live region that repeats itself is noise.
      const announcement = signal ? stateOn : stateOff;
      if (announced !== announcement) {
        announced = announcement;
        const region = announcerRef.current;
        if (region) region.textContent = announcement;
      }
    };

    const loop = (now: number) => {
      tick(now);
      if (running) raf = requestAnimationFrame(loop);
    };
    const evaluate = () => {
      const reduced = motionQuery.matches;
      const shouldRun = !document.hidden && inView;
      if (shouldRun && !running) {
        running = true;
        if (reduced) {
          // 4 Hz quantized sampling instead of per-frame motion.
          interval = window.setInterval(() => tick(performance.now()), 250);
        } else {
          raf = requestAnimationFrame(loop);
        }
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
        window.clearInterval(interval);
      }
    };
    const onMotionChange = () => {
      // Mode switch mid-open: restart the loop in the other regime.
      if (running) {
        running = false;
        cancelAnimationFrame(raf);
        window.clearInterval(interval);
      }
      evaluate();
    };

    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      evaluate();
    });
    observer.observe(root);
    document.addEventListener('visibilitychange', evaluate);
    motionQuery.addEventListener('change', onMotionChange);
    evaluate();

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.clearInterval(interval);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
      motionQuery.removeEventListener('change', onMotionChange);
    };
    // stateOn/stateOff are stable-per-locale strings; including them would
    // tear the loop down on every labels-object identity change, so they are
    // read through closure capture of the FIRST open — acceptable: a locale
    // switch re-mounts the popup anyway.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      data-slot='mic-selector-meter'
      data-state='silent'
      data-live='false'
      ref={rootRef}
      className={cn(
        // The track is the instrument's chassis: an inert meter dims to half
        // contrast — powered-down, unambiguous, and honest the moment the
        // popover opens before capture spins up. The flip travels on the
        // micro duration so power-on reads as the instrument waking, not a
        // state error. The dimming is opacity on the whole track assembly,
        // so fill and tick dim together — half-on is a lie.
        'group/meter relative h-1.5 flex-1 overflow-visible rounded-full bg-muted transition-opacity duration-150 data-[live=false]:opacity-45 motion-reduce:transition-none',
        className
      )}
    >
      {/* The fill anchors to the inline-start edge — a meter filling toward
          the reading direction is correct bidi behavior: loudness has no
          physical direction (unlike media time), so logical it is. The ink
          is --voice-ring, the canonical user-input signal color across the
          registry (speech-input's level bars, voice-button's reactive ring):
          --voice-user is a BUBBLE LANE surface token and reads as meter
          background on themes where both lanes are muted — a meter whose
          fill matches its track is no meter at all. Clipping recolors fill
          and tick through the data attribute: state is data, CSS does the
          reacting. */}
      <div
        data-slot='mic-selector-meter-clip'
        className='absolute inset-0 overflow-hidden rounded-full'
      >
        <div
          data-slot='mic-selector-meter-fill'
          ref={fillRef}
          className='group-data-[clipping]/meter:bg-destructive h-full rounded-full bg-[var(--voice-ring,var(--primary))] transition-colors duration-150'
          style={{ width: '0%' }}
        />
      </div>
      {/* The peak tick: a hairline of ink marking the recent maximum. Its
          arrival is instant (peaks are facts) but its departure softens —
          a tick that vanishes hard reads as flicker, so the opacity rides
          the micro duration on the canonical ease. */}
      <div
        data-slot='mic-selector-meter-peak'
        ref={peakRef}
        aria-hidden='true'
        className='bg-foreground/70 group-data-[clipping]/meter:bg-destructive absolute top-0 h-full w-px -translate-x-1/2 rounded-full opacity-0 transition-opacity duration-150 motion-reduce:transition-none'
        style={{ insetInlineStart: '0%' }}
      />
      <span ref={announcerRef} role='status' aria-live='polite' className='sr-only' />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* MicSelector                                                               */
/* ------------------------------------------------------------------------ */

export interface MicSelectorLabels {
  /** aria-label of the trigger. Default "Select microphone". */
  trigger?: string;
  /** Trigger text before the client knows anything (pre-hydration). Default "Microphone…". */
  loading?: string;
  /** Display text of the system-default entry. Default "System default". */
  systemDefault?: string;
  /** Fallback name for a device with an empty (pre-permission) label.
      Receives the 1-based enumeration index. Default `Microphone ${index}`. */
  unnamedDevice?: (index: number) => string;
  /** Disambiguation suffix appended when two distinct inputs share one
      cleaned label. Receives the 1-based occurrence index. Default ` (${index})`. */
  duplicateSuffix?: (index: number) => string;
  /** Trigger text when no input devices exist. Default "No microphone". */
  noMicrophone?: string;
  /** Trigger text in unsupported/insecure contexts. Default "Microphone unavailable". */
  unsupported?: string;
  /** Empty-popup explanation. Default "No microphone detected — connect one and it appears here automatically." */
  emptyHint?: string;
  /** Unsupported-popup explanation. Default "Microphone access needs a secure (HTTPS) context and browser media support." */
  unsupportedHint?: string;
  /** Group label over the 'default' entry. Default "System". */
  systemGroup?: string;
  /** Group label over the physical inputs. Default "Inputs". */
  inputsGroup?: string;
  /** Meter caption while listening. Default "Input level". */
  meter?: string;
  /** Denied-state heading. Default "Microphone access blocked". */
  permissionDenied?: string;
  /** Denied-state recovery instructions when the denial is sticky (permissions
      API says 'denied' — the browser will never re-prompt). Default "Re-enable
      microphone access in your browser's site settings, then try again." */
  permissionDeniedHint?: string;
  /** Denied-state recovery instructions when the denial is a transient prompt
      dismissal (Firefox-style — 'Try again' re-prompts for real). Default
      "The prompt was dismissed — use Try again to allow microphone access." */
  permissionRetryHint?: string;
  /** Retry button in the denied state. Default "Try again". */
  tryAgain?: string;
  /** Footer note while labels are still locked. Default "Device names appear once microphone access is allowed." */
  labelsLockedHint?: string;
  /** Screen-reader announcement when input signal appears. Default "Receiving audio". */
  meterSignal?: string;
  /** Screen-reader announcement when input signal stops. Default "No signal". */
  meterSilent?: string;
}

export interface MicSelectorProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  'onChange' | 'defaultValue'
> {
  /** Controlled deviceId. '' and 'default' both mean the system default. */
  value?: string;
  /** Uncontrolled initial deviceId. */
  defaultValue?: string;
  /** Fired with the canonical deviceId when selection changes (including the
      automatic fallback when the selected device disappears). */
  onValueChange?: (deviceId: string) => void;
  /** Meter sensitivity multiplier, clamped to [0.25, 4]. Default 1. */
  sensitivity?: number;
  disabled?: boolean;
  className?: string;
  labels?: MicSelectorLabels;
}

/** Canonical id: browsers are inconsistent about '' vs 'default'. */
export function canonicalDeviceId(id: string | undefined | null): string {
  if (!id) return 'default';
  return id;
}

/**
 * Chromium exposes the same physical microphone twice when a dongle or
 * monitor presents both a raw and an enhanced input: identical label,
 * identical groupId. Collapse those; distinct hardware sharing a label
 * (two identical headsets) keeps both entries — their groupIds differ.
 */
function dedupeByHardware(devices: AudioInputDevice[]): AudioInputDevice[] {
  const seen = new Set<string>();
  const out: AudioInputDevice[] = [];
  for (const device of devices) {
    // Length-prefix the groupId: a bare separator can theoretically collide
    // ('ab|c' vs 'a|bc') and browsers make no format promise for ids.
    const key = `${device.groupId.length}:${device.groupId}${device.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(device);
  }
  return out;
}

export function MicSelector({
  value,
  defaultValue,
  onValueChange,
  sensitivity = 1,
  disabled = false,
  className,
  labels,
  ...props
}: MicSelectorProps) {
  const { devices, permission, supported, enumerated, refresh } = useAudioInputDevices();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [unlockDenied, setUnlockDenied] = useState(false);
  // Two latches for the unlock dance:
  // - unlockAttempted: the dance runs ONCE per permission lifecycle. Without
  //   this latch, hardware whose labels stay empty even when granted (some
  //   virtual drivers report empty strings forever) keeps labelsLocked true
  //   forever, and every re-open of the picker re-fires getUserMedia — the
  //   mic indicator flashing on every open for zero benefit.
  // - captureSucceeded: any successful capture (the dance's throwaway stream
  //   OR the meter stream) is positive proof that access is not denied. It
  //   clears a stale denial — the leak that stranded the picker in the
  //   recovery panel after permission came back.
  const [unlockAttempted, setUnlockAttempted] = useState(false);
  const [captureSucceeded, setCaptureSucceeded] = useState(false);
  const [internal, setInternal] = useState(() => canonicalDeviceId(defaultValue));
  const rootRef = useRef<HTMLDivElement | null>(null);
  const direction = useWritingDirection(rootRef);

  useEffect(() => setMounted(true), []);

  const controlled = value !== undefined;
  const selected = controlled ? canonicalDeviceId(value) : internal;

  const commit = useStableCallback((deviceId: string) => {
    const canonical = canonicalDeviceId(deviceId);
    if (!controlled) setInternal(canonical);
    onValueChange?.(canonical);
  });

  // Auto-selection and unplug recovery: if the current value is not in the
  // list, fall back to the 'default' alias when the browser exposes one,
  // else the first device. This is also why controlled parents receive
  // onValueChange without a gesture — the truth moved.
  useEffect(() => {
    if (!devices.length) return;
    if (devices.some((device) => device.deviceId === selected)) return;
    const fallback = devices.some((device) => device.deviceId === 'default')
      ? 'default'
      : (devices[0]?.deviceId ?? 'default');
    commit(fallback);
  }, [devices, selected, commit]);

  const defaultDevice = devices.find((device) => device.deviceId === 'default');
  // Duplicate labels disambiguated: two identical headsets enumerate with
  // the same cleaned label (and the dedupe above keeps both — different
  // groupIds). Identical rows are indistinguishable in a list and in the
  // closed trigger, so duplicates carry an occurrence suffix: the label is
  // DATA flowing through every consumer, not a render-time tweak that the
  // trigger would miss.
  const hardware = useMemo(() => {
    const list = dedupeByHardware(devices.filter((device) => device.deviceId !== 'default'));
    const counts = new Map<string, number>();
    for (const device of list) counts.set(device.label, (counts.get(device.label) ?? 0) + 1);
    if (![...counts.values()].some((count) => count > 1)) return list;
    const seen = new Map<string, number>();
    return list.map((device) => {
      if (!device.label || (counts.get(device.label) ?? 0) < 2) return device;
      const occurrence = (seen.get(device.label) ?? 0) + 1;
      seen.set(device.label, occurrence);
      const suffix = labels?.duplicateSuffix?.(occurrence) ?? ` (${occurrence})`;
      return { ...device, label: `${device.label}${suffix}` };
    });
  }, [devices, labels]);

  // Locked-label detection beyond the hardware list: Firefox pre-permission
  // exposes ONLY a 'default' entry (empty hardware), and a single-mic machine
  // can look the same — both states still need the unlock dance. An empty
  // 'default' label with zero hardware is locked too.
  const labelsLocked =
    hardware.some((device) => !device.label) ||
    (hardware.length === 0 && defaultDevice != null && !defaultDevice.label);

  // The unlock dance: opening the picker with ungranted permission requests
  // the mic, stops the tracks immediately, and re-enumerates — labels only
  // exist after permission. NotAllowedError is recorded as a denial in its
  // own right: it is the ONLY denial signal where the permissions API is
  // absent (Firefox) or the flag lags. Concurrent with the meter's own
  // stream, both getUserMedia calls merge into the browser's single prompt.
  // The labelsLocked + unlockAttempted gates matter most where the
  // permissions API is absent entirely (Firefox): once labels exist, or once
  // the dance ran, re-opening must not prompt again.
  const attemptUnlock = useStableCallback(() => {
    if (!mediaDevicesSupported()) return;
    setUnlockAttempted(true);
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        stream.getTracks().forEach((track) => track.stop());
        setCaptureSucceeded(true);
        setUnlockDenied(false);
      })
      .catch((cause: unknown) => {
        if ((cause as DOMException | null)?.name === 'NotAllowedError') setUnlockDenied(true);
      })
      .finally(() => refresh());
  });

  useEffect(() => {
    if (!open || !mounted || !supported) return;
    if (!devices.length) return;
    if (permission === 'granted' || permission === 'denied' || unlockDenied) return;
    if (!labelsLocked || unlockAttempted) return;
    attemptUnlock();
  }, [
    open,
    mounted,
    supported,
    devices.length,
    permission,
    unlockDenied,
    labelsLocked,
    unlockAttempted,
    attemptUnlock
  ]);

  // A fresh grant clears the remembered denial. Revocation flips the
  // lifecycle: the dance latch resets so the next open re-runs it exactly
  // once. The retry button re-arms both latches explicitly.
  useEffect(() => {
    if (permission === 'granted') {
      setUnlockDenied(false);
      setCaptureSucceeded(true);
    }
    if (permission === 'prompt' || permission === 'denied') {
      setUnlockAttempted(false);
    }
    if (permission === 'denied') setCaptureSucceeded(false);
  }, [permission]);

  const retryUnlock = useCallback(() => {
    setUnlockDenied(false);
    setUnlockAttempted(false);
    attemptUnlock();
  }, [attemptUnlock]);

  // Metering: the selected device, while the popup is open. 'default' passes
  // no deviceId constraint — the constraint {exact: 'default'} is a Chromium
  // quirk, not portable, and the unconstrained default IS the same device.
  // Processing constraints are OFF: the user is comparing hardware, and echo
  // cancellation / AGC level exactly the differences that matter.
  const meterConstraints = useMemo<MediaTrackConstraints>(
    () => ({ echoCancellation: false, noiseSuppression: false, autoGainControl: false }),
    []
  );

  // Re-acquire the meter stream when the device list itself changes: an
  // unplugged 'default' keeps the same canonical id, so the deviceId prop is
  // no signal at all — but the OS default just BECAME another microphone,
  // and the meter must follow it. The epoch rides inside the constraints
  // object identity, the one dependency the stream hook keys on.
  const devicesEpoch = devices;
  const keyedConstraints = useMemo<MediaTrackConstraints>(
    // Fresh identity per epoch — the spread IS the re-acquire signal.
    () => ({ ...meterConstraints }),
    // devices identity flips on every enumeration result — precisely the
    // signal needed. oxlint sees an impossible dependency; the comment IS
    // the justification.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
    [meterConstraints, devicesEpoch]
  );

  const meterActive = open && mounted && supported && !unlockDenied && permission !== 'denied';
  const {
    stream,
    permission: meterPermission,
    error: meterError
  } = useMicrophoneStream({
    active: meterActive,
    deviceId: selected === 'default' ? undefined : selected,
    constraints: keyedConstraints
  });
  // 2048 samples ≈ 42 ms at 48 kHz: speech syllables need a window that wide
  // or the RMS reads as noise-level jitter between phonemes.
  const { binding } = useStreamAnalyser(stream, { fftSize: 2048 });

  // Positive proof beats negative inference: a captured stream means access
  // is NOT denied, whatever an earlier rejection or a lagging permissions
  // flag said. Without this, a denial in one permission lifecycle leaks
  // into the next — the picker strands in the recovery panel forever.
  useEffect(() => {
    if (meterPermission === 'granted') {
      setCaptureSucceeded(true);
      setUnlockDenied(false);
    }
  }, [meterPermission]);

  // Denial is a three-way merge: the permissions API where it exists, the
  // unlock dance's rejection, and the meter stream's rejection — each catches
  // cases the others miss. Generic meter errors (a device vanishing
  // mid-open) are NOT denials: only NotAllowedError is. And every negative
  // signal yields to positive proof of capture.
  const accessDenied =
    !captureSucceeded &&
    (permission === 'denied' ||
      unlockDenied ||
      (meterPermission === 'denied' && meterError?.name === 'NotAllowedError'));

  // Two denial shapes need two different hints: a Firefox prompt dismissal
  // (or any denial where the permissions API cannot tell) is transient —
  // 'Try again' re-prompts for real. A sticky 'denied' in the permissions
  // API (Chrome) will NEVER re-prompt; the only honest recovery is site
  // settings, and the button still re-tries in case the user just fixed it.
  const stickyDenied = permission === 'denied';

  const labelFor = useCallback(
    (device: AudioInputDevice | undefined, position: number): string => {
      if (device?.deviceId === 'default') return labels?.systemDefault ?? 'System default';
      if (device?.label) return device.label;
      return labels?.unnamedDevice?.(position) ?? `Microphone ${position}`;
    },
    [labels]
  );

  const showGroupLabels = Boolean(defaultDevice) && hardware.length > 0;

  // No dead ends anywhere: the popup stays openable in every degraded state
  // so it can explain itself — "no microphone detected — connect one" on an
  // empty machine, "needs a secure context" when unsupported. A disabled
  // trigger with that same copy answers nothing. Pre-mount the control looks
  // enabled either way: the pessimistic initial state must not dim the SSR
  // paint, since hydration corrects within a frame or two.
  const effectiveDisabled = disabled;

  // Trigger copy is a state machine of its own: pre-hydration it must not
  // guess (the server cannot enumerate microphones), pre-first-enumeration
  // it must not panic ("No microphone" flashing for 100 ms on every load of
  // a machine FULL of microphones is the classic defect), and each degraded
  // state says what it is.
  const triggerText = (() => {
    if (!mounted) return labels?.loading ?? 'Microphone…';
    if (!supported) return labels?.unsupported ?? 'Microphone unavailable';
    if (!enumerated) return labels?.loading ?? 'Microphone…';
    if (devices.length === 0) return labels?.noMicrophone ?? 'No microphone';
    const current =
      selected === 'default'
        ? defaultDevice
        : devices.find((device) => device.deviceId === selected);
    const position = current ? hardware.indexOf(current) + 1 : 1;
    return labelFor(current ?? defaultDevice, Math.max(1, position));
  })();

  const meterSensitivity = clampValue(sensitivity, 0.25, 4);

  const renderItem = (device: AudioInputDevice, position: number, rowIndex?: number) => (
    <SelectItem
      key={device.deviceId}
      value={device.deviceId}
      data-slot='mic-selector-item'
      label={labelFor(device, position)}
      // The stagger index follows DISPLAY order down the popup, while
      // `position` numbers the hardware for its fallback name — the two
      // disagree exactly when a default row leads the list, so they are
      // separate inputs.
      style={{ '--row-index': rowIndex ?? position } as CSSProperties}
      // [&>*]:min-w-0 is load-bearing and deliberately not a fix in the
      // select primitive: `select` is a BARE registry dependency — at install
      // time it resolves to the CONSUMER'S own shadcn select, whose ItemText
      // flex wrapper may or may not carry min-w-0 (stock shadcn does not).
      // Without a zero minimum on that middle link, one long device label
      // blows the row out to its max-content width and truncation never
      // engages, whatever the popup cap says. Zeroing every direct child is
      // safe: the absolutely-positioned check indicator is out of flow.
      //
      // The highlight ride: rows answer the hand fast (70ms when the
      // highlight ARRIVES — scanning a list must never feel viscous) and
      // settle slower (120ms when it leaves — the inverse pair, encoded by
      // transition-duration state-chronology: the outgoing transition runs
      // at the state's own duration). Selection itself stays instant — the
      // check appearing is a fact, not a position.
      className='pointer-coarse:py-2.5 [&>*]:min-w-0 transition-colors duration-[120ms] data-highlighted:duration-[70ms] motion-reduce:transition-none'
    >
      <span
        dir='auto'
        title={device.label || undefined}
        className='min-w-0 flex-1 truncate [unicode-bidi:isolate]'
      >
        {labelFor(device, position)}
      </span>
    </SelectItem>
  );

  return (
    <div
      data-slot='mic-selector'
      data-permission={accessDenied ? 'denied' : permission}
      ref={rootRef}
      className={cn('inline-block max-w-full', className)}
      {...props}
    >
      {/* Arrival keyframes — see MIC_SELECTOR_CSS. href+precedence is the
          React 19 hoist-and-dedupe contract: multiple pickers on one page
          cost one stylesheet. */}
      <style href='tapra-mic-selector' precedence='tapra-registry'>
        {MIC_SELECTOR_CSS}
      </style>
      {/* Direction truth travels through the popup: Base UI's positioner
          reads its own DirectionContext, which defaults to LTR when no
          provider wraps the app — without this bridge every logical edge
          (align='start', inline positioning) computes backwards in an
          unprovidered RTL document. React portals propagate context, so
          the body-mounted popup reads it too. */}
      <DirectionProvider direction={direction}>
      <Select
        value={selected}
        onValueChange={(next) => commit(typeof next === 'string' ? next : 'default')}
        open={open}
        onOpenChange={(nextOpen) => setOpen(nextOpen)}
        disabled={effectiveDisabled}
      >
        <SelectTrigger
          data-slot='mic-selector-trigger'
          aria-label={labels?.trigger ?? 'Select microphone'}
          title={triggerText}
          className={cn(
            'w-full max-w-full min-w-48 pointer-coarse:h-10',
            // The interaction triad as one sentence: hover anticipates fast
            // (100ms — the accent tint arrives under the hand), the press
            // commits with the browser-native data-pressed state, and the
            // departure settles slower (150ms at rest) — the inverse pair
            // is pure transition-duration choreography, since the outgoing
            // transition always runs at the OLD state's duration. The
            // primitive carries colors-only transition; this layer is the
            // hover tint itself, which the bare primitive deliberately
            // omits.
            'transition-colors duration-150 hover:bg-accent/50 hover:duration-100 motion-reduce:transition-none',
            // The disclosure chevron: rotates open on the canonical ease,
            // the 200ms travel matching the popup's own open duration —
            // trigger and popup move as one mechanism. Rotation is
            // direction-neutral for a symmetric glyph, so no RTL mirror
            // rule is needed (unlike horizontal chevrons, which are).
            // Targeting: the Icon part is the trigger's LAST direct span
            // (the value wrapper leads it) — the transition must live on
            // it in BOTH states or the close would snap, and the open
            // rotation keys off data-popup-open landing on that same span.
            '[&>span:last-of-type]:transition-[rotate] [&>span:last-of-type]:duration-200 [&>span:last-of-type]:ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:[&>span:last-of-type]:transition-none',
            '[&>span[data-popup-open]]:rotate-180'
          )}
        >
          <span className='flex min-w-0 flex-1 items-center gap-1.5'>
            {accessDenied ? (
              <MicOff aria-hidden='true' className='text-muted-foreground size-3.5 shrink-0' />
            ) : (
              <Mic aria-hidden='true' className='text-muted-foreground size-3.5 shrink-0' />
            )}
            <SelectValue className='min-w-0 flex-1 truncate text-start [unicode-bidi:isolate]'>
              {() => (
                // dir='auto' matches the item rows exactly: a device label is
                // content in the machine's own language, and the trigger must
                // resolve its direction and alignment the same way the open
                // list does — never reorder or re-anchor on selection.
                <span dir='auto' className='[unicode-bidi:isolate]'>
                  {triggerText}
                </span>
              )}
            </SelectValue>
          </span>
        </SelectTrigger>
        {/*
          Width is a contract, not a suggestion. Base UI's positioner
          publishes --available-width (the collision-free space beside the
          trigger); without capping, one pathologically long device name —
          they exist: think ninety-character Windows driver strings —
          stretches the popup to its max-content width, overflows small
          viewports entirely, and truncation never engages because nothing
          constrains the row. The cap chain: available space first, a
          comfortable 24rem ceiling second, so ordinary labels size
          naturally and monster labels truncate with their full text one
          hover-tooltip away. The FLOOR is the anchor's own width — a
          picker that shrinks narrower than its trigger reads as a
          different control, and --anchor-width is snapped to device pixels
          by the positioner, so the two edges align exactly.
        */}
        <SelectContent
          data-slot='mic-selector-content'
          // The popup PORTALS to body: it escapes the subtree whose dir the
          // user flipped, so Floating UI's platform (which reads computed
          // direction) would compute every logical alignment backwards in
          // RTL. Carrying the resolved direction onto the popup itself is
          // the honest fix — the positioned surface declares the writing
          // direction it was computed for, and rows, padding and the meter
          // inside it resolve the same way without any help.
          dir={direction}
          // This control is an instrument popover, not a mac-style menu:
          // the popup HANGS from the trigger edge instead of overlaying it.
          // alignItemWithTrigger would park the selected row over the
          // trigger — hiding the meter header behind the opening rows,
          // undermining the meter's reason to exist, and covering the very
          // control the user is mid-gesture with. Hanging also keeps the
          // trigger visible as the popup's context: you never lose the
          // control you opened.
          alignItemWithTrigger={false}
          align='start'
          className={cn(
            'max-w-[min(24rem,var(--available-width,calc(100vw-1rem)))] min-w-[max(14rem,var(--anchor-width,12rem))]',
            // The disclosure sentence, canonical: open 200ms, close 120ms,
            // one cubic-bezier voice. Scale radiates from the anchor edge —
            // the positioner's --transform-origin var resolves side, align,
            // collision flips AND rtl for us (it is computed from the
            // rendered placement, so a bottom popup growing upward on a
            // flip keeps its origin honest with no selector gymnastics).
            // transition-[scale,opacity], NOT transform: Tailwind v4's
            // scale-* utilities write the standalone `scale` property, and
            // a transform-property list silently drops the scale half of
            // the choreography — the exact half the eye reads.
            'origin-(--transform-origin) transition-[scale,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] data-ending-style:duration-120 motion-reduce:transition-none motion-reduce:duration-0'
          )}
        >
          {mounted && !supported ? (
            <div
              data-slot='mic-selector-unsupported'
              className='flex flex-col items-center gap-1.5 px-4 pt-3 pb-4 text-center'
            >
              <span
                aria-hidden='true'
                className='bg-muted text-muted-foreground mb-0.5 flex size-8 items-center justify-center rounded-lg'
              >
                <MicOff className='size-4' />
              </span>
              {/* dir='auto' on every hint: the copy is a user-supplied prop
                  and the popup inherits the page direction. Without it, an
                  English sentence inside an RTL page resolves its terminal
                  punctuation against the PARAGRAPH direction — the period
                  jumps to the wrong edge, the exact bidi defect this
                  registry exists to prevent. */}
              <p
                dir='auto'
                className='text-muted-foreground m-0 max-w-56 text-xs leading-5 text-balance [unicode-bidi:isolate]'
              >
                {labels?.unsupportedHint ??
                  'Microphone access needs a secure (HTTPS) context and browser media support.'}
              </p>
            </div>
          ) : !enumerated ? (
            // Pre-first-answer the popup shows its own bones: a skeleton
            // meter row and skeleton device rows SHAPE-MATCHED to the real
            // content — same rail positions, same row heights — so the swap
            // to the enumerated truth is content arriving inside a frame,
            // never a layout jump. A single honest word would be calmer
            // copy but worse design: the popover would pop a second time
            // as rows materialize. aria-hidden: the trigger's pending label
            // already carries the state to screen readers, and a skeleton
            // must never announce itself as content.
            <div data-slot='mic-selector-enumerating' aria-hidden='true'>
              <div className='border-border mb-1 flex items-center gap-2 border-b px-2 pt-2 pb-2.5'>
                <div className='bg-muted h-2 w-14 shrink-0 animate-pulse rounded-full motion-reduce:animate-none' />
                <div className='bg-muted h-1.5 flex-1 animate-pulse rounded-full motion-reduce:animate-none' />
              </div>
              {[68, 88, 76].map((width, index) => (
                <div key={index} className='flex items-center gap-1.5 px-2 py-[7px]'>
                  <div
                    className='bg-muted h-3 animate-pulse rounded-full motion-reduce:animate-none'
                    style={{ width: `${width}px` }}
                  />
                </div>
              ))}
            </div>
          ) : accessDenied ? (
            // The recovery panel is a composed sentence, not scattered
            // parts: glyph tile → what happened → what to do → the action.
            // Centered because this panel IS the popup's content, and
            // left-anchored fragments read as a broken list rather than a
            // state. dir='auto' per text block: user-supplied copy re-
            // resolves against its own language inside an RTL page.
            <div
              data-slot='mic-selector-permission'
              className='flex flex-col items-center gap-1.5 px-4 pt-3 pb-4 text-center'
            >
              <span
                aria-hidden='true'
                // The destructive wash is an alpha of the CORE destructive
                // token, not a tint token: --destructive-tint is a docs-app
                // brand extension, and registry components may only read
                // core shadcn tokens with fallbacks. 10% ink on any theme's
                // destructive reads as the same quiet warning.
                className='bg-destructive/10 text-destructive mb-0.5 flex size-8 items-center justify-center rounded-lg'
              >
                <MicOff className='size-4' />
              </span>
              <p dir='auto' className='m-0 text-sm font-medium [unicode-bidi:isolate]'>
                {labels?.permissionDenied ?? 'Microphone access blocked'}
              </p>
              <p
                dir='auto'
                className='text-muted-foreground m-0 max-w-56 text-xs leading-5 text-balance [unicode-bidi:isolate]'
              >
                {stickyDenied
                  ? (labels?.permissionDeniedHint ??
                    'Re-enable microphone access in your browser’s site settings, then try again.')
                  : (labels?.permissionRetryHint ??
                    'The prompt was dismissed — use Try again to allow microphone access.')}
              </p>
              <button
                type='button'
                data-slot='mic-selector-retry'
                onClick={retryUnlock}
                // The full triad sentence on the one action this panel
                // offers: hover tint in fast (100ms), press scale on the
                // 110ms commitment, everything releasing on the micro
                // duration — one continuous gesture, canonical ease.
                className='border-border hover:bg-accent focus-visible:ring-ring/50 mt-1 inline-flex h-8 items-center rounded-md border bg-transparent px-3 text-xs font-medium transition-[background-color,border-color,scale] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:duration-100 focus-visible:ring-3 focus-visible:outline-none active:scale-[0.97] active:duration-[110ms] motion-reduce:transition-none motion-reduce:active:scale-100 pointer-coarse:h-10 pointer-coarse:px-3.5 pointer-coarse:text-sm'
              >
                {labels?.tryAgain ?? 'Try again'}
              </button>
            </div>
          ) : devices.length === 0 ? (
            <div
              data-slot='mic-selector-empty'
              className='flex flex-col items-center gap-1.5 px-4 pt-3 pb-4 text-center'
            >
              <span
                aria-hidden='true'
                className='bg-muted text-muted-foreground mb-0.5 flex size-8 items-center justify-center rounded-lg'
              >
                <Mic className='size-4' />
              </span>
              <p
                dir='auto'
                className='text-muted-foreground m-0 max-w-56 text-xs leading-5 text-balance [unicode-bidi:isolate]'
              >
                {labels?.emptyHint ??
                  'No microphone detected — connect one and it appears here automatically.'}
              </p>
            </div>
          ) : (
            <>
              {/* The meter lives in the dropdown header on purpose: it is a
                  decision tool — speak while switching and pick the mic that
                  moves — not decoration for the closed control. The caption
                  is instrument microtype: mono, uppercase, tracked — the
                  register real measuring equipment uses for its legends,
                  small enough to never compete with the device names that
                  are the popup's actual reading content. */}
              <div
                data-slot='mic-selector-meter-row'
                className='border-border mb-1 flex items-center gap-2.5 border-b px-2 pt-2 pb-2.5'
              >
                <span className='text-muted-foreground shrink-0 font-mono text-[10px] font-medium tracking-[0.08em] uppercase select-none'>
                  {labels?.meter ?? 'Input level'}
                </span>
                <MicLevelMeter
                  binding={binding}
                  sensitivity={meterSensitivity}
                  live={stream != null}
                  stateOn={labels?.meterSignal ?? 'Receiving audio'}
                  stateOff={labels?.meterSilent ?? 'No signal'}
                />
              </div>
              {defaultDevice && (
                <SelectGroup>
                  {showGroupLabels && (
                    // Instrument microtype, matched to the meter caption —
                    // group labels are equipment legends, not menu text.
                    <SelectLabel className='font-mono text-[10px] font-medium tracking-[0.08em] uppercase'>
                      {labels?.systemGroup ?? 'System'}
                    </SelectLabel>
                  )}
                  {renderItem(defaultDevice, 1)}
                </SelectGroup>
              )}
              {hardware.length > 0 && (
                <SelectGroup>
                  {showGroupLabels && (
                    <SelectLabel className='font-mono text-[10px] font-medium tracking-[0.08em] uppercase'>
                      {labels?.inputsGroup ?? 'Inputs'}
                    </SelectLabel>
                  )}
                  {/* The hardware cascade continues after the default row:
                      stagger indices must be monotonic down the list or two
                      rows arrive in the same frame. The fallback-name
                      position stays index + 1 — hardware numbering does not
                      count the system alias, only physical inputs. */}
                  {hardware.map((device, index) =>
                    renderItem(device, index + 1, index + (defaultDevice ? 2 : 1))
                  )}
                </SelectGroup>
              )}
              {labelsLocked && !captureSucceeded && permission !== 'granted' && (
                <div
                  data-slot='mic-selector-locked'
                  className='border-border mt-1 flex items-center gap-2 border-t px-2 pt-2 pb-1.5'
                >
                  {/* The lock glyph is the state in miniature: the footer is
                      one glanceable sentence — locked names, pending grant. */}
                  <Lock
                    aria-hidden='true'
                    className='text-muted-foreground size-3 shrink-0'
                  />
                  <p
                    dir='auto'
                    className='text-muted-foreground m-0 text-[11px] leading-4 [unicode-bidi:isolate]'
                  >
                    {labels?.labelsLockedHint ??
                      'Device names appear once microphone access is allowed.'}
                  </p>
                </div>
              )}
            </>
          )}
        </SelectContent>
      </Select>
      </DirectionProvider>
    </div>
  );
}
