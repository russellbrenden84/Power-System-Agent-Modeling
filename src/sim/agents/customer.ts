/**
 * Customer agents and population synthesis.
 *
 * Every agent is drawn independently — no two customers are identical — but all
 * of them share the same weather and price signal. That combination is what
 * produces realistic diversity at low aggregation and realistic coincidence at
 * the times that matter to a planner.
 */

import { Rng, clamp, interpHourly } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { CustomerClass, DayType } from '../types.ts';
import { createHvac, type HvacAgent } from './hvac.ts';
import { createEv, type EvAgent } from './ev.ts';
import { createPv, type PvAgent } from './pv.ts';
import { createBattery, type BatteryAgent } from './battery.ts';
import {
  createPoolPump,
  createWaterHeater,
  type PoolPumpAgent,
  type WaterHeaterAgent,
} from './deferrable.ts';

/** Normalised 24-hour non-HVAC shapes (lighting, plug, refrigeration, cooking). */
const BASE_SHAPES: Record<CustomerClass, Record<DayType, number[]>> = {
  res: {
    weekday: [
      0.42, 0.38, 0.36, 0.35, 0.36, 0.45, 0.62, 0.72, 0.65, 0.55, 0.5, 0.5, 0.52, 0.53,
      0.56, 0.63, 0.78, 0.95, 1.0, 0.97, 0.9, 0.78, 0.62, 0.5,
    ],
    weekend: [
      0.45, 0.4, 0.37, 0.36, 0.36, 0.4, 0.5, 0.6, 0.72, 0.78, 0.8, 0.8, 0.78, 0.75,
      0.74, 0.76, 0.85, 0.97, 1.0, 0.96, 0.9, 0.82, 0.68, 0.55,
    ],
  },
  smallCom: {
    weekday: [
      0.22, 0.2, 0.2, 0.2, 0.21, 0.28, 0.5, 0.78, 0.94, 1.0, 1.0, 0.99, 0.96, 0.98,
      0.99, 0.97, 0.92, 0.82, 0.65, 0.48, 0.36, 0.3, 0.26, 0.23,
    ],
    weekend: [
      0.2, 0.19, 0.19, 0.19, 0.19, 0.22, 0.3, 0.42, 0.58, 0.68, 0.72, 0.73, 0.72, 0.7,
      0.68, 0.64, 0.58, 0.5, 0.42, 0.34, 0.28, 0.25, 0.22, 0.21,
    ],
  },
  ci: {
    weekday: [
      0.55, 0.54, 0.53, 0.53, 0.55, 0.65, 0.82, 0.93, 0.98, 1.0, 1.0, 0.99, 0.95, 0.99,
      1.0, 0.98, 0.93, 0.85, 0.75, 0.68, 0.63, 0.6, 0.58, 0.56,
    ],
    weekend: [
      0.5, 0.49, 0.49, 0.48, 0.49, 0.52, 0.58, 0.64, 0.68, 0.7, 0.71, 0.71, 0.7, 0.7,
      0.69, 0.67, 0.64, 0.6, 0.57, 0.55, 0.53, 0.52, 0.51, 0.5,
    ],
  },
};

export interface CustomerAgent {
  id: number;
  cls: CustomerClass;
  feederId: number;

  /** Scaling factor applied to the class base shape, kW at shape value 1.0. */
  basePeakKw: number;
  baseShape: number[];
  /** Per-agent phase shift of the base shape, hours — diversifies the population. */
  baseShiftH: number;

  // Behavioural attributes
  elasticity: number;
  enrolledDr: boolean;
  enrolledVpp: boolean;
  overrideProb: number;
  comfortToleranceDegH: number;
  responseDelaySteps: number;
  reboundFactor: number;
  receivesPriceAlerts: boolean;

  // Equipment agents
  hvac: HvacAgent | null;
  ev: EvAgent | null;
  pv: PvAgent | null;
  battery: BatteryAgent | null;
  waterHeater: WaterHeaterAgent | null;
  poolPump: PoolPumpAgent | null;

