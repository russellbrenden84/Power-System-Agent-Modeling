/**
 * Electric vehicle agent.
 *
 * Four control postures are supported, and the difference between them is the
 * whole point of the tool:
 *   unmanaged — plug in on arrival, charge at full power until satisfied. The
 *               arrival distribution lands the load directly on the evening peak.
 *   touTimer  — the customer sets a timer to the off-peak boundary. The evening
 *               peak is solved and a new, sharper one appears at the boundary.
 *   managed   — an aggregator schedules within the parked window, optionally
 *               randomising start times so the fleet does not simply re-synchronise.
 *   v2g       — managed, plus export during the peak window down to a mobility floor.
 */

import { Rng, clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { EvChargeMode } from '../types.ts';

export interface EvAgent {
  batteryKwh: number;
  kwhPerMile: number;
  dailyMiles: number;
  chargerKw: number;
  /** Hour of day the vehicle arrives home / departs. */
  arrivalHour: number;
  departureHour: number;
  targetSoc: number;
  v2gCapable: boolean;
  floorSoc: number;
  /** Timer setting jitter, in hours, applied to the off-peak boundary. */
  timerJitterH: number;
  /** Randomised offset into the least-cost window for managed charging, hours. */
  managedOffsetH: number;

  // --- mutable state ---
  soc: number;
  plugged: boolean;
  /** kWh still required to reach target — recomputed at each arrival. */
  energyNeededKwh: number;
  /** Energy the driver wanted but did not get by departure, kWh. */
  unservedKwh: number;
  /** Set when a VPP dispatch is curtailing or reversing this vehicle. */
  vppCommandKw: number;
  lastPowerKw: number;
}

export function createEv(rng: Rng, a: Assumptions): EvAgent {
  const chargerKw = (() => {
    const roll = rng.uniform();
    if (roll < 0.05) return 1.4; // Level 1
    if (roll < 0.85) return a.evL2PowerKw;
    return Math.max(a.evL2PowerKw, 11.5);
  })();
  const batteryKwh = rng.normalClamped(a.evBatteryKwh, 18, 30, 130);
  const arrival = rng.normalClamped(a.evArrivalHour, a.evArrivalSigma, 12.5, 23.5);
  const departure = rng.normalClamped(a.evDepartureHour, a.evDepartureSigma, 4, 11.5);

  return {
    batteryKwh,
    kwhPerMile: rng.normalClamped(a.evEfficiencyKwhPerMile, 0.05, 0.18, 0.6),
    dailyMiles: clamp(rng.lognormal(a.evDailyMilesMedian, 0.62), 2, 160),
    chargerKw,
    arrivalHour: arrival,
    departureHour: departure,
    targetSoc: clamp(rng.normal(a.evTargetSoc, 0.06), 0.6, 1),
    v2gCapable: rng.bool(a.v2gShareOfManaged),
    floorSoc: a.v2gFloorSoc,
    // Timers cluster tightly on the boundary — a few minutes of spread at most.
    timerJitterH: rng.normal(0, 0.08),
    managedOffsetH: rng.uniform() * Math.max(0, a.evManagedSpreadHours),
    soc: rng.range(0.4, 0.85),
    plugged: false,
    energyNeededKwh: 0,
    unservedKwh: 0,
    vppCommandKw: 0,
    lastPowerKw: 0,
  };
}

export interface EvStepContext {
  hourOfDay: number;
  dtHours: number;
  /** True when the current interval sits in the rate's off-peak (EV) window. */
  isOffPeak: boolean;
  /** Hour of day at which the off-peak window opens. */
  offPeakStart: number;
  isOnPeak: boolean;
  mode: EvChargeMode;
  /** Hours remaining until this vehicle departs (may be fractional). */
  hoursUntilDeparture: number;
}

/** Handle the arrival / departure transitions for this interval. */
export function updateEvPresence(
  ev: EvAgent,
  hourOfDay: number,
  prevHourOfDay: number,
  a: Assumptions,
): 'arrived' | 'departed' | null {
  const crossed = (target: number) => {
    // Handles wrap-around across midnight within a 15-minute interval.
    if (prevHourOfDay <= hourOfDay) return prevHourOfDay < target && hourOfDay >= target;
    return target > prevHourOfDay || target <= hourOfDay;
  };

  if (!ev.plugged && crossed(ev.arrivalHour)) {
    // Discharge the day's driving on arrival.
    const tripKwh = ev.dailyMiles * ev.kwhPerMile;
    ev.soc = clamp(ev.soc - tripKwh / ev.batteryKwh, 0.05, 1);
    ev.plugged = true;
    ev.energyNeededKwh = Math.max(0, (ev.targetSoc - ev.soc) * ev.batteryKwh);
    return 'arrived';
  }
  if (ev.plugged && crossed(ev.departureHour)) {
    ev.plugged = false;
    ev.unservedKwh += Math.max(0, (ev.targetSoc - ev.soc) * ev.batteryKwh);
    void a;
    return 'departed';
  }
  return null;
}

/**
 * Compute charging (positive) or discharging (negative) power for the interval.
 * VPP commands are applied by the caller before this runs.
 */
export function stepEv(ev: EvAgent, ctx: EvStepContext): number {
  ev.lastPowerKw = 0;
  if (!ev.plugged) return 0;

  const needKwh = Math.max(0, (ev.targetSoc - ev.soc) * ev.batteryKwh);
  const maxChargeKw = Math.min(ev.chargerKw, needKwh / ctx.dtHours);

  let p = 0;
  switch (ctx.mode) {
    case 'unmanaged':
      p = maxChargeKw;
      break;

    case 'touTimer': {
      // Charge only once the off-peak window has opened (plus the customer's own
      // small timer error). Everyone shares the same boundary, so the fleet
      // starts within minutes of each other.
      const boundary = ctx.offPeakStart + ev.timerJitterH;
      const past =
        ctx.hourOfDay >= boundary || ctx.hourOfDay < 4 || (ctx.isOffPeak && !ctx.isOnPeak);
      p = past ? maxChargeKw : 0;
      break;
    }

    case 'managed':
    case 'v2g': {
      // Latest-start scheduling inside the parked window, delayed by the
      // aggregator's randomisation offset. Charging is deferred until it is
      // needed to make the departure deadline, and never during on-peak.
      const hoursNeeded = needKwh / Math.max(0.1, ev.chargerKw);
      const slack = ctx.hoursUntilDeparture - hoursNeeded;
      const mustCharge = slack <= 0.01;
      const allowed = mustCharge || (!ctx.isOnPeak && slack <= ev.managedOffsetH + 0.01);
      p = allowed ? maxChargeKw : 0;

      if (ctx.mode === 'v2g' && ev.v2gCapable && ctx.isOnPeak && p === 0) {
        const exportableKwh = Math.max(0, (ev.soc - ev.floorSoc) * ev.batteryKwh);
        // Never export energy the driver will need before departure.
        const reserveKwh = Math.max(0, (ev.targetSoc - ev.floorSoc) * ev.batteryKwh);
        const availableKwh = Math.max(
          0,
          exportableKwh - Math.max(0, reserveKwh - ctx.hoursUntilDeparture * ev.chargerKw),
        );
        p = -Math.min(ev.chargerKw, availableKwh / ctx.dtHours);
      }
      break;
    }
  }

  // A VPP command overrides the native logic: positive means "reduce load".
  if (ev.vppCommandKw !== 0) {
    const reduction = ev.vppCommandKw;
    const floorKw = ev.v2gCapable && ev.soc > ev.floorSoc ? -ev.chargerKw : 0;
    p = clamp(p - reduction, floorKw, ev.chargerKw);
  }

  // Apply to state of charge (charging is ~92 % efficient at the AC side).
  const deliveredKwh = p * ctx.dtHours * (p > 0 ? 0.92 : 1 / 0.92);
  ev.soc = clamp(ev.soc + deliveredKwh / ev.batteryKwh, 0.02, 1);
  ev.lastPowerKw = p;
  return p;
}
