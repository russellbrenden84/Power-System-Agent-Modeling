/**
 * Exogenous drivers: everything the agents experience but do not influence.
 *
 * Temperature, irradiance and price are precomputed for the whole horizon so
 * every agent in a run sees an identical signal — that shared signal is exactly
 * what produces load coincidence.
 */

import { Rng, clamp } from './rng.ts';
import type { ScenarioConfig } from './scenarioConfig.ts';
import type { Season, SkyCondition } from './types.ts';

export const STEPS_PER_HOUR = 4;
export const STEPS_PER_DAY = 24 * STEPS_PER_HOUR;
export const DT_HOURS = 1 / STEPS_PER_HOUR;

interface SeasonProfile {
  tMinC: number;
  tMaxC: number;
  /** Peak clear-sky plane-of-array irradiance, kW/m². */
  peakGhi: number;
  sunriseHour: number;
  sunsetHour: number;
  mode: 'cooling' | 'heating';
  label: string;
}

export const SEASON_PROFILES: Record<Season, SeasonProfile> = {
  summerPeak: {
    tMinC: 26,
    tMaxC: 41,
    peakGhi: 0.98,
    sunriseHour: 5.8,
    sunsetHour: 19.4,
    mode: 'cooling',
    label: 'Summer design day (41 °C / 106 °F)',
  },
  summerMild: {
    tMinC: 19,
    tMaxC: 30,
    peakGhi: 0.95,
    sunriseHour: 6.0,
    sunsetHour: 19.2,
    mode: 'cooling',
    label: 'Mild summer day (30 °C / 86 °F)',
  },
  shoulder: {
    tMinC: 13,
    tMaxC: 23,
    peakGhi: 0.82,
    sunriseHour: 6.7,
    sunsetHour: 18.3,
    mode: 'cooling',
    label: 'Shoulder season (23 °C / 73 °F)',
  },
  winterPeak: {
    tMinC: -6,
    tMaxC: 4,
    peakGhi: 0.55,
    sunriseHour: 7.4,
    sunsetHour: 17.0,
    mode: 'heating',
    label: 'Winter design day (−6 °C / 21 °F)',
  },
};

const SKY_FACTOR: Record<SkyCondition, { mean: number; volatility: number }> = {
  clear: { mean: 0.98, volatility: 0.02 },
  partly: { mean: 0.74, volatility: 0.22 },
  overcast: { mean: 0.3, volatility: 0.08 },
};

export interface Exogenous {
  steps: number;
  /** Hour offset from the start of the horizon for each step. */
  hour: Float64Array;
  /** Hour of day (0–24) for each step. */
  hourOfDay: Float64Array;
  day: Int32Array;
  tempC: Float64Array;
  /** Plane-of-array irradiance in kW/m², already including cloud effects. */
  ghi: Float64Array;
  priceCents: Float64Array;
  freqHz: Float64Array;
  mode: 'cooling' | 'heating';
  seasonLabel: string;
  /** True on steps inside the critical-peak-price window. */
  isCpp: Uint8Array;
  isOnPeak: Uint8Array;
}

function windowMask(steps: number, startHour: number, durationHours: number): Uint8Array {
  const m = new Uint8Array(steps);
  const s = Math.round(startHour * STEPS_PER_HOUR);
  const e = Math.round((startHour + durationHours) * STEPS_PER_HOUR);
  for (let t = Math.max(0, s); t < Math.min(steps, e); t++) m[t] = 1;
  return m;
}

/** Diurnal temperature: warmest mid-afternoon, coolest just before sunrise. */
function diurnalTemp(hourOfDay: number, tMin: number, tMax: number): number {
  const mean = (tMin + tMax) / 2;
  const amp = (tMax - tMin) / 2;
  // Peak at 16:00, trough at 05:00 — asymmetric via a shifted cosine.
  return mean - amp * Math.cos((2 * Math.PI * (hourOfDay - 4.5)) / 24);
}

function clearSkyGhi(hourOfDay: number, p: SeasonProfile): number {
  if (hourOfDay <= p.sunriseHour || hourOfDay >= p.sunsetHour) return 0;
  const x = (hourOfDay - p.sunriseHour) / (p.sunsetHour - p.sunriseHour);
  return p.peakGhi * Math.pow(Math.sin(Math.PI * x), 1.15);
}