  // --- mutable per-run state ---
  /** Energy deferred out of high-price intervals, awaiting repayment, kWh. */
  deferredKwh: number;
  /** True once the customer has opted out of the current DR event. */
  overriddenThisEvent: boolean;
  /** Set when the agent has been notified of an upcoming price event. */
  alerted: boolean;
  /**
   * Category of the last decision note written for this agent. Standing
   * conditions carry a key and are logged once when they begin; one-off
   * transitions carry no key and are always logged.
   */
  lastNoteKey: string | null;
}

export interface PopulationStats {
  counts: Record<CustomerClass, number>;
  withEv: number;
  withPv: number;
  withBattery: number;
  withHvac: number;
  withWaterHeater: number;
  withPoolPump: number;
  drEnrolled: number;
  vppEnrolled: number;
}

export interface Population {
  agents: CustomerAgent[];
  stats: PopulationStats;
  /** Indices of agents whose full trace is recorded for the inspector. */
  sampled: number[];
}

export interface PopulationOptions {
  agentCount: number;
  classMix: { res: number; smallCom: number; ci: number };
  feederCount: number;
  dayType: DayType;
  seed: number;
  mode: 'cooling' | 'heating';
  designTempC: number;
  /** How many agents get a full recorded trace. */
  sampleSize: number;
}

export function buildPopulation(a: Assumptions, opt: PopulationOptions): Population {
  const rng = new Rng(opt.seed, 'population');
  const agents: CustomerAgent[] = [];
  const stats: PopulationStats = {
    counts: { res: 0, smallCom: 0, ci: 0 },
    withEv: 0,
    withPv: 0,
    withBattery: 0,
    withHvac: 0,
    withWaterHeater: 0,
    withPoolPump: 0,
    drEnrolled: 0,
    vppEnrolled: 0,
  };

  const classWeights = [opt.classMix.res, opt.classMix.smallCom, opt.classMix.ci];
  const classes: CustomerClass[] = ['res', 'smallCom', 'ci'];

  // Feeders differ from each other: DER-rich suburbs vs. older circuits.
  const feederDerMultiplier = Array.from({ length: opt.feederCount }, () =>
    rng.range(0.6, 1.4),
  );

  for (let i = 0; i < opt.agentCount; i++) {
    const cls = classes[rng.weightedIndex(classWeights)];
    const feederId = i % opt.feederCount;
    const derMult = feederDerMultiplier[feederId];
    stats.counts[cls]++;

    // ---- base load ----------------------------------------------------------
    const shape = BASE_SHAPES[cls][opt.dayType];
    let basePeakKw: number;
    if (cls === 'res') {
      const annual = a.resNonHvacAnnualKwh * Math.exp(rng.normal(0, a.resDiversitySigma));
      // Convert annual energy to the peak of the normalised shape.
      const shapeMean = shape.reduce((s, v) => s + v, 0) / shape.length;
      basePeakKw = annual / 8760 / Math.max(0.05, shapeMean);
    } else if (cls === 'smallCom') {
      const shapeMean = shape.reduce((s, v) => s + v, 0) / shape.length;
      basePeakKw = (a.smallComAvgKw * Math.exp(rng.normal(0, 0.5))) / shapeMean;
    } else {
      const shapeMean = shape.reduce((s, v) => s + v, 0) / shape.length;
      basePeakKw = (a.ciAvgKw * Math.exp(rng.normal(0, 0.6))) / shapeMean;
    }

    const elasticity =
      cls === 'res' ? a.elasticityRes : cls === 'smallCom' ? a.elasticityCom : a.elasticityCi;

    const agent: CustomerAgent = {
      id: i,
      cls,
      feederId,
      basePeakKw,
      baseShape: shape,
      baseShiftH: rng.normal(0, 0.55),
      elasticity: elasticity * Math.exp(rng.normal(0, 0.4)),
      enrolledDr: rng.bool(a.drEnrollment),
      enrolledVpp: false, // set below, only meaningful for DER owners
      overrideProb: clamp(rng.normal(a.drOverrideProb, a.drOverrideProb * 0.5), 0, 0.95),
      comfortToleranceDegH: clamp(rng.normal(2.5, 1.0), 0.3, 8),
      responseDelaySteps: Math.floor(
        (rng.uniform() * a.responseDelayMaxMin) / 15 + 0.0001,
      ),
      reboundFactor: clamp(rng.normal(1, 0.25), 0.2, 2),
      receivesPriceAlerts: rng.bool(a.priceAlertShare),
      hvac: null,
      ev: null,
      pv: null,
      battery: null,
      waterHeater: null,
      poolPump: null,
      deferredKwh: 0,
      overriddenThisEvent: false,
      alerted: false,
      lastNoteKey: null,
    };

    // ---- equipment portfolio ------------------------------------------------
    if (cls === 'res') {
      if (rng.bool(a.hvacSaturationRes)) {
        agent.hvac = createHvac(rng, a, opt.mode, opt.designTempC);
        stats.withHvac++;
      }
      if (rng.bool(clamp(a.evAdoption * derMult, 0, 1))) {
        agent.ev = createEv(rng, a);
        stats.withEv++;
      }
      if (rng.bool(clamp(a.pvAdoption * derMult, 0, 1))) {
        agent.pv = createPv(rng, a);
        stats.withPv++;
      }
      // Battery adoption is strongly conditioned on already owning PV.
      const battP = agent.pv ? a.batteryAdoption * 4 : a.batteryAdoption * 0.25;
      if (rng.bool(clamp(battP * derMult, 0, 1))) {
        agent.battery = createBattery(rng, a);
        stats.withBattery++;
      }
      if (rng.bool(a.waterHeaterSaturation)) {
        agent.waterHeater = createWaterHeater(rng, a);
        stats.withWaterHeater++;
      }
      if (rng.bool(a.poolPumpSaturation)) {
        agent.poolPump = createPoolPump(rng, a);
        stats.withPoolPump++;
      }
    } else {
      // Commercial agents get a scaled HVAC agent and, at lower rates, PV.
      const scale = cls === 'ci' ? 8 : 2.4;
      const h = createHvac(rng, a, opt.mode, opt.designTempC);
      h.qRatedTh *= scale;
      h.c *= scale;
      h.r /= scale;
      h.internalGainKw *= scale;
      agent.hvac = h;
      stats.withHvac++;
      if (rng.bool(clamp((cls === 'ci' ? 0.18 : 0.1) * derMult, 0, 1))) {
        const pv = createPv(rng, a);
        pv.dcKw *= cls === 'ci' ? 6 : 2.5;
        pv.acKw *= cls === 'ci' ? 6 : 2.5;
        agent.pv = pv;
        stats.withPv++;
      }
    }

    if (agent.enrolledDr) stats.drEnrolled++;
    if ((agent.battery || agent.ev) && rng.bool(a.vppEnrollment)) {
      agent.enrolledVpp = true;
      stats.vppEnrolled++;
    }

    agents.push(agent);
  }

  return { agents, stats, sampled: chooseSample(agents, opt.sampleSize, opt.seed) };
}

