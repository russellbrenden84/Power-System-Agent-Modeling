/**
 * Mechanism 1 — price signals (orchestrated).
 *
 * Two distinct effects are modelled and they behave very differently:
 *
 *   Elastic response: discretionary base load falls when price rises, following
 *   a constant-elasticity form. A configurable share of the avoided energy is
 *   *deferred* rather than conserved, and repaid on an exponential decay once
 *   the price falls. That deferred energy is where secondary peaks come from.
 *
 *   Scheduling response: equipment with a timer or a schedule — EV chargers,
 *   pool pumps, water heaters — does not respond elastically at all. It moves
 *   wholesale to the boundary of the cheap period. Everyone's boundary is the
 *   same instant, so this response is perfectly synchronised. It is the reason a
 *   rate design that fixes the evening peak can manufacture a worse one at 21:00.
 */

import { clamp } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { CustomerAgent } from '../agents/customer.ts';

export interface PriceContext {
  priceCents: number;
  referenceCents: number;
  dtHours: number;
  isHighPrice: boolean;
  assumptions: Assumptions;
}

export interface PriceResponseResult {
  /** Multiplier applied to the agent's base load this interval. */
  factor: number;
  /** Additional load from repaying previously deferred energy, kW. */
  reboundKw: number;
  reason: string | null;
  /** Category of `reason`, so an ongoing response is logged once. */
  reasonKey: string | null;
}

/**
 * Constant-elasticity demand response with explicit energy bookkeeping.
 *
 * `deferredKwh` is agent state: energy avoided during high prices that has not
 * yet been repaid. It is repaid whenever price is at or below the reference,
 * with a time constant set by `reboundDecayHours`.
 */
export function applyPriceResponse(
  ag: CustomerAgent,
  baseKw: number,
  ctx: PriceContext,
): PriceResponseResult {
  const a = ctx.assumptions;
  const ratio = clamp(ctx.priceCents / Math.max(1, ctx.referenceCents), 0.1, 12);

  // Q/Qref = (P/Pref)^ε with ε negative, floored so no price zeroes out the load.
  const factor = clamp(Math.pow(ratio, ag.elasticity), 0.45, 1.35);

  let reason: string | null = null;
  let reasonKey: string | null = null;
  let reboundKw = 0;

  if (factor < 0.999) {
    const avoidedKwh = baseKw * (1 - factor) * ctx.dtHours;
    ag.deferredKwh += avoidedKwh * a.shiftedEnergyShare;
    reasonKey = 'price-reduction';
    reason =
      `Price ${ctx.priceCents.toFixed(0)} ¢/kWh vs ${ctx.referenceCents.toFixed(0)} ¢ reference ` +
      `→ discretionary load cut ${((1 - factor) * 100).toFixed(0)} % (ε = ${ag.elasticity.toFixed(3)})`;
  } else if (ag.deferredKwh > 0.001 && ratio <= 1.02) {
    // Repay deferred energy on an exponential decay.
    const tau = Math.max(0.25, a.reboundDecayHours);
    const releaseKwh = ag.deferredKwh * (1 - Math.exp(-ctx.dtHours / tau));
    reboundKw = (releaseKwh / ctx.dtHours) * ag.reboundFactor;
    ag.deferredKwh -= releaseKwh;
    if (reboundKw > 0.05) {
      reasonKey = 'price-rebound';
      reason = `Repaying ${releaseKwh.toFixed(2)} kWh deferred out of the high-price window`;
    }
  }

  return { factor, reboundKw, reason, reasonKey };
}

/**
 * Non-orchestrated scheduling response: move a pool pump's run window into the
 * cheap period. Because the rate boundary is the same for everyone, this is a
 * synchronising behaviour, not a diversifying one.
 */
export function shiftPoolPumpToOffPeak(
  ag: CustomerAgent,
  offPeakStart: number,
  enabled: boolean,
): boolean {
  if (!ag.poolPump) return false;
  const target = enabled ? offPeakStart + 0.5 : ag.poolPump.defaultStartHour;
  if (Math.abs(ag.poolPump.startHour - target) < 1e-6) return false;
  ag.poolPump.startHour = target;
  return true;
}
