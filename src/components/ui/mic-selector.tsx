'use client';

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from 'react';

import { cn } from '@/lib/utils';
import { clamp01 } from '@/lib/voice-core';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { useMicrophoneStream, useStreamAnalyser } from '@/hooks/use-audio-analyser';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';

/**
 * Microphone picker with live metering — the control every voice surface
 * needs and nobody ships correctly.
 *
 * What makes this hard, and how it is solved here:
 *
 * - Labels are a permission artifact, not data. Before the user grants mic
 *   access, enumerateDevices returns devices with EMPTY labels (and in some
 *   browsers empty ids). So opening the picker triggers exactly one
 *   getUserMedia, stops its tracks immediately, and re-enumerates — the
 *   standard unlock dance — while a permissions-API watch keeps the state
 *   honest afterward.
 * - The meter is a decision tool, not decoration: it lives in the dropdown
 *   header so users can SPEAK while switching devices and pick the mic that
 *   actually moves. It meters the currently selected device through the
 *   shared injection contract (useMicrophoneStream + useStreamAnalyser) and
 *   writes widths imperatively — zero React renders per frame.
 * - The 'default' alias is real: Chromium exposes a synthetic deviceId
 *   'default' that follows the OS default input; Firefox/Safari do not.
 *   The canonical empty string is normalized to 'default' so controlled
 *   values are stable across browsers, and auto-selection prefers the alias
 *   when present, the first device otherwise.
 * - Insecure contexts and SSR are first-class: no navigator.mediaDevices
 *   means a disabled, labeled control — never a throw.
 */

/* ------------------------------------------------------------------------ */
/* Device enumeration hook                                                   */
/* ------------------------------------------------------------------------ */

export interface AudioInputDevice {
  deviceId: string;
  /** The browser-reported label — EMPTY until mic permission is granted. */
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

/**
 * Enumerate audio input devices, permission-aware and devicechange-reactive.
 *
 * Never throws: unsupported environments yield `supported: false` and an
 * empty list. `refresh` is stable and safe to call from anywhere — unlock
 * flows re-enumerate through it after permission flips.
 */
export function useAudioInputDevices(): {
  devices: AudioInputDevice[];
  permission: MicLabelPermission;
  supported: boolean;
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

  const refresh = useStableCallback(() => {
    if (!mediaDevicesSupported()) {
      setSupported(false);
      setPermission('unsupported');
      return;
    }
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
          inputs.push({ deviceId: id, label: device.label, groupId: device.groupId });
        }
        setDevices(inputs);
      })
      .catch(() => setDevices([]));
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
    // only signal — there is no per-device event.
    const onDeviceChange = () => refresh();
    navigator.mediaDevices.addEventListener?.('devicechange', onDeviceChange);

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
      navigator.mediaDevices.removeEventListener?.('devicechange', onDeviceChange);
      permissionStatus?.removeEventListener('change', onPermissionChange);
    };
  }, [refresh]);

  return { devices, permission, supported, refresh };
}

/* ------------------------------------------------------------------------ */
/* Level meter                                                               */
/* ------------------------------------------------------------------------ */

/**
 * Single width-driven level bar. Width writes are layout dirt, but bounded:
 * one tiny element inside a popup, once per frame, and exactly what the spec
 * of this control asks for. The fill anchors to the inline-start edge — a
 * meter filling toward the reading direction is the correct bidi behavior
 * here (unlike media time, loudness has no physical direction, so logical it is).
 */
