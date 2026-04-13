import { useState, useEffect } from 'react';
import { store, PanelState } from '../store';

/**
 * Subscribe to a slice of the panel store.
 *
 * Pass a stable selector (wrap in `useCallback` with `[]` deps) to avoid
 * re-subscribing on every render. The hook uses `Object.is` to skip
 * updates when the selected value hasn't changed referentially.
 */
export function useStore<T>(selector: (state: PanelState) => T): T {
  const [value, setValue] = useState<T>(() => selector(store.getState()));

  useEffect(() => {
    const unsubscribe = store.subscribe(() => {
      const next = selector(store.getState());
      setValue((prev) => (Object.is(prev, next) ? prev : next));
    });
    return unsubscribe;
  }, [selector]);

  return value;
}
