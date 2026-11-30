'use client';

import { useCallback, useRef } from 'react';

/**
 * Stable function identity over a changing callback. Memoized children and
 * long-lived subscriptions (audio graphs, scroll listeners) must never tear
 * down because a parent passed an inline arrow: they capture this instead and
 * always invoke the latest render's closure.
 */
export function useStableCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result
): (...args: Args) => Result {
  const ref = useRef(callback);
  ref.current = callback;
  return useCallback((...args: Args) => ref.current(...args), []);
}
