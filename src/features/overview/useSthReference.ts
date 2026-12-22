import { useEffect, useState } from 'react';
import { newerSthReference, readSthReference, STH_REFERENCE_PATH, type SthReference } from './sthReference';

// Local to the data-source panel. Never populate the model, historical series or order store.
export function useSthReference(enabled: boolean, primaryDate: string | null | undefined, now: number) {
  const [value, setValue] = useState<SthReference | null | undefined>();
  const windowId = Math.floor(now / 3600_000);
  useEffect(() => {
    if (!enabled) {
      setValue(undefined);
      return;
    }
    const controller = new AbortController();
    async function load() {
      try {
        const reply = await fetch(STH_REFERENCE_PATH, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
          credentials: 'omit',
        });
        const ref = reply.ok ? readSthReference(await reply.json(), Date.now()) : null;
        if (!controller.signal.aborted) setValue(ref);
      } catch {
        if (!controller.signal.aborted) setValue(null);
      }
    }
    void load();
    return () => controller.abort();
  }, [enabled, windowId]);
  return {
    loading: enabled && value === undefined,
    ref: enabled ? newerSthReference(value, primaryDate, now) : null,
  };
}