/**
 * Stratified sample for the agent inspector — deliberately over-weights agents
 * with interesting equipment so the drill-down is not all featureless homes.
 */
function chooseSample(agents: CustomerAgent[], size: number, seed: number): number[] {
  const rng = new Rng(seed, 'sample');
  const buckets: number[][] = [[], [], [], [], [], []];
  for (const ag of agents) {
    if (ag.cls === 'ci' || ag.cls === 'smallCom') buckets[5].push(ag.id);
    else if (ag.ev && ag.pv) buckets[0].push(ag.id);
    else if (ag.battery) buckets[1].push(ag.id);
    else if (ag.ev) buckets[2].push(ag.id);
    else if (ag.pv) buckets[3].push(ag.id);
    else buckets[4].push(ag.id);
  }
  const out: number[] = [];
  let guard = 0;
  while (out.length < size && guard < size * 12) {
    for (const b of buckets) {
      if (out.length >= size) break;
      if (!b.length) continue;
      const idx = Math.floor(rng.uniform() * b.length);
      const id = b.splice(idx, 1)[0];
      out.push(id);
    }
    guard++;
  }
  return out.sort((x, y) => x - y);
}

/** Base (non-modelled-equipment) demand for an agent at a given step, kW. */
export function baseLoadKw(
  ag: CustomerAgent,
  hourOfDay: number,
  noiseFrac: number,
): number {
  const shaped = interpHourly(ag.baseShape, hourOfDay - ag.baseShiftH);
  return Math.max(0.02, ag.basePeakKw * shaped * (1 + noiseFrac));
}
