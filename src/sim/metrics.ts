/**
 * Planning metrics derived from a run, and the paired comparison against the
 * scenario's own counterfactual.
 */

import { DT_HOURS, STEPS_PER_HOUR } from './exogenous.ts';
import type { RunResult } from './engine.ts';
import type { Violation } from './types.ts';

export interface Metrics {
  peakMw: number;
  peakStep: number;
  minMw: number;
  meanMw: number;
  energyMwh: number;
  /** Average load ÷ peak load. Higher is a better-utilised system. */
  loadFactor: number;
  /**
   * System peak ÷ the sum of every customer's own non-coincident peak. Values
   * near 1 mean the population is moving in lockstep; a healthy diversified
   * residential feeder sits well below that.
   */
  coincidenceFactor: number;
  maxRamp15Mw: number;
  maxRamp15Step: number;
  maxRampHourMw: number;
  minVoltagePu: number;
  maxVoltagePu: number;
  peakFeederLoadingPct: number;
  violations: { thermal: number; overvoltage: number; undervoltage: number; ramp: number };
  criticalViolations: number;
  pvCurtailedMwh: number;
  pvTrippedMwh: number;
  evUnservedMwh: number;
  maxTrippedPv: number;
  /** Steps where the load stack shows a secondary peak after the main one. */
  secondaryPeakMw: number;
  secondaryPeakStep: number;
}

function argmax(x: Float32Array): number {
  let bi = 0;
  let bv = -Infinity;
  for (let i = 0; i < x.length; i++)
    if (x[i] > bv) {
      bv = x[i];
      bi = i;
    }
  return bi;
}

export function computeMetrics(r: RunResult): Metrics {
  const n = r.steps;
  const net = r.systemNetMw;

  const peakStep = argmax(net);
  const peakMw = net[peakStep];
  let minMw = Infinity;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    minMw = Math.min(minMw, net[i]);
    sum += net[i];
  }
  const meanMw = sum / n;
  const energyMwh = sum * DT_HOURS;

  // Ramps.
  let maxRamp15 = 0;
  let maxRamp15Step = 0;
  for (let i = 1; i < n; i++) {
    const d = net[i] - net[i - 1];
    if (Math.abs(d) > Math.abs(maxRamp15)) {
      maxRamp15 = d;
      maxRamp15Step = i;
    }
  }
  let maxRampHour = 0;
  for (let i = STEPS_PER_HOUR; i < n; i++) {
    const d = net[i] - net[i - STEPS_PER_HOUR];
    if (Math.abs(d) > Math.abs(maxRampHour)) maxRampHour = d;
  }

  // Coincidence is measured against individual *customer* peaks, not feeder
  // peaks — feeders are already aggregated, so their coincidence is always ~1
  // and tells a planner nothing.
  let peakFeederLoadingPct = 0;
  for (const f of r.feeders) {
    for (let i = 0; i < n; i++) {
      peakFeederLoadingPct = Math.max(peakFeederLoadingPct, f.loadingPct[i]);
    }
  }

  let minV = Infinity;
  let maxV = -Infinity;
  let maxTripped = 0;
  for (let i = 0; i < n; i++) {
    minV = Math.min(minV, r.minVoltagePu[i]);
    maxV = Math.max(maxV, r.maxVoltagePu[i]);
    maxTripped = Math.max(maxTripped, r.trippedPvCount[i]);
  }

  const violations = { thermal: 0, overvoltage: 0, undervoltage: 0, ramp: 0 };
  let critical = 0;
  for (const v of r.violations) {
    violations[v.type]++;
    if (v.severity === 'critical') critical++;
  }

  // Secondary peak: the largest local maximum that is not the global peak and is
  // separated from it by at least an hour. This is the metric that catches a
  // rate design solving one peak and manufacturing another.
  let secondaryPeakMw = 0;
  let secondaryPeakStep = -1;
  for (let i = 1; i < n - 1; i++) {
    if (Math.abs(i - peakStep) < STEPS_PER_HOUR * 1.5) continue;
    if (net[i] >= net[i - 1] && net[i] >= net[i + 1] && net[i] > secondaryPeakMw) {
      secondaryPeakMw = net[i];
      secondaryPeakStep = i;
    }
  }

  return {
    peakMw,
    peakStep,
    minMw,
    meanMw,
    energyMwh,
    loadFactor: peakMw > 0 ? meanMw / peakMw : 0,
    coincidenceFactor: r.sumAgentPeaksMw > 0 ? peakMw / r.sumAgentPeaksMw : 1,
    maxRamp15Mw: maxRamp15,
    maxRamp15Step,
    maxRampHourMw: maxRampHour,
    minVoltagePu: minV,
    maxVoltagePu: maxV,
    peakFeederLoadingPct,
    violations,
    criticalViolations: critical,
    pvCurtailedMwh: r.pvCurtailedMwh,
    pvTrippedMwh: r.pvTrippedMwh,
    evUnservedMwh: r.evUnservedMwh,
    maxTrippedPv: maxTripped,
    secondaryPeakMw,
    secondaryPeakStep,
  };
}

