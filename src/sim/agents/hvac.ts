/**
 * HVAC agent — simplified equivalent thermal parameter (1R1C) building model
 * with a hysteresis thermostat.
 *
 * The thermal mass is what makes a thermostat controllable: it lets the utility
 * borrow comfort for an hour and pay it back later. Sub-stepping the thermostat
 * inside each 15-minute interval preserves realistic duty-cycle diversity, which
 * is precisely what a demand response event destroys — every unit is driven to
 * the same point in its cycle, and they all return together.
 */

import { Rng, clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';

/** Thermostat sub-steps inside one 15-minute interval (3-minute resolution). */
const SUBSTEPS = 5;

export interface HvacAgent {
  /** Envelope thermal resistance, °C/kW_th. */
  r: number;
  /** Thermal capacitance, kWh_th/°C. */
  c: number;
  /** Rated thermal capacity, kW_th. */
  qRatedTh: number;
  cop: number;
  /** Occupant's own comfort setpoint, °C. */
  baseSetpointC: number;
  deadbandC: number;
  /** Internal gains (people, appliances, solar), kW_th. */
  internalGainKw: number;
  mode: 'cooling' | 'heating';

  // --- mutable state ---
  tInC: number;
  on: boolean;
  /** Commanded setpoint offset from DR, price response or pre-cooling, °C. */
  offsetC: number;
  /** Cumulative comfort deviation, °C·h — drives override decisions. */
  discomfortDegHours: number;
}

export function createHvac(
  rng: Rng,
  a: Assumptions,
  mode: 'cooling' | 'heating',
  designTempC: number,
): HvacAgent {
  const r = clamp(rng.normal(a.hvacThermalResistance, a.hvacThermalResistance * 0.2), 0.6, 6);
  const c = clamp(
    rng.normal(a.hvacThermalCapacitance, a.hvacThermalCapacitance * 0.25),
    0.2,
    6,
  );
  const setpoint =
    mode === 'cooling'
      ? rng.normalClamped(a.hvacSetpointCoolC, 1.0, 19, 28)
      : rng.normalClamped(a.hvacSetpointHeatC, 1.0, 16, 25);
  const internalGainKw = clamp(rng.normal(0.45, 0.15), 0.1, 1.2);

  // Size the unit to hold setpoint at the design temperature, then oversize.
  const designLoad = Math.abs(designTempC - setpoint) / r + internalGainKw;
  const qRatedTh = clamp(designLoad * a.hvacOversizeFactor, 1.5, 25);

  return {
    r,
    c,
    qRatedTh,
    cop: clamp(rng.normal(a.hvacCop, 0.35), 1.5, 6),
    baseSetpointC: setpoint,
    deadbandC: a.hvacDeadbandC,
    internalGainKw,
    mode,
    // Start each unit at a random point in its deadband so the population is not
    // synchronised at t=0.
    tInC: setpoint + rng.range(-a.hvacDeadbandC, a.hvacDeadbandC),
    on: rng.bool(0.4),
    offsetC: 0,
    discomfortDegHours: 0,
  };
}

/** Heat-pump COP degrades as it gets colder; resistance backup floors it at 1. */
function heatingCop(nominal: number, tAmbC: number): number {
  return clamp(nominal - 0.075 * Math.max(0, 18 - tAmbC), 1.0, nominal);
}

/**
 * Advance one 15-minute interval.
 * @returns average electrical demand over the interval, kW.
 */
export function stepHvac(h: HvacAgent, tAmbC: number, dtHours: number): number {
  const setpoint = h.baseSetpointC + h.offsetC;
  const dt = dtHours / SUBSTEPS;
  const tau = h.r * h.c;
  const decay = Math.exp(-dt / tau);
  const cop = h.mode === 'cooling' ? h.cop : heatingCop(h.cop, tAmbC);

  let onSubsteps = 0;
  for (let s = 0; s < SUBSTEPS; s++) {
    // Thermostat decision on the temperature at the start of the sub-step.
    if (h.mode === 'cooling') {
      if (h.tInC > setpoint + h.deadbandC) h.on = true;
      else if (h.tInC < setpoint - h.deadbandC) h.on = false;
    } else {
      if (h.tInC < setpoint - h.deadbandC) h.on = true;
      else if (h.tInC > setpoint + h.deadbandC) h.on = false;
    }
    if (h.on) onSubsteps++;

    // Steady-state temperature the room is heading toward under current forcing.
    const qTh = h.on ? h.qRatedTh : 0;
    const signed = h.mode === 'cooling' ? -qTh : qTh;
    const tEq = tAmbC + (h.internalGainKw + signed) * h.r;
    h.tInC = tEq + (h.tInC - tEq) * decay;

    // Comfort accounting is measured against the occupant's own setpoint, not
    // the commanded one, so a utility-driven offset shows up as discomfort.
    const dev =
      h.mode === 'cooling'
        ? Math.max(0, h.tInC - h.baseSetpointC - h.deadbandC)
        : Math.max(0, h.baseSetpointC - h.deadbandC - h.tInC);
    h.discomfortDegHours += dev * dt;
  }

  const duty = onSubsteps / SUBSTEPS;
  return (duty * h.qRatedTh) / cop;
}
