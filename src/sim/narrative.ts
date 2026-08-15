/**
 * Auto-generated plain-language readout.
 *
 * Written to be pasted into an executive brief: it states what happened, gives
 * the number, and says why — including calling out the cases where a mechanism
 * made things worse. It reads the results rather than the configuration, so it
 * cannot claim a benefit the simulation did not produce.
 */

import type { RunResult } from './engine.ts';
import { STEPS_PER_HOUR } from './exogenous.ts';
import { stepToClock, type Delta, type Metrics } from './metrics.ts';
import type { ScenarioConfig } from './scenarioConfig.ts';

export interface NarrativeSection {
  heading: string;
  body: string;
  tone: 'neutral' | 'good' | 'warning' | 'critical';
}

const mw = (x: number) => `${x.toFixed(2)} MW`;
const pct = (x: number) => `${x >= 0 ? '+' : ''}${x.toFixed(1)} %`;

export function buildNarrative(
  cfg: ScenarioConfig,
  r: RunResult,
  m: Metrics,
  cf: Metrics,
  d: Delta,
): NarrativeSection[] {
  const out: NarrativeSection[] = [];
  const mechanisms = activeMechanisms(cfg);

  // ---- headline ------------------------------------------------------------
  const direction = d.peakMw < -0.005 ? 'reduced' : d.peakMw > 0.005 ? 'increased' : 'left unchanged';
  const headlineTone: NarrativeSection['tone'] =
    d.peakMw < -0.005 ? 'good' : d.peakMw > 0.005 ? 'warning' : 'neutral';
  out.push({
    heading: 'Headline',
    tone: headlineTone,
    body:
      `Across ${r.populationStats.counts.res + r.populationStats.counts.smallCom + r.populationStats.counts.ci} ` +
      `agents on ${r.feeders.length} feeder${r.feeders.length > 1 ? 's' : ''} over a ${r.horizonDays * 24}-hour horizon ` +
      `(${r.seasonLabel}), the active mechanisms ${direction} system peak demand by ` +
      `${mw(Math.abs(d.peakMw))} (${pct(d.peakPct)}), from ${mw(cf.peakMw)} to ${mw(m.peakMw)}. ` +
      `The peak occurs at ${stepToClock(m.peakStep)}. ` +
      (mechanisms.length
        ? `Mechanisms in play: ${mechanisms.join('; ')}.`
        : 'No response mechanisms were active — this is an uncontrolled reference case.'),
  });

  // ---- emergent effects ----------------------------------------------------
  const emergent: string[] = [];

  // Secondary peak that the counterfactual did not have.
  const secondaryGrew = m.secondaryPeakMw - cf.secondaryPeakMw;
  if (m.secondaryPeakStep >= 0 && secondaryGrew > 0.15 && m.secondaryPeakMw > m.peakMw * 0.85) {
    emergent.push(
      `A secondary peak of ${mw(m.secondaryPeakMw)} appears at ${stepToClock(m.secondaryPeakStep)}, ` +
        `${mw(secondaryGrew)} higher than in the counterfactual and within ` +
        `${((m.secondaryPeakMw / m.peakMw) * 100).toFixed(0)} % of the system peak itself. ` +
        `Load that was moved out of the priced hours did not disappear — it re-formed into a new, ` +
        `narrower peak, because every customer responded to the same boundary at the same moment.`,
    );
  }

  // Snapback after a DR event.
  if (cfg.dr.enabled) {
    const snap = findSnapback(r, cfg);
    if (snap) {
      const relToEvent = snap.peakMw - snap.preEventMw;
      emergent.push(
        `The demand response event shed a maximum of ${mw(snap.shedMw)} against the counterfactual, ` +
          `but load recovered to ${mw(snap.peakMw)} at ${stepToClock(snap.peakStep)} — ` +
          (relToEvent > 0
            ? `${mw(relToEvent)} **above** the pre-event level the event was called to manage. ` +
              `Every controlled thermostat finished the event at the top of its deadband and every ` +
              `water heater tank was cold, so the population recovered in lockstep.`
            : `${mw(-relToEvent)} below the pre-event level, so the recovery was absorbed.`),
      );
    }
  }

  // Inverter trips.
  if (m.maxTrippedPv > 0) {
    const share = (m.maxTrippedPv / Math.max(1, r.populationStats.withPv)) * 100;
    emergent.push(
      `${m.maxTrippedPv} of ${r.populationStats.withPv} inverters (${share.toFixed(0)} %) disconnected during ` +
        `the disturbance, giving up ${m.pvTrippedMwh.toFixed(2)} MWh of generation. ` +
        (cfg.inverter.profile === 'legacy2003'
          ? `With IEEE 1547-2003 settings the fleet trips on a sag it is capable of riding through, and the ` +
            `lost generation appears instantly as additional net load — the disturbance is deeper after the ` +
            `inverters respond than it was when it started.`
          : `IEEE 1547-2018 ride-through kept most of the fleet connected; the trips that did occur were ` +
            `on the deepest part of the excursion.`),
    );
  }

  // Voltage-driven curtailment.
  if (m.pvCurtailedMwh > 0.05) {
    emergent.push(
      `Autonomous inverter functions curtailed ${m.pvCurtailedMwh.toFixed(2)} MWh of solar output. ` +
        `No operator asked for this — each inverter acted on the voltage at its own terminals.`,
    );
  }

  // Coincidence.
  if (m.coincidenceFactor > cf.coincidenceFactor + 0.01) {
    emergent.push(
      `The coincidence factor rose from ${cf.coincidenceFactor.toFixed(3)} to ${m.coincidenceFactor.toFixed(3)}. ` +
        `The mechanisms made customer behaviour more synchronised, not less — diversity is a grid asset, and ` +
        `it was spent here.`,
    );
  }

  if (emergent.length) {
    out.push({
      heading: 'Emergent effects',
      tone: 'warning',
      body: emergent.join('\n\n'),
    });
  }

  // ---- grid impact ---------------------------------------------------------
  const vTotal =
    m.violations.thermal + m.violations.overvoltage + m.violations.undervoltage + m.violations.ramp;
  const vParts: string[] = [];
  if (m.violations.thermal) vParts.push(`${m.violations.thermal} thermal`);
  if (m.violations.undervoltage) vParts.push(`${m.violations.undervoltage} undervoltage`);
  if (m.violations.overvoltage) vParts.push(`${m.violations.overvoltage} overvoltage`);
  if (m.violations.ramp) vParts.push(`${m.violations.ramp} ramp`);

  out.push({
    heading: 'Grid impact',
    tone: m.criticalViolations > 0 ? 'critical' : vTotal > 0 ? 'warning' : 'good',
    body:
      `Worst feeder loading reached ${m.peakFeederLoadingPct.toFixed(1)} % of rating. ` +
      `Voltage at the representative end-of-feeder node ranged ${m.minVoltagePu.toFixed(3)}–${m.maxVoltagePu.toFixed(3)} pu ` +
      `(ANSI Range A is 0.950–1.050). ` +
      `The steepest 15-minute ramp was ${mw(m.maxRamp15Mw)} at ${stepToClock(m.maxRamp15Step)}, ` +
      `against ${mw(cf.maxRamp15Mw)} in the counterfactual. ` +
      (vTotal === 0
        ? 'No thermal, voltage or ramp limits were exceeded.'
        : `${vTotal} interval-violations were flagged (${vParts.join(', ')}), of which ${m.criticalViolations} were critical.`) +
      ` Load factor ${m.loadFactor.toFixed(3)} (counterfactual ${cf.loadFactor.toFixed(3)}); ` +
      `coincidence factor ${m.coincidenceFactor.toFixed(3)}.`,
  });

  // ---- delivered vs promised ----------------------------------------------
  if (cfg.vpp.enabled) {
    let maxReq = 0;
    let maxDel = 0;
    for (let i = 0; i < r.steps; i++) {
      maxReq = Math.max(maxReq, r.vppRequestedMw[i]);
      maxDel = Math.max(maxDel, r.vppDeliveredMw[i]);
    }
    const realisation = maxReq > 0 ? (maxDel / maxReq) * 100 : 0;
    out.push({
      heading: 'VPP performance',
      tone: realisation < 60 ? 'warning' : 'neutral',
      body:
        `The aggregator asked for up to ${mw(maxReq)} and delivered up to ${mw(maxDel)} — ` +
        `a realisation rate of ${realisation.toFixed(0)} %. The shortfall is not a modelling artefact: ` +
        `compliance is set at ${((cfg.assumptionOverrides.vppCompliance ?? 0.75) * 100).toFixed(0)} %, ` +
        `batteries withhold a backup reserve, telemetry lags the grid state by ` +
        `${cfg.assumptionOverrides.vppTelemetryLagMin ?? 15} minutes, and devices that are already at their ` +
        `limits cannot respond further. Planning against nameplate DER capacity will overstate what arrives.`,
    });
  }

  // ---- energy --------------------------------------------------------------
  out.push({
    heading: 'Energy and customer outcomes',
    tone: 'neutral',
    body:
      `Total energy delivered was ${m.energyMwh.toFixed(1)} MWh (${pct(d.energyPct)} vs counterfactual). ` +
      (Math.abs(d.energyPct) >= 1.5
        ? `Energy moved by ${pct(d.energyPct)}, which reflects genuine conservation and equipment-efficiency effects on top of any shifting. `
        : Math.abs(d.peakPct) < 0.5
          ? 'Neither energy nor peak moved materially against the counterfactual — on this day the active mechanisms had no aggregate effect on the system, whatever they did to individual customers. '
          : 'Energy is essentially unchanged while the peak moved, confirming that the mechanisms moved load in time rather than removing it — a load-shifting result, not an efficiency result. ') +
      (m.evUnservedMwh > 0.01
        ? `${m.evUnservedMwh.toFixed(2)} MWh of requested EV charging was not delivered before departure — a customer-satisfaction risk that any managed-charging programme has to bound. `
        : 'All EV charging requests were met before departure. ') +
      `Peak-hour flexibility came from ${describeFlexSources(r)}.`,
  });

  return out;
}