export interface Delta {
  peakMw: number;
  peakPct: number;
  energyMwh: number;
  energyPct: number;
  rampMw: number;
  loadFactor: number;
  minVoltagePu: number;
  violations: number;
}

export function computeDelta(scenario: Metrics, counterfactual: Metrics): Delta {
  const totalV = (m: Metrics) =>
    m.violations.thermal + m.violations.overvoltage + m.violations.undervoltage + m.violations.ramp;
  return {
    peakMw: scenario.peakMw - counterfactual.peakMw,
    peakPct:
      counterfactual.peakMw > 0
        ? ((scenario.peakMw - counterfactual.peakMw) / counterfactual.peakMw) * 100
        : 0,
    energyMwh: scenario.energyMwh - counterfactual.energyMwh,
    energyPct:
      counterfactual.energyMwh > 0
        ? ((scenario.energyMwh - counterfactual.energyMwh) / counterfactual.energyMwh) * 100
        : 0,
    rampMw: Math.abs(scenario.maxRamp15Mw) - Math.abs(counterfactual.maxRamp15Mw),
    loadFactor: scenario.loadFactor - counterfactual.loadFactor,
    minVoltagePu: scenario.minVoltagePu - counterfactual.minVoltagePu,
    violations: totalV(scenario) - totalV(counterfactual),
  };
}

/** Group violations for the table view. */
export interface ViolationSummary {
  type: Violation['type'];
  severity: Violation['severity'];
  feederId: number;
  count: number;
  firstStep: number;
  worstValue: number;
  limit: number;
}

export function summariseViolations(v: Violation[]): ViolationSummary[] {
  const map = new Map<string, ViolationSummary>();
  for (const x of v) {
    const key = `${x.type}|${x.severity}|${x.feederId}`;
    const cur = map.get(key);
    if (!cur) {
      map.set(key, {
        type: x.type,
        severity: x.severity,
        feederId: x.feederId,
        count: 1,
        firstStep: x.step,
        worstValue: x.value,
        limit: x.limit,
      });
    } else {
      cur.count++;
      const worse =
        x.type === 'undervoltage' ? x.value < cur.worstValue : Math.abs(x.value) > Math.abs(cur.worstValue);
      if (worse) cur.worstValue = x.value;
    }
  }
  return [...map.values()].sort(
    (a, b) => (a.severity === b.severity ? b.count - a.count : a.severity === 'critical' ? -1 : 1),
  );
}

export function stepToClock(step: number): string {
  const h = step * DT_HOURS;
  const day = Math.floor(h / 24);
  const hod = h % 24;
  const hh = Math.floor(hod);
  const mm = Math.round((hod - hh) * 60);
  const clock = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  return day > 0 ? `D${day + 1} ${clock}` : clock;
}
