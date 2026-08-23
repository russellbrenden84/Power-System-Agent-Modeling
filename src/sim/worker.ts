/**
 * Simulation web worker.
 *
 * Runs the scenario and its paired counterfactual off the main thread so the UI
 * stays responsive on a 5,000-agent, 72-hour run. Typed arrays are transferred
 * rather than copied.
 */

import { runSimulation, type RunResult } from './engine.ts';
import { computeDelta, computeMetrics, type Delta, type Metrics } from './metrics.ts';
import { buildNarrative, type NarrativeSection } from './narrative.ts';
import { toCounterfactual, type ScenarioConfig } from './scenarioConfig.ts';
import type { Assumptions } from './assumptions.ts';

export interface RunRequest {
  type: 'run';
  requestId: number;
  scenario: ScenarioConfig;
  assumptions: Assumptions;
}

export interface RunProgress {
  type: 'progress';
  requestId: number;
  fraction: number;
  phase: 'counterfactual' | 'scenario';
}

export interface RunComplete {
  type: 'complete';
  requestId: number;
  result: RunResult;
  counterfactual: RunResult;
  metrics: Metrics;
  counterfactualMetrics: Metrics;
  delta: Delta;
  narrative: NarrativeSection[];
  totalMs: number;
}

export interface RunError {
  type: 'error';
  requestId: number;
  message: string;
}

export type WorkerOut = RunProgress | RunComplete | RunError;

self.onmessage = (e: MessageEvent<RunRequest>) => {
  const msg = e.data;
  if (msg.type !== 'run') return;
  const t0 = Date.now();
  try {
    const post = (m: WorkerOut) => (self as unknown as Worker).postMessage(m);

    const cf = runSimulation(toCounterfactual(msg.scenario), msg.assumptions, (f) =>
      post({ type: 'progress', requestId: msg.requestId, fraction: f * 0.45, phase: 'counterfactual' }),
    );
    const result = runSimulation(msg.scenario, msg.assumptions, (f) =>
      post({
        type: 'progress',
        requestId: msg.requestId,
        fraction: 0.45 + f * 0.5,
        phase: 'scenario',
      }),
    );

    const metrics = computeMetrics(result);
    const cfMetrics = computeMetrics(cf);
    const delta = computeDelta(metrics, cfMetrics);
    const narrative = buildNarrative(msg.scenario, result, metrics, cfMetrics, delta);

    post({
      type: 'complete',
      requestId: msg.requestId,
      result,
      counterfactual: cf,
      metrics,
      counterfactualMetrics: cfMetrics,
      delta,
      narrative,
      totalMs: Date.now() - t0,
    });
  } catch (err) {
    (self as unknown as Worker).postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err),
    } satisfies RunError);
  }
};
