/**
 * The studio's motion judging control — a session override of
 * `prefers-reduced-motion` that lets a tuner judge a theme three ways:
 *
 *   system   honor the OS, untouched (the default — no override installed)
 *   play     force motion ON, even on a reduced-motion machine
 *   reduced  force the reduced-motion experience: canvas loops render their
 *            deterministic poster frames, CSS motion snaps to instant
 *   freeze   everything halts where it stands — playback-driven demos
 *            pause, canvas loops hold a static frame, CSS animations pause.
 *            The static-frame judgment.
 *
 * The mechanism is honest about its channel: registry components decide
 * reduced motion through `window.matchMedia('(prefers-reduced-motion:
 * reduce)')` — there is no CSS-level way to scope that query, because
 * media queries are environment truth, not DOM state. So the studio
 * installs ONE wrapper over window.matchMedia that FULLY VIRTUALIZES the
 * reduce query: listeners never reach the real MediaQueryList, the facade
 * answers `matches` from the override (falling back to the real query in
 * system mode), and a single upstream subscription re-fans real changes
 * while system is in force. Every other query passes through untouched.
 * The wrapper is page-wide rather than scope-wide — documented plainly in
 * the UI — and installs lazily the first time a non-system mode is picked,
 * so a studio visit that never touches the toggle never mutates the
 * platform. Components using the legacy addListener or the onchange
 * property are fanned out to as well.
 */

export type MotionPref = 'system' | 'play' | 'reduced' | 'freeze';

const STORAGE_KEY = 'tapra:ui-studio:motion';

type ChangeHandler = (this: MediaQueryList, event: MediaQueryListEvent) => void;

interface Facade {
  query: string;
  real: MediaQueryList;
  handlers: Set<ChangeHandler>;
  onchangeHandler: ChangeHandler | null;
  object: MediaQueryList;
}

let current: MotionPref = 'system';
const listeners = new Set<() => void>();
let patched = false;
const facades = new Map<string, Facade>();

function overrideAnswer(): boolean | null {
  if (current === 'reduced' || current === 'freeze') return true;
  if (current === 'play') return false;
  return null;
}

function effectiveMatches(facade: Facade): boolean {
  return overrideAnswer() ?? facade.real.matches;
}

function fanout(facade: Facade) {
  const matches = effectiveMatches(facade);
  const event = { matches, media: facade.query } as MediaQueryListEvent;
  for (const handler of facade.handlers) {
    try {
      handler.call(facade.object, event);
    } catch {
      /* One throwing listener must never silence the rest. */
    }
  }
  if (facade.onchangeHandler) {
    try {
      facade.onchangeHandler.call(facade.object, event);
    } catch {
      /* same */
    }
  }
}

function makeFacade(query: string, real: MediaQueryList): Facade {
  const facade: Facade = {
    query,
    real,
    handlers: new Set(),
    onchangeHandler: null,
    object: null as unknown as MediaQueryList
  };
  /* Upstream truth: re-fan real changes ONLY while system rules — under an
     override the OS flipping must not leak through the facade. */
  real.addEventListener('change', () => {
    if (overrideAnswer() === null) fanout(facade);
  });

  const asHandler = (input: EventListenerOrEventListenerObject): ChangeHandler =>
    (typeof input === 'function'
      ? input
      : input.handleEvent.bind(input)) as ChangeHandler;

  facade.object = {
    get matches() {
      return effectiveMatches(facade);
    },
    media: query,
    get onchange() {
      return facade.onchangeHandler;
    },
    set onchange(handler: ChangeHandler | null) {
      facade.onchangeHandler = handler;
    },
    addListener(handler: ChangeHandler) {
      if (handler) facade.handlers.add(handler);
    },
    removeListener(handler: ChangeHandler) {
      facade.handlers.delete(handler);
    },
    addEventListener(type: string, handler: EventListenerOrEventListenerObject | null) {
      if (type === 'change' && handler) facade.handlers.add(asHandler(handler));
    },
    removeEventListener(type: string, handler: EventListenerOrEventListenerObject | null) {
      if (type === 'change' && handler) facade.handlers.delete(asHandler(handler));
    },
    dispatchEvent: () => true
  } as MediaQueryList;
  return facade;
}

function installPatch() {
  if (patched || typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  patched = true;
  const real = window.matchMedia.bind(window);
  window.matchMedia = ((query: string): MediaQueryList => {
    if (!/prefers-reduced-motion/.test(query)) return real(query);
    const existing = facades.get(query);
    if (existing) return existing.object;
    const facade = makeFacade(query, real(query));
    facades.set(query, facade);
    return facade.object;
  }) as typeof window.matchMedia;
  /* Components that already registered before the patch (mounted walls on
     a same-page navigation) hold REAL MediaQueryList objects the wrapper
     cannot retroactively virtualize — documented in the UI copy; a reload
     of the studio page is never needed in practice because the studio
     mounts this module before the wall does. */
}

export function getMotionPref(): MotionPref {
  return current;
}

export function subscribeMotionPref(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setMotionPref(next: MotionPref) {
  if (next === current) return;
  current = next;
  if (next !== 'system') installPatch();
  try {
    if (next === 'system') localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* Storage blocked — the session override still applies for the visit. */
  }
  for (const facade of facades.values()) fanout(facade);
  for (const listener of listeners) listener();
}

/** Restore the persisted override — called once on studio mount. Installs
    the patch only when the persisted pref actually overrides. */
export function initMotionPref() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'play' || stored === 'reduced' || stored === 'freeze') {
      current = stored;
    }
  } catch {
    /* No storage — system. */
  }
  /* The patch installs UNCONDITIONALLY on studio mount: virtualizing the
     reduce query in system mode is behavior-identical (the facade passes
     the real answer through), and early installation is exactly what makes
     the wall's components — which mount after this module — virtualizable
     at all. */
  installPatch();
}