export function buildExogenous(cfg: ScenarioConfig): Exogenous {
  const steps = cfg.horizonDays * STEPS_PER_DAY;
  const p = SEASON_PROFILES[cfg.season];
  const rng = new Rng(cfg.seed, 'exogenous');

  const hour = new Float64Array(steps);
  const hourOfDay = new Float64Array(steps);
  const day = new Int32Array(steps);
  const tempC = new Float64Array(steps);
  const ghi = new Float64Array(steps);
  const freqHz = new Float64Array(steps);

  const sky = SKY_FACTOR[cfg.sky];
  let cloudState = sky.mean;

  for (let t = 0; t < steps; t++) {
    const h = t * DT_HOURS;
    hour[t] = h;
    hourOfDay[t] = h % 24;
    day[t] = Math.floor(h / 24);

    // Day-over-day drift so a multi-day horizon is not a perfect repeat.
    const drift = day[t] * rngDrift(cfg.seed, day[t]);
    tempC[t] = diurnalTemp(hourOfDay[t], p.tMinC + drift, p.tMaxC + drift);

    // AR(1) cloud process, resampled each interval.
    cloudState = clamp(
      0.7 * cloudState + 0.3 * sky.mean + rng.normal(0, sky.volatility),
      0.05,
      1.0,
    );
    ghi[t] = clearSkyGhi(hourOfDay[t], p) * cloudState;
    freqHz[t] = 60;
  }

  // ---- Price ---------------------------------------------------------------
  const priceCents = new Float64Array(steps);
  const isOnPeak = new Uint8Array(steps);
  const r = cfg.rate;
  for (let t = 0; t < steps; t++) {
    const hod = hourOfDay[t];
    const onPeak = hod >= r.onPeakStart && hod < r.onPeakEnd;
    const superOff = hod >= r.offPeakStart || hod < r.onPeakStart - 1;
    isOnPeak[t] = onPeak ? 1 : 0;
    switch (r.design) {
      case 'flat':
        priceCents[t] = r.flatCents;
        break;
      case 'tou':
      case 'touCpp':
        priceCents[t] = onPeak ? r.onPeakCents : superOff ? r.offPeakCents : r.shoulderCents;
        break;
      case 'rtp': {
        // Real-time price proxy: a convex function of the normalised system load
        // shape, floored and capped the way a retail RTP product would be.
        const shape = 0.55 + 0.45 * Math.sin((2 * Math.PI * (hod - 9)) / 24);
        priceCents[t] = clamp(
          r.offPeakCents * Math.pow(Math.max(0.2, shape) / 0.6, 2.4),
          r.offPeakCents * 0.5,
          r.cppCents,
        );
        break;
      }
    }
  }

  let isCpp = new Uint8Array(steps);
  if (r.design === 'touCpp') {
    // CPP repeats on every day of the horizon.
    isCpp = new Uint8Array(steps);
    for (let d = 0; d < cfg.horizonDays; d++) {
      const m = windowMask(
        steps,
        d * 24 + r.cppEvent.startHour,
        r.cppEvent.durationHours,
      );
      for (let t = 0; t < steps; t++) if (m[t]) isCpp[t] = 1;
    }
    for (let t = 0; t < steps; t++) if (isCpp[t]) priceCents[t] = r.cppCents;
  }

  // ---- Frequency excursion -------------------------------------------------
  if (cfg.inverter.excursionEnabled && cfg.inverter.excursionFreqHz !== 60) {
    const m = windowMask(
      steps,
      cfg.inverter.excursion.startHour,
      cfg.inverter.excursion.durationHours,
    );
    for (let t = 0; t < steps; t++) if (m[t]) freqHz[t] = cfg.inverter.excursionFreqHz;
  }

  return {
    steps,
    hour,
    hourOfDay,
    day,
    tempC,
    ghi,
    priceCents,
    freqHz,
    mode: p.mode,
    seasonLabel: p.label,
    isCpp,
    isOnPeak,
  };
}

/** Deterministic per-day temperature drift, ±1.5 °C. */
function rngDrift(seed: number, day: number): number {
  const r = new Rng(seed + day * 7919, 'drift');
  return r.range(-1.5, 1.5);
}

/** Reference price used as the denominator for elasticity calculations. */
export function referencePrice(ex: Exogenous): number {
  let sum = 0;
  for (let t = 0; t < ex.steps; t++) sum += ex.priceCents[t];
  return Math.max(1, sum / ex.steps);
}
