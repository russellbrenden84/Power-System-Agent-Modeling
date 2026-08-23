/**
 * Simplified distribution grid model.
 *
 * This is a *sensitivity-based* voltage model, not a power flow. It computes the
 * voltage at a single representative end-of-feeder node as a linear function of
 * real and reactive power at the feeder head, with a stepping voltage regulator
 * on top. That is enough to make the inverter response loop physically
 * meaningful — voltage falls under load, autonomous inverters react, and their
 * reaction changes the voltage — without pretending to be OpenDSS.
 *
 * What it will *not* do: unbalanced phases, individual customer voltages, fault
 * current, protection coordination, or anything that depends on the real
 * impedance topology of a specific circuit. Results should be read as scale of
 * impact, not as a hosting-capacity study.
 */

import { clamp } from './rng.ts';
import type { Assumptions } from './assumptions.ts';
import type { Violation } from './types.ts';

const TAP_STEP_PU = 0.00625;
const MAX_TAP = 8; // ±5 % in 16 steps, the standard 32-step regulator

export interface FeederState {
  id: number;
  ratingMva: number;
  /** Flat block of load not represented by the agent population, MW. */
  unmodelledMw: number;
  unmodelledMvar: number;

  // --- mutable state ---
  tap: number;
  /** Intervals the voltage has been outside the regulator band. */
  outOfBandSteps: number;
  prevNetMw: number;
}

export interface FeederStep {
  netMw: number;
  netMvar: number;
  apparentMva: number;
  loadingPct: number;
  voltagePu: number;
  rampMw: number;
}

export function createFeeders(count: number, a: Assumptions): FeederState[] {
  const feeders: FeederState[] = [];
  for (let i = 0; i < count; i++) {
    const unmodelledMw = (a.feederBaselineLoadingPct / 100) * a.feederRatingMva;
    feeders.push({
      id: i,
      ratingMva: a.feederRatingMva,
      unmodelledMw,
      unmodelledMvar: unmodelledMw * Math.tan(Math.acos(clamp(a.powerFactorLoad, 0.5, 1))),
      tap: 0,
      outOfBandSteps: 0,
      prevNetMw: Number.NaN,
    });
  }
  return feeders;
}

/**
 * Voltage at the representative end-of-feeder node.
 *
 * Positive net power (load) pulls the voltage down; reverse flow from PV pushes
 * it up. Reactive power is weighted less than real power because distribution
 * feeders have X/R below one — which is exactly why volt-var support has limited
 * authority on a heavily loaded circuit.
 */
export function feederVoltage(
  f: FeederState,
  netMw: number,
  netMvar: number,
  a: Assumptions,
): number {
  const pPu = netMw / Math.max(0.01, f.ratingMva);
  const qPu = netMvar / Math.max(0.01, f.ratingMva);
  const source = a.substationVoltagePu + f.tap * TAP_STEP_PU;
  return source - a.dvdpSensitivity * pPu - a.dvdqSensitivity * qPu;
}

/**
 * Advance the voltage regulator. Mechanical regulators are deliberately slow —
 * an intentional time delay of 30–60 s prevents hunting — so on a 15-minute grid
 * the regulator always acts *after* the inverters have already responded.
 */
export function stepRegulator(f: FeederState, voltagePu: number, a: Assumptions): void {
  const below = voltagePu < a.regulatorBandLowPu;
  const above = voltagePu > a.regulatorBandHighPu;
  if (!below && !above) {
    f.outOfBandSteps = 0;
    return;
  }
  f.outOfBandSteps++;
  if (f.outOfBandSteps <= a.regulatorDelaySteps) return;
  f.tap = clamp(f.tap + (below ? 1 : -1), -MAX_TAP, MAX_TAP);
  f.outOfBandSteps = 0;
}

export interface ViolationLimits {
  /** ANSI C84.1 Range A service voltage limits, per unit. */
  vLowWarn: number;
  vHighWarn: number;
  vLowCritical: number;
  vHighCritical: number;
  thermalWarnPct: number;
  thermalCriticalPct: number;
  rampLimitMw: number;
}

export function violationLimits(a: Assumptions): ViolationLimits {
  return {
    vLowWarn: 0.95,
    vHighWarn: 1.05,
    vLowCritical: 0.9167, // Range B lower limit (110 V on a 120 V base)
    vHighCritical: 1.0583, // Range B upper limit (127 V)
    thermalWarnPct: 90,
    thermalCriticalPct: 100,
    rampLimitMw: (a.rampLimitPctPer15Min / 100) * a.feederRatingMva,
  };
}

export function checkViolations(
  step: number,
  f: FeederState,
  s: FeederStep,
  lim: ViolationLimits,
  out: Violation[],
): void {
  if (s.loadingPct >= lim.thermalCriticalPct) {
    out.push({
      step,
      feederId: f.id,
      type: 'thermal',
      severity: 'critical',
      value: s.loadingPct,
      limit: lim.thermalCriticalPct,
    });
  } else if (s.loadingPct >= lim.thermalWarnPct) {
    out.push({
      step,
      feederId: f.id,
      type: 'thermal',
      severity: 'warning',
      value: s.loadingPct,
      limit: lim.thermalWarnPct,
    });
  }

  if (s.voltagePu < lim.vLowWarn) {
    out.push({
      step,
      feederId: f.id,
      type: 'undervoltage',
      severity: s.voltagePu < lim.vLowCritical ? 'critical' : 'warning',
      value: s.voltagePu,
      limit: lim.vLowWarn,
    });
  } else if (s.voltagePu > lim.vHighWarn) {
    out.push({
      step,
      feederId: f.id,
      type: 'overvoltage',
      severity: s.voltagePu > lim.vHighCritical ? 'critical' : 'warning',
      value: s.voltagePu,
      limit: lim.vHighWarn,
    });
  }

  if (Number.isFinite(s.rampMw) && Math.abs(s.rampMw) > lim.rampLimitMw) {
    out.push({
      step,
      feederId: f.id,
      type: 'ramp',
      severity: Math.abs(s.rampMw) > lim.rampLimitMw * 1.5 ? 'critical' : 'warning',
      value: s.rampMw,
      limit: lim.rampLimitMw,
    });
  }
}