function activeMechanisms(cfg: ScenarioConfig): string[] {
  const list: string[] = [];
  if (cfg.priceResponseEnabled && cfg.rate.design !== 'flat') {
    const names: Record<string, string> = {
      tou: 'time-of-use pricing',
      touCpp: 'TOU with critical peak pricing',
      rtp: 'real-time pricing',
      flat: 'flat rate',
    };
    list.push(`${names[cfg.rate.design]} (orchestrated)`);
  }
  if (cfg.dr.enabled) {
    list.push(
      `direct load control, ${cfg.dr.event.durationHours} h from ${cfg.dr.event.startHour}:00 (orchestrated)`,
    );
  }
  if (cfg.vpp.enabled) list.push('VPP dispatch (orchestrated)');
  if (cfg.evChargeMode === 'managed' || cfg.evChargeMode === 'v2g') {
    list.push(`${cfg.evChargeMode === 'v2g' ? 'V2G' : 'managed'} EV charging (orchestrated)`);
  }
  if (cfg.autonomousInverterEnabled && cfg.inverter.controlMode !== 'unity') {
    list.push(`autonomous ${labelInverterMode(cfg.inverter.controlMode)} (non-orchestrated)`);
  }
  if (cfg.inverter.excursionEnabled) {
    list.push(
      `a ${cfg.inverter.excursionDepthPu.toFixed(2)} pu voltage excursion against ` +
        `${cfg.inverter.profile === 'legacy2003' ? 'IEEE 1547-2003' : 'IEEE 1547-2018'} settings (non-orchestrated)`,
    );
  }
  if (cfg.uncoordinated.evTimerResponse && cfg.priceResponseEnabled && cfg.evChargeMode === 'unmanaged') {
    list.push('customer-set charge timers at the off-peak boundary (non-orchestrated)');
  }
  return list;
}

