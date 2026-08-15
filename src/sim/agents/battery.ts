/**
 * Behind-the-meter battery agent.
 *
 * The gap between nameplate and dispatchable capacity is deliberately visible
 * here: the backup reserve is withheld, the round-trip efficiency is paid on
 * both legs, and a battery that has already emptied itself on self-consumption
 * has nothing left when the aggregator calls.
 */

import { Rng, clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { BatteryMode } from '../types.ts';

export interface BatteryAgent {
  usableKwh: number;
  powerKw: number;
  etaCharge: number;
  etaDischarge: number;
  reserveSoc: number;

  // --- mutable state ---
  soc: number;
  vppCommandKw: number;
  lastPowerKw: number;
  throughputKwh: number;
}

export function createBattery(rng: Rng, a: Assumptions): BatteryAgent {
  const usableKwh = clamp(rng.normal(a.batteryUsableKwh, a.batteryUsableKwh * 0.3), 4, 40);
  const eta = Math.sqrt(clamp(a.batteryRoundTripEff, 0.5, 0.99));
  return {
    usableKwh,
    powerKw: clamp(
      rng.normal(a.batteryPowerKw, a.batteryPowerKw * 0.2),
      1.5,
      Math.max(2, usableKwh / 1.5),
    ),
    etaCharge: eta,
    etaDischarge: eta,
    reserveSoc: a.batteryReserveSoc,
    soc: rng.range(0.35, 0.75),
    vppCommandKw: 0,
    lastPowerKw: 0,
    throughputKwh: 0,
  };
}

export interface BatteryContext {
  /** Site net load excluding the battery, kW (negative = exporting). */
  siteNetKw: number;
  dtHours: number;
  isOnPeak: boolean;
  isCpp: boolean;
  /** True in the hours the battery should be filling ahead of the peak. */
  isPrePeakCharge: boolean;
  mode: BatteryMode;
}

/**
 * @returns battery power in kW, positive = discharging to the site (reduces net
 * load), negative = charging (adds load).
 */
export function stepBattery(b: BatteryAgent, ctx: BatteryContext): number {
  const availableDischargeKwh = Math.max(0, (b.soc - b.reserveSoc) * b.usableKwh);
  const availableChargeKwh = Math.max(0, (1 - b.soc) * b.usableKwh);
  const maxDischargeKw = Math.min(
    b.powerKw,
    (availableDischargeKwh * b.etaDischarge) / ctx.dtHours,
  );
  const maxChargeKw = Math.min(b.powerKw, availableChargeKwh / b.etaCharge / ctx.dtHours);

  let p = 0;
  switch (ctx.mode) {
    case 'backupOnly':
      p = 0;
      break;

    case 'selfConsumption':
      if (ctx.siteNetKw < 0) p = -Math.min(maxChargeKw, -ctx.siteNetKw);
      else p = Math.min(maxDischargeKw, ctx.siteNetKw);
      break;

    case 'touArbitrage':
      if (ctx.isOnPeak || ctx.isCpp) p = maxDischargeKw;
      else if (ctx.isPrePeakCharge || ctx.siteNetKw < 0) p = -maxChargeKw;
      else p = 0;
      break;

    case 'vppDispatch':
      if (b.vppCommandKw !== 0) {
        p = clamp(b.vppCommandKw, -maxChargeKw, maxDischargeKw);
      } else if (ctx.siteNetKw < 0) {
        p = -Math.min(maxChargeKw, -ctx.siteNetKw);
      } else if (ctx.isPrePeakCharge) {
        p = -maxChargeKw;
      }
      break;
  }

  // Update state of charge, paying efficiency on the appropriate leg.
  if (p > 0) b.soc -= (p * ctx.dtHours) / b.etaDischarge / b.usableKwh;
  else if (p < 0) b.soc += (-p * ctx.dtHours * b.etaCharge) / b.usableKwh;
  b.soc = clamp(b.soc, 0, 1);
  b.throughputKwh += Math.abs(p) * ctx.dtHours;
  b.lastPowerKw = p;
  return p;
}
