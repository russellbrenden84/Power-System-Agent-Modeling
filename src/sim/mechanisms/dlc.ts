/**
 * Mechanism 2 — direct load control / demand response events (orchestrated).
 *
 * The gap between "enrolled MW" and "delivered MW" is modelled explicitly:
 *   enrolled × (1 − override rate) × per-device availability = actual shed.
 *
 * The second half of the mechanism matters as much as the first. When the event
 * ends, every controlled thermostat in the territory is at the top of its
 * deadband simultaneously and every water heater tank is cold. Diversity — the
 * thing that normally keeps aggregate load smooth — has been destroyed by the
 * event itself, and it takes a couple of thermal time constants to rebuild. That
 * is the snapback.
 */

import { Rng } from '../rng.ts';
import type { Assumptions } from '../assumptions.ts';
import type { CustomerAgent } from '../agents/customer.ts';
import type { DrConfig } from '../scenarioConfig.ts';

export interface DrState {
  active: boolean;
  /** Step at which the current event started, or −1. */
  startStep: number;
  endStep: number;
  /** Steps since the event ended, for snapback attribution. */
  stepsSinceEnd: number;
}

export function drWindow(cfg: DrConfig, stepsPerHour: number): { start: number; end: number } {
  return {
    start: Math.round(cfg.event.startHour * stepsPerHour),
    end: Math.round((cfg.event.startHour + cfg.event.durationHours) * stepsPerHour),
  };
}

export interface DrDecision {
  participating: boolean;
  reason: string | null;
}

/**
 * Decide, for one agent at one step, whether it is currently delivering shed.
 *
 * Three separate filters apply: enrollment (a programme fact), the per-event
 * override roll (a decision made once at event start), and comfort — an agent
 * that has run past its own tolerance abandons the event part-way through, which
 * is why realised shed decays over a long event rather than holding flat.
 */
export function evaluateDrParticipation(
  ag: CustomerAgent,
  step: number,
  state: DrState,
  a: Assumptions,
  rng: Rng,
): DrDecision {
  if (!state.active) {
    ag.overriddenThisEvent = false;
    return { participating: false, reason: null };
  }
  if (!ag.enrolledDr) return { participating: false, reason: null };

  // The opt-out decision is taken once, at the start of the event.
  if (step === state.startStep) {
    ag.overriddenThisEvent = rng.bool(ag.overrideProb);
    if (ag.overriddenThisEvent) {
      return {
        participating: false,
        reason: `Opted out of the event at start (override probability ${(ag.overrideProb * 100).toFixed(0)} %)`,
      };
    }
  }
  if (ag.overriddenThisEvent) return { participating: false, reason: null };

  // Respect the delay between the dispatch and the device actually acting.
  if (step < state.startStep + ag.responseDelaySteps) {
    return { participating: false, reason: null };
  }

  // Comfort-driven mid-event abandonment.
  if (ag.hvac && ag.hvac.discomfortDegHours > ag.comfortToleranceDegH) {
    if (!ag.overriddenThisEvent) {
      ag.overriddenThisEvent = true;
      return {
        participating: false,
        reason:
          `Abandoned the event — accumulated ${ag.hvac.discomfortDegHours.toFixed(1)} °C·h of ` +
          `discomfort against a ${ag.comfortToleranceDegH.toFixed(1)} °C·h tolerance`,
      };
    }
  }

  void a;
  return { participating: true, reason: null };
}

/** Apply or release the control commands for this interval. */
export function applyDrCommands(
  ag: CustomerAgent,
  participating: boolean,
  cfg: DrConfig,
  a: Assumptions,
  coolingMode: boolean,
): string | null {
  let note: string | null = null;

  if (ag.hvac) {
    const offset = participating && cfg.controlsHvac
      ? coolingMode
        ? a.drSetpointOffsetC
        : -a.drSetpointOffsetC
      : 0;
    if (offset !== ag.hvac.offsetC) {
      ag.hvac.offsetC = offset;
      note =
        offset !== 0
          ? `Thermostat setpoint moved ${offset > 0 ? '+' : ''}${offset.toFixed(1)} °C by direct load control`
          : `Thermostat setpoint restored to ${ag.hvac.baseSetpointC.toFixed(1)} °C — recovery begins`;
    }
  }

  if (ag.waterHeater) {
    const shed = participating && cfg.controlsWaterHeater;
    if (shed !== ag.waterHeater.shed) {
      ag.waterHeater.shed = shed;
      if (!note) {
        note = shed
          ? 'Water heater element locked out for the event'
          : 'Water heater element released — tank recovers';
      }
    }
  }

  if (ag.poolPump) {
    const shed = participating && cfg.controlsPoolPump;
    if (shed !== ag.poolPump.shed) {
      ag.poolPump.shed = shed;
      if (!note) note = shed ? 'Pool pump shed' : 'Pool pump released';
    }
  }

  return note;
}
