/**
 * Rooftop PV with a smart inverter.
 *
 * This module carries the non-orchestrated half of the story. Nobody dispatches
 * these devices; they respond autonomously to the voltage and frequency they see
 * at their own point of connection. Thousands of them doing that simultaneously
 * is either the cheapest voltage support on the feeder (1547-2018 settings) or a
 * mass generation trip that deepens the very disturbance that caused it
 * (legacy 1547-2003 settings).
 */

import { Rng, clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { InverterConfig } from '../scenarioConfig.ts';

export interface PvAgent {
  dcKw: number;
  acKw: number;
  /** Array orientation expressed as an equivalent time shift, hours. */
  azimuthShiftH: number;
  /** Per-unit scatter applied to trip thresholds so trips are partial, not binary. */
  tripScatterPu: number;

  // --- mutable state ---
  tripped: boolean;
  /** Step index at which this inverter is permitted to reconnect. */
  reconnectStep: number;
  lastPKw: number;
  lastQKvar: number;
  /** Energy given up to volt-watt / frequency-watt curtailment, kWh. */
  curtailedKwh: number;
  /** Energy lost because the inverter was tripped off, kWh. */
  trippedKwh: number;
  /** Category of the last note written, so standing conditions log only once. */
  lastNoteKey: string | null;
}

export function createPv(rng: Rng, a: Assumptions): PvAgent {
  const dcKw = clamp(rng.normal(a.pvDcKw, a.pvDcKw * 0.33), 2, 20);
  return {
    dcKw,
    acKw: dcKw / Math.max(1, a.pvDcAcRatio),
    // ±1.2 h covers roughly east-through-west residential roof orientations.
    azimuthShiftH: rng.normalClamped(0, 0.6, -1.4, 1.4),
    tripScatterPu: rng.normal(0, 0.015),
    tripped: false,
    reconnectStep: -1,
    lastPKw: 0,
    lastQKvar: 0,
    curtailedKwh: 0,
    trippedKwh: 0,
    lastNoteKey: null,
  };
}

/** Irradiance sampled at a time-shifted index, to represent array orientation. */
export function shiftedGhi(ghi: Float64Array, step: number, shiftSteps: number): number {
  const x = step - shiftSteps;
  const i0 = Math.floor(x);
  const f = x - i0;
  const a = i0 >= 0 && i0 < ghi.length ? ghi[i0] : 0;
  const b = i0 + 1 >= 0 && i0 + 1 < ghi.length ? ghi[i0 + 1] : 0;
  return a * (1 - f) + b * f;
}

/** Available AC power before any grid-support function acts, kW. */
export function availablePv(
  pv: PvAgent,
  ghiAtArray: number,
  tAmbC: number,
  a: Assumptions,
): number {
  if (ghiAtArray <= 0) return 0;
  // NOCT-style cell temperature rise, then the module power coefficient.
  const tCell = tAmbC + 30 * ghiAtArray;
  const tempDerate = 1 + (a.pvTempCoeff / 100) * (tCell - 25);
  const dc = pv.dcKw * ghiAtArray * clamp(tempDerate, 0.6, 1.1) * (1 - a.pvSystemLosses);
  return Math.min(dc, pv.acKw); // inverter clipping
}

/**
 * Piecewise-linear volt-var characteristic (IEEE 1547-2018 Category B shape).
 * Positive Q = injecting vars (raises voltage); negative = absorbing.
 */
export function voltVarQ(vPu: number, ratedVa: number, a: Assumptions): number {
  const qMax = (a.vvQMaxPct / 100) * ratedVa;
  if (vPu <= a.vvV1) return qMax;
  if (vPu < a.vvV2) return qMax * ((a.vvV2 - vPu) / Math.max(1e-6, a.vvV2 - a.vvV1));
  if (vPu <= a.vvV3) return 0;
  if (vPu < a.vvV4) return -qMax * ((vPu - a.vvV3) / Math.max(1e-6, a.vvV4 - a.vvV3));
  return -qMax;
}

/** Volt-watt active-power limit as a fraction of available power. */
export function voltWattFactor(vPu: number, a: Assumptions): number {
  if (vPu <= a.vwStartPu) return 1;
  const floor = a.vwFloorPct / 100;
  if (vPu >= a.vwEndPu) return floor;
  const x = (vPu - a.vwStartPu) / Math.max(1e-6, a.vwEndPu - a.vwStartPu);
  return 1 - (1 - floor) * x;
}

/** Frequency-watt (over-frequency droop) limit as a fraction of available power. */
export function freqWattFactor(freqHz: number, a: Assumptions): number {
  const excess = freqHz - (60 + a.fwDeadbandHz);
  if (excess <= 0) return 1;
  const reduction = excess / 60 / (a.fwDroopPct / 100);
  return clamp(1 - reduction, 0, 1);
}

/**
 * Should this inverter trip, given a voltage excursion of the stated depth and
 * duration? Legacy 1547-2003 units disconnect for anything below ~0.88 pu that
 * lasts more than a couple of seconds; 1547-2018 Category II units must ride
 * through that same excursion.
 */
export function shouldTrip(
  pv: PvAgent,
  vPu: number,
  freqHz: number,
  durationSec: number,
  cfg: InverterConfig,
  a: Assumptions,
): boolean {
  const scatter = pv.tripScatterPu;
  if (cfg.profile === 'legacy2003') {
    const uv = a.legacyUvTripPu + scatter;
    const ov = a.legacyOvTripPu + scatter;
    if (vPu < 0.5 + scatter && durationSec >= 0.16) return true;
    if (vPu < uv && durationSec >= 2) return true;
    if (vPu > ov && durationSec >= 1) return true;
    if (freqHz < 59.3 || freqHz > 60.5) return true;
    return false;
  }
  const uv = a.modernUvTripPu + scatter;
  const ov = a.modernOvTripPu + scatter;
  if (vPu < 0.5 + scatter && durationSec >= 1) return true;
  if (vPu < uv && durationSec >= 10) return true;
  if (vPu < a.legacyUvTripPu + scatter && durationSec >= 21) return true;
  if (vPu > ov && durationSec >= 12) return true;
  if (freqHz < 58.5 || freqHz > 61.2) return true;
  return false;
}

export interface PvOutput {
  /** Real power as seen by the grid, kW. Generation is negative load. */
  pKw: number;
  qKvar: number;
  curtailedKw: number;
  trippedKw: number;
  /** Trip state this evaluation implies — committed separately. */
  tripped: boolean;
  reconnecting: boolean;
  reason: string | null;
  /** Category of `reason`; null means a one-off transition worth always logging. */
  reasonKey: string | null;
}

export interface ExcursionState {
  active: boolean;
  vPu: number;
  freqHz: number;
  durationSec: number;
}

/**
 * Evaluate one interval **without mutating agent state**.
 *
 * The engine calls this repeatedly inside a fixed-point loop: the inverter's
 * output depends on the voltage it sees, and the feeder voltage depends on the
 * inverters' aggregate output. Keeping the evaluation pure is what lets that
 * loop run — and it is also what lets a trip cascade converge, since a deeper
 * sag trips more inverters, which deepens the sag again.
 */
export function evaluatePv(
  pv: PvAgent,
  availKw: number,
  vPu: number,
  freqHz: number,
  step: number,
  cfg: InverterConfig,
  a: Assumptions,
  excursion: ExcursionState | null,
): PvOutput {
  let reason: string | null = null;

  // --- already tripped? -----------------------------------------------------
  if (pv.tripped) {
    if (step >= pv.reconnectStep) {
      // Reconnect with a ramp — 1547 requires a gradual return, so the feeder
      // does not get the whole fleet back in one interval.
      const p = availKw * 0.5;
      return {
        pKw: -p,
        qKvar: 0,
        curtailedKw: 0,
        trippedKw: availKw - p,
        tripped: false,
        reconnecting: true,
        reason: `Reconnected after ${a.reconnectDelayMin} min observation period, ramping to 50 %`,
        reasonKey: null,
      };
    }
    return {
      pKw: 0,
      qKvar: 0,
      curtailedKw: 0,
      trippedKw: availKw,
      tripped: true,
      reconnecting: false,
      reason: null,
      reasonKey: 'tripped',
    };
  }

  // --- trip test at the voltage/frequency actually seen ---------------------
  const testV = excursion?.active ? excursion.vPu : vPu;
  const testF = excursion?.active ? excursion.freqHz : freqHz;
  const testDur = excursion?.active ? excursion.durationSec : 900;

  if (availKw > 0 && shouldTrip(pv, testV, testF, testDur, cfg, a)) {
    return {
      pKw: 0,
      qKvar: 0,
      curtailedKw: 0,
      trippedKw: availKw,
      tripped: true,
      reconnecting: false,
      reason:
        `Tripped — ${testV.toFixed(3)} pu / ${testF.toFixed(2)} Hz held for ` +
        `${testDur.toFixed(1)} s, outside ` +
        `${cfg.profile === 'legacy2003' ? 'IEEE 1547-2003' : 'IEEE 1547-2018'} limits`,
      reasonKey: null,
    };
  }

  if (availKw <= 0) {
    return {
      pKw: 0,
      qKvar: 0,
      curtailedKw: 0,
      trippedKw: 0,
      tripped: false,
      reconnecting: false,
      reason: null,
      reasonKey: null,
    };
  }

  // --- autonomous grid-support functions ------------------------------------
  let factor = 1;
  let reasonKey: string | null = null;
  if (cfg.controlMode === 'voltVarVoltWatt') {
    const vw = voltWattFactor(vPu, a);
    if (vw < 1) {
      factor *= vw;
      reasonKey = 'volt-watt';
      reason = `Volt-watt curtailment at ${vPu.toFixed(3)} pu → ${(vw * 100).toFixed(0)} % of available power`;
    }
  }
  if (cfg.freqWattEnabled) {
    const fw = freqWattFactor(freqHz, a);
    if (fw < 1) {
      factor *= fw;
      reasonKey = 'frequency-watt';
      reason = `Frequency-watt droop at ${freqHz.toFixed(2)} Hz → ${(fw * 100).toFixed(0)} % of available power`;
    }
  }

  const pKw = availKw * factor;
  const curtailedKw = availKw - pKw;

  let qKvar = 0;
  if (cfg.controlMode === 'voltVar' || cfg.controlMode === 'voltVarVoltWatt') {
    qKvar = voltVarQ(vPu, pv.acKw, a);
    // Reactive output is limited by remaining apparent-power headroom.
    const headroom = Math.sqrt(Math.max(0, pv.acKw * pv.acKw - pKw * pKw));
    qKvar = clamp(qKvar, -headroom, headroom);
    if (Math.abs(qKvar) > 0.05 && !reason) {
      reasonKey = 'volt-var';
      reason = `Volt-var ${qKvar > 0 ? 'injecting' : 'absorbing'} ${Math.abs(qKvar).toFixed(2)} kvar at ${vPu.toFixed(3)} pu`;
    }
  } else if (cfg.controlMode === 'fixedPf') {
    const tan = Math.tan(Math.acos(clamp(a.fixedPf, 0.5, 1)));
    qKvar = -pKw * tan; // absorbing vars, the usual high-penetration requirement
  }

  return {
    pKw: -pKw,
    qKvar,
    curtailedKw,
    trippedKw: 0,
    tripped: false,
    reconnecting: false,
    reason,
    reasonKey,
  };
}

/** Commit a converged evaluation to the agent's state and energy counters. */
export function commitPv(
  pv: PvAgent,
  out: PvOutput,
  step: number,
  dtHours: number,
  reconnectSteps: number,
): void {
  if (out.tripped && !pv.tripped) {
    pv.tripped = true;
    pv.reconnectStep = step + reconnectSteps;
  } else if (!out.tripped && pv.tripped) {
    pv.tripped = false;
    pv.reconnectStep = -1;
  }
  pv.lastPKw = out.pKw;
  pv.lastQKvar = out.qKvar;
  pv.curtailedKwh += out.curtailedKw * dtHours;
  pv.trippedKwh += out.trippedKw * dtHours;
}