function MicLevelMeter({
  binding,
  className
}: {
  binding: ReturnType<typeof useStreamAnalyser>['binding'];
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const scratchRef = useRef<Float32Array<ArrayBuffer> | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let raf = 0;
    let running = false;
    let inView = true;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!scratchRef.current) {
      scratchRef.current = new Float32Array(1024) as Float32Array<ArrayBuffer>;
    }
    let smoothed = 0;

    const tick = () => {
      const live = bindingRef.current;
      let level = 0;
      if (live?.node) {
        live.readTimeDomain(scratchRef.current!);
        level = clamp01(live.level() * 2.4);
      }
      // Peak-follow: rise instantly, decay gently.
      smoothed = Math.max(level, smoothed - 0.03);
      const fill = fillRef.current;
      if (fill) fill.style.width = `${(clamp01(smoothed) * 100).toFixed(1)}%`;
    };

    const loop = () => {
      tick();
      if (running) raf = requestAnimationFrame(loop);
    };
    const evaluate = () => {
      const shouldRun = !document.hidden && inView && !reduced;
      if (shouldRun && !running) {
        running = true;
        raf = requestAnimationFrame(loop);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
      if (reduced) tick();
    };

    const observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? true;
      evaluate();
    });
    observer.observe(root);
    document.addEventListener('visibilitychange', evaluate);
    evaluate();

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', evaluate);
    };
  }, []);

  return (
    <div
      data-slot='mic-selector-meter'
      ref={rootRef}
      className={cn('h-1 flex-1 overflow-hidden rounded-full bg-muted', className)}
    >
      <div
        ref={fillRef}
        className='h-full rounded-full bg-[var(--voice-user,var(--primary))]'
        style={{ width: '0%' }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------------ */
/* MicSelector                                                               */
/* ------------------------------------------------------------------------ */

export interface MicSelectorLabels {
  /** aria-label of the trigger. Default "Select microphone". */
  trigger?: string;
  /** Display text of the system-default entry. Default "System default". */
  systemDefault?: string;
  /** Fallback name for a device with an empty (pre-permission) label.
      Receives the 1-based enumeration index. Default `Microphone ${index}`. */
  unnamedDevice?: (index: number) => string;
  /** Trigger text when no input devices exist. Default "No microphone". */
  noMicrophone?: string;
  /** Trigger text in unsupported/insecure contexts. Default "Microphone unavailable". */
  unsupported?: string;
  /** Meter caption while listening. Default "Input level". */
  meter?: string;
  /** Meter caption when permission was denied. Default "Permission denied". */
  permissionDenied?: string;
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
  disabled?: boolean;
  className?: string;
  labels?: MicSelectorLabels;
}

/** Canonical id: browsers are inconsistent about '' vs 'default'. */
export function canonicalDeviceId(id: string | undefined | null): string {
  if (!id) return 'default';
  return id;
}

export function MicSelector({
  value,
  defaultValue,
  onValueChange,
  disabled = false,
  className,
  labels,
  ...props
}: MicSelectorProps) {
  const { devices, permission, supported, refresh } = useAudioInputDevices();
  const [open, setOpen] = useState(false);
  const [internal, setInternal] = useState(() => canonicalDeviceId(defaultValue));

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

  // The unlock dance: opening the picker with ungranted permission requests
  // the mic ONCE, stops the tracks immediately, and re-enumerates — labels
  // only exist after permission. A denial is not retried on every open; the
  // permissions watch reports it and the meter says so instead.
  const attemptedUnlockRef = useRef(false);
  useEffect(() => {
    if (!open || !supported) return;
    if (permission === 'granted' || permission === 'denied') return;
    if (attemptedUnlockRef.current) return;
    attemptedUnlockRef.current = true;
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        stream.getTracks().forEach((track) => track.stop());
      })
      .catch(() => undefined)
      .finally(() => refresh());
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react-hooks/exhaustive-deps
  }, [open, supported, permission]);

  // Re-arm the one-shot unlock when permission resets (browser UI revocation).
  useEffect(() => {
    if (permission !== 'denied') attemptedUnlockRef.current = false;
  }, [permission]);

  // Metering: the selected device, while the popup is open. 'default' passes
  // no deviceId constraint — the constraint {exact: 'default'} is a Chromium
  // quirk, not portable, and the unconstrained default IS the same device.
  const meterActive = open && supported && permission !== 'denied';
  const { stream } = useMicrophoneStream({
    active: meterActive,
    deviceId: selected === 'default' ? undefined : selected
  });
  const { binding } = useStreamAnalyser(stream);

  const labelFor = useCallback(
    (deviceId: string): string => {
      if (deviceId === 'default') return labels?.systemDefault ?? 'System default';
      const index = devices.findIndex((device) => device.deviceId === deviceId);
      const device = index >= 0 ? devices[index] : undefined;
      if (device?.label) return device.label;
      const position = index >= 0 ? index + 1 : 1;
      return labels?.unnamedDevice?.(position) ?? `Microphone ${position}`;
    },
    [devices, labels]
  );

  const effectiveDisabled = disabled || !supported || devices.length === 0;
  // SelectValue's children render prop overrides its placeholder entirely,
  // so the empty/unsupported copy must resolve inside it.
  const triggerText = useCallback(
    (current: unknown): string => {
      if (!supported) return labels?.unsupported ?? 'Microphone unavailable';
      if (devices.length === 0) return labels?.noMicrophone ?? 'No microphone';
      return labelFor(String(current ?? 'default'));
    },
    [supported, devices, labelFor, labels]
  );

  return (
    <div data-slot='mic-selector' className={cn('inline-block', className)} {...props}>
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
          className='w-full min-w-48'
        >
          <SelectValue>{triggerText}</SelectValue>
        </SelectTrigger>
        <SelectContent data-slot='mic-selector-content'>
          {/* The meter lives in the dropdown header on purpose: it is a
              decision tool — speak while switching and pick the mic that
              moves — not decoration for the closed control. */}
          <div className='border-border mb-1 flex items-center gap-2 border-b px-2 pt-1.5 pb-2'>
            <span className='text-muted-foreground shrink-0 text-xs'>
              {permission === 'denied'
                ? (labels?.permissionDenied ?? 'Permission denied')
                : (labels?.meter ?? 'Input level')}
            </span>
            <MicLevelMeter binding={binding} />
          </div>
          {devices.map((device, index) => (
            <SelectItem key={device.deviceId} value={device.deviceId} data-slot='mic-selector-item'>
              <span dir='auto' className='min-w-0 flex-1 truncate'>
                {device.deviceId === 'default'
                  ? (labels?.systemDefault ?? 'System default')
                  : device.label ||
                    (labels?.unnamedDevice?.(index + 1) ?? `Microphone ${index + 1}`)}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
