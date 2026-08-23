/**
 * Worker-backed simulation runner.
 *
 * Keeps a small pool of workers and a per-scenario queue, so editing a
 * parameter cancels nothing already finished but supersedes any in-flight run
 * for the same scenario. Results are held at reduced opacity while a new run is
 * in flight rather than being torn down — no skeleton flash, no layout jump.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Assumptions } from '../sim/assumptions.ts';
import type { ScenarioConfig } from '../sim/scenarioConfig.ts';
import type { RunComplete, RunRequest, WorkerOut } from '../sim/worker.ts';
// Imported as an inlined worker so the whole app can also be bundled into a
// single self-contained HTML file, which is how it gets hosted for people who
// cannot run a dev server. Vite inlines the worker as a blob URL; there is no
// separate .js file to fetch at runtime.
import SimWorker from '../sim/worker.ts?worker&inline';

export type RunStatus = 'idle' | 'queued' | 'running' | 'done' | 'error';

export interface SlotState {
  status: RunStatus;
  progress: number;
  result: RunComplete | null;
  error: string | null;
  /** True when the held result is from an older configuration. */
  stale: boolean;
}

const POOL_SIZE = 2;

export function useSimRunner() {
  const [slots, setSlots] = useState<Record<string, SlotState>>({});
  const workersRef = useRef<Worker[]>([]);
  const busyRef = useRef<(string | null)[]>([]);
  const queueRef = useRef<{ id: string; req: RunRequest }[]>([]);
  const requestIdRef = useRef(1);
  /** Latest request id issued per scenario — older completions are discarded. */
  const latestRef = useRef<Record<string, number>>({});

  const pump = useCallback(() => {
    for (let w = 0; w < workersRef.current.length; w++) {
      if (busyRef.current[w]) continue;
      const next = queueRef.current.shift();
      if (!next) return;
      busyRef.current[w] = next.id;
      setSlots((s) => ({ ...s, [next.id]: { ...s[next.id], status: 'running', progress: 0 } }));
      workersRef.current[w].postMessage(next.req);
    }
  }, []);

  useEffect(() => {
    const workers: Worker[] = [];
    for (let i = 0; i < POOL_SIZE; i++) {
      const w = new SimWorker();
      const slot = i;
      w.onmessage = (e: MessageEvent<WorkerOut>) => {
        const msg = e.data;
        const id = busyRef.current[slot];
        if (!id) return;
        if (msg.type === 'progress') {
          if (latestRef.current[id] !== msg.requestId) return;
          setSlots((s) => ({ ...s, [id]: { ...s[id], progress: msg.fraction } }));
          return;
        }
        busyRef.current[slot] = null;
        if (latestRef.current[id] === msg.requestId) {
          if (msg.type === 'complete') {
            setSlots((s) => ({
              ...s,
              [id]: { status: 'done', progress: 1, result: msg, error: null, stale: false },
            }));
          } else {
            setSlots((s) => ({
              ...s,
              [id]: { ...s[id], status: 'error', progress: 1, error: msg.message, stale: false },
            }));
          }
        }
        pump();
      };
      w.onerror = (err) => {
        const id = busyRef.current[slot];
        busyRef.current[slot] = null;
        if (id) {
          setSlots((s) => ({
            ...s,
            [id]: { ...s[id], status: 'error', error: err.message || 'Worker failed', stale: false },
          }));
        }
        pump();
      };
      workers.push(w);
    }
    workersRef.current = workers;
    busyRef.current = new Array(POOL_SIZE).fill(null);
    return () => {
      for (const w of workers) w.terminate();
      workersRef.current = [];
    };
  }, [pump]);

  const run = useCallback(
    (id: string, scenario: ScenarioConfig, assumptions: Assumptions) => {
      const requestId = requestIdRef.current++;
      latestRef.current[id] = requestId;
      // Drop any queued run for the same scenario — only the newest matters.
      queueRef.current = queueRef.current.filter((q) => q.id !== id);
      queueRef.current.push({
        id,
        req: { type: 'run', requestId, scenario, assumptions },
      });
      setSlots((s) => ({
        ...s,
        [id]: {
          status: 'queued',
          progress: 0,
          result: s[id]?.result ?? null,
          error: null,
          stale: Boolean(s[id]?.result),
        },
      }));
      pump();
    },
    [pump],
  );

  const drop = useCallback((id: string) => {
    queueRef.current = queueRef.current.filter((q) => q.id !== id);
    delete latestRef.current[id];
    setSlots((s) => {
      const next = { ...s };
      delete next[id];
      return next;
    });
  }, []);

  return { slots, run, drop };
}

export const EMPTY_SLOT: SlotState = {
  status: 'idle',
  progress: 0,
  result: null,
  error: null,
  stale: false,
};
