/**
 * Deferrable loads: electric storage water heaters and pool pumps.
 *
 * Both are cheap flexibility, and both illustrate the same trap — the storage
 * that makes them sheddable also guarantees the energy comes back. A water
 * heater shed for three hours is not saved energy, it is deferred energy, and
 * the tanks all recover at once.
 */

import { Rng, clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';

/** Specific heat of water, kWh per litre per °C. */
const C_WATER = 0.001163;

// --------------------------------------------------------------------------
// Water heater
// --------------------------------------------------------------------------

/** Hourly share of the household's daily hot water draw. */
const DRAW_SHAPE = [
  0.005, 0.004, 0.003, 0.003, 0.006, 0.024, 0.062, 0.095, 0.086, 0.062, 0.048, 0.04,
  0.038, 0.034, 0.032, 0.036, 0.048, 0.062, 0.075, 0.078, 0.068, 0.05, 0.028, 0.013,
];

export interface WaterHeaterAgent {
  tankLitres: number;
  elementKw: number;
  setpointC: number;
  /** Standby loss coefficient, kW/°C. */
  uaKwPerC: number;
  dailyLitres: number;
  deadbandC: number;
  inletC: number;

  // --- mutable state ---
  tankC: number;
  /** Thermostat contactor state — the hysteresis this element is currently in. */
  heating: boolean;
  /** True while a DR event is holding the element off. */
  shed: boolean;
  /** Litres drawn while the tank was below a usable temperature. */
  unmetLitres: number;
}

export function createWaterHeater(rng: Rng, a: Assumptions): WaterHeaterAgent {
  const tankLitres = clamp(rng.normal(a.waterHeaterTankLitres, 30), 100, 400);
  const setpointC = rng.normalClamped(a.waterHeaterSetpointC, 2, 43, 60);
  return {
    tankLitres,
    elementKw: clamp(rng.normal(a.waterHeaterElementKw, 0.4), 2, 6),
    setpointC,
    // Calibrated to roughly 1.2 kWh/day of standby loss on a 190 L tank.
    uaKwPerC: (0.0016 * tankLitres) / 190,
    dailyLitres: clamp(rng.lognormal(a.waterHeaterDailyLitres, 0.35), 40, 600),
    deadbandC: 5.5,
    inletC: rng.normalClamped(18, 2, 10, 25),
    // Start each tank at a random point in its hysteresis band, with the
    // contactor state that matches — otherwise the whole population calls for
    // heat in the first interval and the horizon opens on a phantom peak.
    tankC: setpointC - rng.range(0, 5.5),
    heating: rng.bool(0.35),
    shed: false,
    unmetLitres: 0,
  };
}

/** @returns electrical demand for the interval, kW. */
export function stepWaterHeater(
  w: WaterHeaterAgent,
  hourOfDay: number,
  ambientC: number,
  dtHours: number,
): number {
  const heatCapacity = w.tankLitres * C_WATER; // kWh/°C

  // Draw for this interval, from the hourly shape.
  const hourIdx = Math.floor(hourOfDay) % 24;
  const litres = w.dailyLitres * DRAW_SHAPE[hourIdx] * dtHours;
  if (litres > 0) {
    if (w.tankC < 40) w.unmetLitres += litres;
    const drawKwh = litres * C_WATER * Math.max(0, w.tankC - w.inletC);
    w.tankC -= drawKwh / heatCapacity;
  }

  // Standby loss to the surrounding space.
  w.tankC -= (w.uaKwPerC * (w.tankC - ambientC) * dtHours) / heatCapacity;

  // Thermostat with true hysteresis: the element switches on only once the tank
  // has fallen a full deadband below setpoint, and then runs until it is
  // satisfied. Without the latched state every tank would micro-cycle in step
  // with every other tank, destroying the diversity that keeps aggregate water
  // heating load smooth.
  if (w.shed) {
    w.heating = false;
    return 0;
  }
  if (w.heating && w.tankC >= w.setpointC) w.heating = false;
  else if (!w.heating && w.tankC < w.setpointC - w.deadbandC) w.heating = true;
  if (!w.heating) return 0;

  const deficitKwh = Math.max(0, (w.setpointC - w.tankC) * heatCapacity);
  const kwh = Math.min(w.elementKw * dtHours, deficitKwh);
  if (kwh <= 0) {
    w.heating = false;
    return 0;
  }
  w.tankC += kwh / heatCapacity;
  return kwh / dtHours;
}

// --------------------------------------------------------------------------
// Pool pump
// --------------------------------------------------------------------------

export interface PoolPumpAgent {
  powerKw: number;
  runHours: number;
  /** Hour of day the pump would normally start. */
  defaultStartHour: number;
  /** Hour of day the pump starts under the active rate/programme. */
  startHour: number;
  // --- mutable state ---
  hoursRunToday: number;
  lastDay: number;
  shed: boolean;
}

export function createPoolPump(rng: Rng, a: Assumptions): PoolPumpAgent {
  const start = rng.normalClamped(10, 2.5, 6, 15);
  return {
    powerKw: clamp(rng.normal(a.poolPumpKw, 0.25), 0.3, 3),
    runHours: clamp(rng.normal(a.poolPumpRunHours, 1.2), 2, 14),
    defaultStartHour: start,
    startHour: start,
    hoursRunToday: 0,
    lastDay: -1,
    shed: false,
  };
}

/** @returns electrical demand for the interval, kW. */
export function stepPoolPump(
  p: PoolPumpAgent,
  hourOfDay: number,
  day: number,
  dtHours: number,
): number {
  if (day !== p.lastDay) {
    p.lastDay = day;
    p.hoursRunToday = 0;
  }
  if (p.shed) return 0;
  if (p.hoursRunToday >= p.runHours) return 0;

  // Run window may wrap past midnight when shifted to off-peak.
  const end = p.startHour + p.runHours;
  const inWindow =
    end <= 24
      ? hourOfDay >= p.startHour && hourOfDay < end
      : hourOfDay >= p.startHour || hourOfDay < end - 24;
  if (!inWindow) return 0;

  p.hoursRunToday += dtHours;
  return p.powerKw;
}
