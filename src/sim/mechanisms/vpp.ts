/**
 * Mechanism 3 — VPP / aggregator dispatch (orchestrated).
 *
 * The aggregator is modelled as a real controller with real handicaps:
 *
 *   Telemetry lag — it dispatches against the grid state it observed some minutes
 *   ago, not the state now. On a steep evening ramp that means it is always
 *   chasing the peak rather than shaving it.
 *
 *   Partial compliance — only a fraction of the commanded MW arrives, because
 *   devices are already at their limits, communications fail, or customers have
 *   opted out. Realised VPP performance sits well below nameplate.
 *
 *   Reserve and state of charge — a battery holding a backup reserve, or one that
 *   already emptied itself on self-consumption, contributes nothing when called.
 *   The engine enforces this downstream, so the delivered MW here is a request,
 *   not a guarantee.
 */

import { clamp } from '../rng.ts';
import type { CustomerAgent } from '../agents/customer.ts';
import type { VppConfig } from '../scenarioConfig.ts';

export interface VppFleet {
  /** Agents under aggregator control with a dispatchable battery. */
  batteryIds: number[];
  evIds: number[];
  /** Sum of nameplate power of enrolled batteries, kW. */
  batteryCapacityKw: number;
  evCapacityKw: number;
}

export function buildVppFleet(agents: CustomerAgent[], cfg: VppConfig): VppFleet {
  const fleet: VppFleet = {
    batteryIds: [],
    evIds: [],
    batteryCapacityKw: 0,
    evCapacityKw: 0,
  };
  for (const ag of agents) {
    if (!ag.enrolledVpp) continue;
    if (cfg.includeBatteries && ag.battery) {
      fleet.batteryIds.push(ag.id);
      fleet.batteryCapacityKw += ag.battery.powerKw;
    }
    if (cfg.includeEvs && ag.ev) {
      fleet.evIds.push(ag.id);
      fleet.evCapacityKw += ag.ev.chargerKw;
    }
  }
  return fleet;
}

export interface VppDispatch {
  /** MW of net reduction the aggregator is asking the fleet for. */
  requestedMw: number;
  /**
   * Fraction of each enrolled device's nameplate power that is commanded — the
   * pro-rata allocation. Multiplied by the device rating and by the compliance
   * factor to get the actual per-device command in kW.
   */
  utilisation: number;
  active: boolean;
  reason: string;
}

/**
 * Compute the dispatch command for one interval.
 *
 * @param observedFeederMw net load the aggregator can see — deliberately the
 *   value from `telemetryLagSteps` intervals ago.
 */
export function computeDispatch(
  cfg: VppConfig,
  active: boolean,
  observedSystemMw: number,
  observedWorstFeederPct: number,
  fleet: VppFleet,
): VppDispatch {
  if (!active || (fleet.batteryIds.length === 0 && fleet.evIds.length === 0)) {
    return { requestedMw: 0, utilisation: 0, active: false, reason: 'No dispatch' };
  }

  let requestedMw = cfg.targetMw;
  let reason = `Aggregator target ${cfg.targetMw.toFixed(2)} MW`;

  if (cfg.followFeederHeadroom) {
    // Shave only what is needed to bring the worst feeder to the target loading.
    const excessPct = Math.max(0, observedWorstFeederPct - cfg.feederTargetPct);
    requestedMw = (excessPct / 100) * (observedSystemMw / Math.max(1e-6, observedWorstFeederPct / 100));
    requestedMw = Math.max(0, requestedMw);
    reason =
      `Headroom mode — worst feeder observed at ${observedWorstFeederPct.toFixed(1)} % ` +
      `against a ${cfg.feederTargetPct} % target`;
  }

  const totalCapacityKw = fleet.batteryCapacityKw + fleet.evCapacityKw;
  if (totalCapacityKw <= 0 || requestedMw <= 0) {
    return { requestedMw: 0, utilisation: 0, active: true, reason };
  }

  // Pro-rata allocation across the enrolled fleet by nameplate power.
  const requestedKw = requestedMw * 1000;
  const utilisation = clamp(requestedKw / totalCapacityKw, 0, 1);

  return { requestedMw, utilisation, active: true, reason };
}