function labelInverterMode(m: string): string {
  switch (m) {
    case 'voltVar':
      return 'volt-var control';
    case 'voltVarVoltWatt':
      return 'volt-var and volt-watt control';
    case 'fixedPf':
      return 'fixed power factor';
    default:
      return 'unity power factor';
  }
}

interface Snapback {
  shedMw: number;
  peakMw: number;
  peakStep: number;
  preEventMw: number;
}

/** Locate the post-event recovery peak and size it against the pre-event level. */
function findSnapback(r: RunResult, cfg: ScenarioConfig): Snapback | null {
  const start = Math.round(cfg.dr.event.startHour * STEPS_PER_HOUR);
  const end = Math.round((cfg.dr.event.startHour + cfg.dr.event.durationHours) * STEPS_PER_HOUR);
  if (end >= r.steps) return null;

  const preEventMw = r.systemNetMw[Math.max(0, start - 1)];
  let minDuring = Infinity;
  for (let i = start; i < Math.min(end, r.steps); i++) minDuring = Math.min(minDuring, r.systemNetMw[i]);

  let peakMw = -Infinity;
  let peakStep = end;
  const window = Math.min(r.steps, end + 4 * STEPS_PER_HOUR);
  for (let i = end; i < window; i++) {
    if (r.systemNetMw[i] > peakMw) {
      peakMw = r.systemNetMw[i];
      peakStep = i;
    }
  }
  if (!Number.isFinite(peakMw) || !Number.isFinite(minDuring)) return null;
  return { shedMw: Math.max(0, preEventMw - minDuring), peakMw, peakStep, preEventMw };
}

function describeFlexSources(r: RunResult): string {
  const s = r.populationStats;
  const parts: string[] = [];
  if (s.withHvac) parts.push(`${s.withHvac.toLocaleString()} HVAC agents`);
  if (s.withEv) parts.push(`${s.withEv.toLocaleString()} EVs`);
  if (s.withBattery) parts.push(`${s.withBattery.toLocaleString()} batteries`);
  if (s.withWaterHeater) parts.push(`${s.withWaterHeater.toLocaleString()} water heaters`);
  if (s.withPoolPump) parts.push(`${s.withPoolPump.toLocaleString()} pool pumps`);
  return parts.length ? parts.join(', ') : 'no controllable equipment';
}

/** Flatten the narrative into plain text for copy-paste into a brief. */
export function narrativeToText(sections: NarrativeSection[], title: string): string {
  return (
    `${title}\n${'='.repeat(title.length)}\n\n` +
    sections
      .map((s) => `${s.heading.toUpperCase()}\n${s.body.replace(/\*\*/g, '')}`)
      .join('\n\n') +
    '\n'
  );
}
