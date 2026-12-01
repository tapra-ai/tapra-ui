'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * Stable function identity over a changing callback. Memoized children and
 * long-lived subscriptions (audio graphs, scroll listeners) must never tear
 * down because a parent passed an inline arrow: they capture this instead and
 * always invoke the latest render's closure.
 *
 * The ref syncs in a passive effect, not during render: mutating a ref in
 * the render phase is unsafe under concurrent rendering (an abandoned render
 * would still leak its closure) and is flagged by the React Compiler lint
 * preset — and this hook ships to consumers who may compile. The one-frame
 * lag is invisible in practice: subscriptions that need the callback attach
 * in effects of their own, which run after this one when the stable callback
 * is captured deeper in the tree (child effects fire first).
 *
 * Why not React 19's useEffectEvent: an Effect Event is legally callable
 * ONLY from inside effects — React throws when one escapes into an event
 * handler or a render-passed closure. This hook's whole purpose is the
 * opposite direction: a stable function handed to non-effect code (media
 * element listeners, canvas loops, imperative child APIs, memoized
 * children's props). The ref-and-effect pattern remains the correct tool
 * for that job in every React version.
 */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const ref = useRef(callback);
  useEffect(() => {
    ref.current = callback;
  });
  return useCallback((...args: Args) => ref.current(...args), []);
}
