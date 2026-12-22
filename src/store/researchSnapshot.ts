import { create } from 'zustand';
import { EDGE_WORKER_BASE } from '../lib/edgeConfig';
import { readSpotSnapshot, type Reading } from '../domain/quant/spotSnapshot';

export const useResearchSnapshot = create<{
  reading: Reading | null;
  pending: boolean;
  failed: boolean;
}>(() => ({ reading: null, pending: true, failed: false }));

let reload = () => {};
export const refreshSnapshot = () => reload();
export function startSnapshotFeed() {
  let stopped = false,
    request: AbortController | undefined;
  let wire: unknown;
  const publish = useResearchSnapshot.setState;
  const load = async () => {
    if (stopped || request || document.hidden) return;
    publish({ pending: true });
    request = new AbortController();
    const timeout = window.setTimeout(() => request?.abort(), 12000);
    try {
      const response = await fetch(EDGE_WORKER_BASE + '/api/v1/public/snapshot', {
        signal: request.signal,
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) throw Error('snapshot');
      const data: unknown = await response.json();
      if (!stopped) {
        wire = data;
        publish({ reading: readSpotSnapshot(data), failed: false, pending: false });
      }
    } catch {
      if (!stopped) {
        wire = undefined;
        publish({ reading: null, failed: true, pending: false });
      }
    } finally {
      clearTimeout(timeout);
      request = undefined;
    }
  };
  const expire = () => {
    if (wire && useResearchSnapshot.getState().reading?.gate) {
      const reading = readSpotSnapshot(wire);
      if (!reading.gate) publish({ reading });
    }
  };
  reload = load;
  const resume = () => {
    expire();
    void load();
  };
  resume();
  const poll = window.setInterval(load, 120000);
  const clock = window.setInterval(expire, 15000);
  document.addEventListener('visibilitychange', resume);
  return () => {
    stopped = true;
    clearInterval(poll);
    clearInterval(clock);
    request?.abort();
    document.removeEventListener('visibilitychange', resume);
    reload = () => {};
  };
}
