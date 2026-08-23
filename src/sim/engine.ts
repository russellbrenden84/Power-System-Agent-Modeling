/**
 * The simulation engine.
 *
 * One pass over the horizon. At each 15-minute interval:
 *   1. resolve which mechanisms are active,
 *   2. issue control commands to the affected equipment agents,
 *   3. step every agent's equipment and accumulate demand onto its feeder,
 *   4. solve the feeder voltage against the inverter response as a fixed point,
 *   5. run the voltage regulators and record violations.
 *
 * Step 4 is the only place the model closes a physical loop: inverter output
 * depends on voltage, and voltage depends on inverter output. Everything else is
 * a forward pass, which is what keeps 5,000 agents × 288 intervals fast enough to
 * run interactively.
 */

import { Rng, clamp } from './rng.ts';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from './assumptions.ts';
import {
  buildExogenous,
  referencePrice,
  DT_HOURS,
  STEPS_PER_HOUR,
  SEASON_PROFILES,
  type Exogenous,
} from './exogenous.ts';
import type { ScenarioConfig } from './scenarioConfig.ts';
import { buildPopulation, baseLoadKw, type CustomerAgent, type Population } from './agents/customer.ts';
import { stepHvac } from './agents/hvac.ts';
import { stepEv, updateEvPresence } from './agents/ev.ts';
import { stepBattery } from './agents/battery.ts';
import { stepPoolPump, stepWaterHeater } from './agents/deferrable.ts';
import {
  availablePv,
  commitPv,
  evaluatePv,
  shiftedGhi,
  type ExcursionState,
  type PvOutput,
} from './agents/pv.ts';
import { applyPriceResponse, shiftPoolPumpToOffPeak } from './mechanisms/price.ts';
import { applyDrCommands, evaluateDrParticipation, drWindow, type DrState } from './mechanisms/dlc.ts';
import { buildVppFleet, computeDispatch } from './mechanisms/vpp.ts';
import {
  checkViolations,
  createFeeders,
  feederVoltage,
  stepRegulator,
  violationLimits,
} from './grid.ts';
import { STACK_ORDER, type DecisionNote, type EquipmentKind, type Violation } from './types.ts';

/** Number of agents whose full trace is recorded for the inspector. */
const SAMPLE_SIZE = 14;

/** Decision-log priorities — highest wins when an agent has several notes. */
const NOTE_ROUTINE = 1; // ongoing price elasticity / rebound
const NOTE_BEHAVIOUR = 2; // customer-initiated behaviour such as pre-cooling
const NOTE_EQUIPMENT = 3; // equipment state transitions
const NOTE_EVENT = 4; // dispatched events and VPP commands
/** Fixed-point iterations for the voltage / inverter loop. */
const VOLTAGE_ITERATIONS = 4;
/**
 * Unrecorded warm-up intervals run before the horizon starts.
 *
 * Equipment agents are initialised at random points in their control cycles, but
 * that is not the same as being *settled* — thermostats, tanks and batteries all
 * need a few intervals to find states consistent with the weather and the price
 * signal. Without a warm-up the first interval of every run carries a phantom
 * peak of everything that happened to start out calling for energy. The warm-up
 * wraps around the horizon (the day is treated as periodic), so it runs against
 * the conditions that genuinely precede hour zero.
 */
const BURN_IN_STEPS = 12;

export interface AgentTrace {
  id: number;
  cls: string;
  feederId: number;
  profile: Record<string, string>;
  totalKw: Float32Array;
  byKind: Record<EquipmentKind, Float32Array>;
  indoorTempC: Float32Array | null;
  evSoc: Float32Array | null;
  batterySoc: Float32Array | null;
  tankTempC: Float32Array | null;
  notes: DecisionNote[];
}

export interface FeederSeries {
  id: number;
  netMw: Float32Array;
  loadingPct: Float32Array;
  voltagePu: Float32Array;
  ratingMva: number;
}

export interface RunResult {
  scenarioId: string;
  scenarioName: string;
  steps: number;
  horizonDays: number;
  /** Hour offset from the start of the horizon. */
  hour: Float64Array;
  hourOfDay: Float64Array;

  /** System totals, MW. */
  systemNetMw: Float32Array;
  /** Gross load — net plus PV generation, i.e. what the customers consumed. */
  systemGrossMw: Float32Array;
  /** Per-equipment contribution stack, MW. PV is negative. */
  stack: Record<EquipmentKind, Float32Array>;

  feeders: FeederSeries[];
  worstLoadingPct: Float32Array;
  minVoltagePu: Float32Array;
  maxVoltagePu: Float32Array;

  tempC: Float64Array;
  ghi: Float64Array;
  priceCents: Float64Array;
  isOnPeak: Uint8Array;
  isCpp: Uint8Array;

  violations: Violation[];
  traces: AgentTrace[];

  /** Diagnostic counters. */
  pvCurtailedMwh: number;
  pvTrippedMwh: number;
  evUnservedMwh: number;
  drParticipating: Float32Array;
  vppDeliveredMw: Float32Array;
  vppRequestedMw: Float32Array;
  trippedPvCount: Float32Array;

  populationStats: Population['stats'];
  /**
   * Sum of every agent's own non-coincident peak demand, MW. The ratio of the
   * system peak to this is the coincidence factor — the single number that says
   * how much diversity the population still has.
   */
  sumAgentPeaksMw: number;
  seasonLabel: string;
  runtimeMs: number;
}

function emptySeries(n: number): Float32Array {
  return new Float32Array(n);
}

function makeStack(n: number): Record<EquipmentKind, Float32Array> {
  const out = {} as Record<EquipmentKind, Float32Array>;
  for (const k of STACK_ORDER) out[k] = emptySeries(n);
  return out;
}

export function resolveAssumptions(cfg: ScenarioConfig, base: Assumptions): Assumptions {
  return { ...base, ...cfg.assumptionOverrides };
}

export function runSimulation(
  cfg: ScenarioConfig,
  baseAssumptions: Assumptions = DEFAULT_ASSUMPTIONS,
  onProgress?: (fraction: number) => void,
): RunResult {
  const t0 = Date.now();
  const a = resolveAssumptions(cfg, baseAssumptions);
  const ex: Exogenous = buildExogenous(cfg);
  const n = ex.steps;
  const seasonProfile = SEASON_PROFILES[cfg.season];

  const pop = buildPopulation(a, {
    agentCount: cfg.agentCount,
    classMix: cfg.classMix,
    feederCount: Math.max(1, cfg.feederCount),
    dayType: cfg.dayType,
    seed: cfg.seed,
    mode: ex.mode,
    designTempC: ex.mode === 'cooling' ? seasonProfile.tMaxC : seasonProfile.tMinC,
    sampleSize: SAMPLE_SIZE,
  });
  const agents = pop.agents;
  const feeders = createFeeders(Math.max(1, cfg.feederCount), a);
  const limits = violationLimits(a);

  // Event rngs are separate streams so tweaking an event parameter does not
  // reshuffle the population.
  const drRng = new Rng(cfg.seed, 'dr-events');
  const noiseRng = new Rng(cfg.seed, 'interval-noise');

  const refPrice = referencePrice(ex);
  const dr = drWindow(cfg.dr, STEPS_PER_HOUR);
  const vppStart = Math.round(cfg.vpp.event.startHour * STEPS_PER_HOUR);
  const vppEnd = Math.round((cfg.vpp.event.startHour + cfg.vpp.event.durationHours) * STEPS_PER_HOUR);
  const excStart = Math.round(cfg.inverter.excursion.startHour * STEPS_PER_HOUR);
  const excEnd = Math.max(
    excStart + 1,
    Math.round((cfg.inverter.excursion.startHour + cfg.inverter.excursion.durationHours) * STEPS_PER_HOUR),
  );
  const reconnectSteps = Math.max(1, Math.ceil(a.reconnectDelayMin / (60 * DT_HOURS)));
  const vppLagSteps = Math.round(a.vppTelemetryLagMin / (60 * DT_HOURS));
  const vppFleet = buildVppFleet(agents, cfg.vpp);

  // ---- output allocation ---------------------------------------------------
  const res: RunResult = {
    scenarioId: cfg.id,
    scenarioName: cfg.name,
    steps: n,
    horizonDays: cfg.horizonDays,
    hour: ex.hour,
    hourOfDay: ex.hourOfDay,
    systemNetMw: emptySeries(n),
    systemGrossMw: emptySeries(n),
    stack: makeStack(n),
    feeders: feeders.map((f) => ({
      id: f.id,
      netMw: emptySeries(n),
      loadingPct: emptySeries(n),
      voltagePu: emptySeries(n),
      ratingMva: f.ratingMva,
    })),
    worstLoadingPct: emptySeries(n),
    minVoltagePu: emptySeries(n),
    maxVoltagePu: emptySeries(n),
    tempC: ex.tempC,
    ghi: ex.ghi,
    priceCents: ex.priceCents,
    isOnPeak: ex.isOnPeak,
    isCpp: ex.isCpp,
    violations: [],
    traces: [],
    pvCurtailedMwh: 0,
    pvTrippedMwh: 0,
    evUnservedMwh: 0,
    drParticipating: emptySeries(n),
    vppDeliveredMw: emptySeries(n),
    vppRequestedMw: emptySeries(n),
    trippedPvCount: emptySeries(n),
    populationStats: pop.stats,
    sumAgentPeaksMw: 0,
    seasonLabel: ex.seasonLabel,
    runtimeMs: 0,
  };

  // ---- trace scaffolding ---------------------------------------------------
  const traceIndex = new Map<number, number>();
  pop.sampled.forEach((id, i) => traceIndex.set(id, i));
  for (const id of pop.sampled) {
    const ag = agents[id];
    res.traces.push({
      id,
      cls: ag.cls,
      feederId: ag.feederId,
      profile: describeAgent(ag),
      totalKw: emptySeries(n),
      byKind: makeStack(n),
      indoorTempC: ag.hvac ? emptySeries(n) : null,
      evSoc: ag.ev ? emptySeries(n) : null,
      batterySoc: ag.battery ? emptySeries(n) : null,
      tankTempC: ag.waterHeater ? emptySeries(n) : null,
      notes: [],
    });
  }

  const drState: DrState = { active: false, startStep: -1, endStep: -1, stepsSinceEnd: 0 };

  // Per-feeder scratch accumulators, reused every step.
  const fCount = feeders.length;
  const fNonPvMw = new Float64Array(fCount);
  const fNonPvMvar = new Float64Array(fCount);
  const fPvMw = new Float64Array(fCount);
  const fPvMvar = new Float64Array(fCount);
  const fVoltage = new Float64Array(fCount).fill(a.substationVoltagePu);
  const pvAvailKw = new Float64Array(agents.length);
  const pvOut: (PvOutput | null)[] = new Array(agents.length).fill(null);
  // Per-agent demand this interval, and the running non-coincident peak.
  const agentStepKw = new Float64Array(agents.length);
  const agentPeakKw = new Float64Array(agents.length);

  // Pool pump scheduling is a standing decision, taken once when the rate changes.
  const priceOn = cfg.priceResponseEnabled && cfg.rate.design !== 'flat';
  for (const ag of agents) {
    shiftPoolPumpToOffPeak(ag, cfg.rate.offPeakStart, priceOn && ag.receivesPriceAlerts);
  }

  const evMode = cfg.evChargeMode;
  const effectiveEvMode =
    evMode === 'unmanaged' && priceOn && cfg.uncoordinated.evTimerResponse ? 'touTimer' : evMode;

  // The warm-up wraps to the end of the horizon, so the "previous" hour at its
  // first interval is the one before that wrapped position.
  let prevHourOfDay = ex.hourOfDay[(((-BURN_IN_STEPS - 1) % n) + n) % n];

  // =========================================================================
  // Main loop
  // =========================================================================
  for (let t = -BURN_IN_STEPS; t < n; t++) {
    // During warm-up the exogenous index wraps to the end of the horizon.
    const ti = ((t % n) + n) % n;
    const recording = t >= 0;
    const hod = ex.hourOfDay[ti];
    const day = ex.day[ti];
    const tAmb = ex.tempC[ti];
    const price = ex.priceCents[ti];
    const onPeak = ex.isOnPeak[ti] === 1;
    const cpp = ex.isCpp[ti] === 1;

    // Energy counters accumulated during warm-up are discarded.
    if (t === 0) {
      for (const ag of agents) {
        if (ag.pv) {
          ag.pv.curtailedKwh = 0;
          ag.pv.trippedKwh = 0;
        }
        if (ag.ev) ag.ev.unservedKwh = 0;
        if (ag.battery) ag.battery.throughputKwh = 0;
      }
    }

    // ---- mechanism state for this interval ---------------------------------
    const dayStart = day * 24 * STEPS_PER_HOUR;
    const drOn =
      cfg.dr.enabled && ti >= dayStart + dr.start && ti < dayStart + dr.end;
    if (drOn && !drState.active) {
      drState.active = true;
      drState.startStep = t;
      drState.endStep = dayStart + dr.end;
      drState.stepsSinceEnd = 0;
    } else if (!drOn && drState.active) {
      drState.active = false;
      drState.stepsSinceEnd = 0;
    } else if (!drState.active) {
      drState.stepsSinceEnd++;
    }

    const vppOn = cfg.vpp.enabled && ti >= dayStart + vppStart && ti < dayStart + vppEnd;
    const excursionOn =
      recording && cfg.inverter.excursionEnabled && t >= excStart && t < excEnd;
    const excursion: ExcursionState | null = excursionOn
      ? {
          active: true,
          vPu: cfg.inverter.excursionDepthPu,
          freqHz: cfg.inverter.excursionFreqHz,
          durationSec: cfg.inverter.excursionDurationSec,
        }
      : null;

    // Pre-cooling ahead of an announced critical peak event.
    const precoolSteps = Math.round(a.precoolLeadHours * STEPS_PER_HOUR);
    const cppStartStep = dayStart + Math.round(cfg.rate.cppEvent.startHour * STEPS_PER_HOUR);
    const precoolOn =
      cfg.priceResponseEnabled &&
      cfg.rate.design === 'touCpp' &&
      cfg.uncoordinated.priceAlertHerding &&
      ti >= cppStartStep - precoolSteps &&
      ti < cppStartStep;

    // ---- VPP dispatch (against lagged telemetry) ---------------------------
    const obsStep = Math.max(0, t - vppLagSteps);
    const observedSystemMw = t <= 0 ? 0 : res.systemNetMw[obsStep];
    const observedWorstPct = t <= 0 ? 0 : res.worstLoadingPct[obsStep];
    const dispatch = computeDispatch(
      cfg.vpp,
      vppOn,
      observedSystemMw,
      observedWorstPct,
      vppFleet,
    );
    if (recording) res.vppRequestedMw[t] = dispatch.requestedMw;

    // ---- reset accumulators ------------------------------------------------
    fNonPvMw.fill(0);
    fNonPvMvar.fill(0);
    fPvMw.fill(0);
    fPvMvar.fill(0);
    const kindMw: Record<EquipmentKind, number> = {
      base: 0,
      hvac: 0,
      ev: 0,
      waterHeater: 0,
      poolPump: 0,
      battery: 0,
      pv: 0,
    };
    let drParticipants = 0;
    let vppDeliveredKw = 0;

    const tanPf = Math.tan(Math.acos(clamp(a.powerFactorLoad, 0.5, 1)));

    // ---- agent pass --------------------------------------------------------
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const tr = traceIndex.has(i) ? res.traces[traceIndex.get(i)!] : null;
      const fid = ag.feederId;

      // --- decision notes ---
      // Each agent may have several things to say in one interval. Keep only
      // the most informative: a dispatched event or an equipment transition
      // always beats a routine price adjustment, which would otherwise repeat
      // every interval and bury everything else.
      let note: string | null = null;
      let noteKey: string | null = null;
      let notePriority = 0;
      const addNote = (priority: number, text: string, key: string | null = null) => {
        if (priority > notePriority) {
          notePriority = priority;
          note = text;
          noteKey = key;
        }
      };

      // --- demand response commands ---
      if (cfg.dr.enabled) {
        const decision = evaluateDrParticipation(ag, t, drState, a, drRng);
        if (decision.participating) drParticipants++;
        const cmd = applyDrCommands(ag, decision.participating, cfg.dr, a, ex.mode === 'cooling');
        if (cmd) addNote(NOTE_EVENT, cmd);
        if (decision.reason) addNote(NOTE_EVENT, decision.reason);
      }

      // --- pre-cooling (herd behaviour on a price alert) ---
      if (ag.hvac && precoolOn && ag.receivesPriceAlerts && !drState.active) {
        const target = ex.mode === 'cooling' ? -1.5 : 1.5;
        if (ag.hvac.offsetC !== target) {
          ag.hvac.offsetC = target;
          addNote(
            NOTE_BEHAVIOUR,
            `Price alert received — pre-cooling ${Math.abs(target).toFixed(1)} °C ahead of the ${cfg.rate.cppEvent.startHour}:00 event`,
          );
        }
      } else if (
        ag.hvac &&
        !drState.active &&
        !precoolOn &&
        ag.hvac.offsetC !== 0 &&
        !cfg.dr.enabled
      ) {
        ag.hvac.offsetC = 0;
        addNote(NOTE_BEHAVIOUR, 'Pre-cooling ended — setpoint restored');
      }

      // --- base load, with price elasticity and deferred-energy repayment ---
      const noise = noiseRng.normal(0, a.baseNoisePct / 100);
      let base = baseLoadKw(ag, hod, noise);
      if (cfg.priceResponseEnabled) {
        const pr = applyPriceResponse(ag, base, {
          priceCents: price,
          referenceCents: refPrice,
          dtHours: DT_HOURS,
          isHighPrice: onPeak || cpp,
          assumptions: a,
        });
        base = base * pr.factor + pr.reboundKw;
        if (pr.reason) addNote(NOTE_ROUTINE, pr.reason, pr.reasonKey);
      }
      kindMw.base += base;
      let siteKw = base;
      let hvacKw = 0;
      let evKw = 0;
      let whKw = 0;
      let poolKw = 0;

      // --- HVAC ---
      if (ag.hvac) {
        hvacKw = stepHvac(ag.hvac, tAmb, DT_HOURS);
        kindMw.hvac += hvacKw;
        siteKw += hvacKw;
      }

      // --- water heater ---
      if (ag.waterHeater) {
        whKw = stepWaterHeater(ag.waterHeater, hod, 21, DT_HOURS);
        kindMw.waterHeater += whKw;
        siteKw += whKw;
      }

      // --- pool pump ---
      if (ag.poolPump) {
        poolKw = stepPoolPump(ag.poolPump, hod, day, DT_HOURS);
        kindMw.poolPump += poolKw;
        siteKw += poolKw;
      }

      // --- EV ---
      if (ag.ev) {
        const transition = updateEvPresence(ag.ev, hod, prevHourOfDay, a);
        if (transition === 'arrived') {
          addNote(
            NOTE_EQUIPMENT,
            `Arrived home at ${fmtHour(hod)} with ${(ag.ev.soc * 100).toFixed(0)} % state of charge; needs ${ag.ev.energyNeededKwh.toFixed(1)} kWh`,
          );
        } else if (transition === 'departed') {
          const shortfall = Math.max(0, (ag.ev.targetSoc - ag.ev.soc) * ag.ev.batteryKwh);
          addNote(
            NOTE_EQUIPMENT,
            shortfall > 0.5
              ? `Departed at ${fmtHour(hod)} ${shortfall.toFixed(1)} kWh short of the target state of charge`
              : `Departed at ${fmtHour(hod)} fully charged`,
          );
        }

        // VPP curtailment of managed charging.
        ag.ev.vppCommandKw = 0;
        if (dispatch.active && ag.enrolledVpp && cfg.vpp.includeEvs) {
          ag.ev.vppCommandKw = dispatch.utilisation * ag.ev.chargerKw * a.vppCompliance;
        }

        const hoursUntilDeparture = hoursUntil(hod, ag.ev.departureHour);
        const before = ag.ev.lastPowerKw;
        evKw = stepEv(ag.ev, {
          hourOfDay: hod,
          dtHours: DT_HOURS,
          isOffPeak: !onPeak,
          offPeakStart: cfg.rate.offPeakStart,
          isOnPeak: onPeak || cpp,
          mode: effectiveEvMode,
          hoursUntilDeparture,
        });
        if (before === 0 && evKw > 0.1) {
          addNote(NOTE_EQUIPMENT, evChargeNote(effectiveEvMode, hod, evKw, cfg.rate.offPeakStart));
        }
        if (ag.ev.vppCommandKw > 0 && evKw < before - 0.1) {
          addNote(
            NOTE_EVENT,
            `VPP curtailed charging by ${(before - evKw).toFixed(1)} kW`,
            'vpp-ev',
          );
          vppDeliveredKw += before - evKw;
        }
        kindMw.ev += evKw;
        siteKw += evKw;
      }

      // --- PV: available power only; output is solved with the voltage below ---
      if (ag.pv) {
        pvAvailKw[i] = availablePv(
          ag.pv,
          shiftedGhi(ex.ghi, ti, ag.pv.azimuthShiftH * STEPS_PER_HOUR),
          tAmb,
          a,
        );
      }

      // --- battery ---
      // Uses the site net excluding the battery, with PV estimated at its
      // available output. The estimate is good because a behind-the-meter
      // battery reacts to its own meter, not to the feeder voltage.
      let battKw = 0;
      if (ag.battery) {
        ag.battery.vppCommandKw = 0;
        if (dispatch.active && ag.enrolledVpp && cfg.vpp.includeBatteries) {
          ag.battery.vppCommandKw = dispatch.utilisation * ag.battery.powerKw * a.vppCompliance;
        }
        const siteNetExBatt = siteKw - (ag.pv ? pvAvailKw[i] : 0);
        battKw = stepBattery(ag.battery, {
          siteNetKw: siteNetExBatt,
          dtHours: DT_HOURS,
          isOnPeak: onPeak,
          isCpp: cpp,
          isPrePeakCharge: hod >= 9 && hod < cfg.rate.onPeakStart,
          mode: cfg.batteryMode,
        });
        if (ag.battery.vppCommandKw > 0 && battKw > 0) vppDeliveredKw += battKw;
        // Battery discharge reduces load, so it enters the stack as negative.
        kindMw.battery += -battKw;
        siteKw += -battKw;
        if (ag.battery.vppCommandKw > 0 && battKw > 0.1) {
          addNote(
            NOTE_EVENT,
            `VPP dispatch — discharging ${battKw.toFixed(2)} kW (state of charge ${(ag.battery.soc * 100).toFixed(0)} %)`,
            'vpp-battery',
          );
        }
      }

      fNonPvMw[fid] += siteKw;
      fNonPvMvar[fid] += siteKw * tanPf;
      agentStepKw[i] = siteKw;

      // --- trace recording ---
      if (tr && recording) {
        tr.byKind.base[t] = base;
        tr.byKind.hvac[t] = hvacKw;
        tr.byKind.ev[t] = evKw;
        tr.byKind.waterHeater[t] = whKw;
        tr.byKind.poolPump[t] = poolKw;
        tr.byKind.battery[t] = -battKw;
        if (ag.hvac && tr.indoorTempC) tr.indoorTempC[t] = ag.hvac.tInC;
        if (ag.ev && tr.evSoc) tr.evSoc[t] = ag.ev.soc;
        if (ag.battery && tr.batterySoc) tr.batterySoc[t] = ag.battery.soc;
        if (ag.waterHeater && tr.tankTempC) tr.tankTempC[t] = ag.waterHeater.tankC;
        // A standing condition carries a key and is logged only when it begins;
        // one-off transitions carry no key and are always logged. Without this
        // an active VPP dispatch would write an identical line every interval
        // and bury everything worth reading.
        const isNew = noteKey === null || noteKey !== ag.lastNoteKey;
        if (note && isNew && tr.notes.length < 200) {
          tr.notes.push({ step: t, kind: 'customer', text: note });
        }
        if (note) ag.lastNoteKey = noteKey;
      }
    }

    // ---- voltage / inverter fixed point ------------------------------------
    for (let f = 0; f < fCount; f++) {
      fNonPvMw[f] = fNonPvMw[f] / 1000 + feeders[f].unmodelledMw;
      fNonPvMvar[f] = fNonPvMvar[f] / 1000 + feeders[f].unmodelledMvar;
      // Initial guess: voltage with PV at its available output.
      fVoltage[f] = feederVoltage(feeders[f], fNonPvMw[f], fNonPvMvar[f], a);
    }

    const inverterCfg = cfg.autonomousInverterEnabled
      ? cfg.inverter
      : { ...cfg.inverter, controlMode: 'unity' as const, freqWattEnabled: false };

    for (let iter = 0; iter < VOLTAGE_ITERATIONS; iter++) {
      fPvMw.fill(0);
      fPvMvar.fill(0);
      for (let i = 0; i < agents.length; i++) {
        const ag = agents[i];
        if (!ag.pv) continue;
        const out = evaluatePv(
          ag.pv,
          pvAvailKw[i],
          fVoltage[ag.feederId],
          ex.freqHz[ti],
          t,
          inverterCfg,
          a,
          excursion,
        );
        pvOut[i] = out;
        fPvMw[ag.feederId] += out.pKw / 1000;
        fPvMvar[ag.feederId] += -out.qKvar / 1000; // injected vars reduce feeder Q
      }
      let maxDelta = 0;
      for (let f = 0; f < fCount; f++) {
        const target = feederVoltage(
          feeders[f],
          fNonPvMw[f] + fPvMw[f],
          fNonPvMvar[f] + fPvMvar[f],
          a,
        );
        // Damped update — the trip cascade is positive feedback and would
        // otherwise oscillate between "all on" and "all off".
        const next = 0.5 * fVoltage[f] + 0.5 * target;
        maxDelta = Math.max(maxDelta, Math.abs(next - fVoltage[f]));
        fVoltage[f] = next;
      }
      if (maxDelta < 1e-5) break;
    }

    // Commit the converged inverter states.
    let trippedCount = 0;
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      const out = pvOut[i];
      if (!ag.pv || !out) continue;
      const wasTripped = ag.pv.tripped;
      commitPv(ag.pv, out, t, DT_HOURS, reconnectSteps);
      if (ag.pv.tripped) trippedCount++;
      kindMw.pv += out.pKw;
      agentStepKw[i] += out.pKw;
      const tr = recording && traceIndex.has(i) ? res.traces[traceIndex.get(i)!] : null;
      if (tr) {
        tr.byKind.pv[t] = out.pKw;
        const isTransition = out.tripped !== wasTripped;
        const isNew = out.reasonKey === null || out.reasonKey !== ag.pv.lastNoteKey;
        if (out.reason && (isTransition || isNew) && tr.notes.length < 200) {
          tr.notes.push({ step: t, kind: 'pv', text: out.reason });
        }
      }
      if (recording) ag.pv.lastNoteKey = out.reasonKey;
    }
    if (recording) {
      res.trippedPvCount[t] = trippedCount;
      for (let i = 0; i < agents.length; i++) {
        if (agentStepKw[i] > agentPeakKw[i]) agentPeakKw[i] = agentStepKw[i];
      }
    }

    // ---- record feeder and system results ----------------------------------
    let systemMw = 0;
    let worstPct = 0;
    let minV = Infinity;
    let maxV = -Infinity;
    for (let f = 0; f < fCount; f++) {
      const netMw = fNonPvMw[f] + fPvMw[f];
      const netMvar = fNonPvMvar[f] + fPvMvar[f];
      const mva = Math.hypot(netMw, netMvar);
      const loadingPct = (mva / feeders[f].ratingMva) * 100;
      const voltagePu = excursionOn
        ? Math.min(fVoltage[f], cfg.inverter.excursionDepthPu)
        : fVoltage[f];
      const prev = feeders[f].prevNetMw;
      const rampMw = Number.isFinite(prev) ? netMw - prev : Number.NaN;
      feeders[f].prevNetMw = netMw;

      if (recording) {
        const fs = res.feeders[f];
        fs.netMw[t] = netMw;
        fs.loadingPct[t] = loadingPct;
        fs.voltagePu[t] = voltagePu;
        checkViolations(
          t,
          feeders[f],
          { netMw, netMvar, apparentMva: mva, loadingPct, voltagePu, rampMw },
          limits,
          res.violations,
        );
      }
      stepRegulator(feeders[f], voltagePu, a);

      systemMw += netMw;
      worstPct = Math.max(worstPct, loadingPct);
      minV = Math.min(minV, voltagePu);
      maxV = Math.max(maxV, voltagePu);
    }

    if (recording) {
      res.systemNetMw[t] = systemMw;
      res.worstLoadingPct[t] = worstPct;
      res.minVoltagePu[t] = minV;
      res.maxVoltagePu[t] = maxV;
      for (const k of STACK_ORDER) res.stack[k][t] = kindMw[k] / 1000;
      // Unmodelled feeder load is booked to the base stack so the stack sums to net.
      let unmodelled = 0;
      for (const f of feeders) unmodelled += f.unmodelledMw;
      res.stack.base[t] += unmodelled;
      res.systemGrossMw[t] = systemMw - res.stack.pv[t];
      res.drParticipating[t] = drParticipants;
      res.vppDeliveredMw[t] = vppDeliveredKw / 1000;

      for (const tr of res.traces) {
        let sum = 0;
        for (const k of STACK_ORDER) sum += tr.byKind[k][t];
        tr.totalKw[t] = sum;
      }
    }

    prevHourOfDay = hod;
    if (onProgress && t > 0 && t % 24 === 0) onProgress(t / n);
  }

  // ---- post-run accounting -------------------------------------------------
  for (const ag of agents) {
    if (ag.pv) {
      res.pvCurtailedMwh += ag.pv.curtailedKwh / 1000;
      res.pvTrippedMwh += ag.pv.trippedKwh / 1000;
    }
    if (ag.ev) res.evUnservedMwh += ag.ev.unservedKwh / 1000;
  }
  let sumPeaks = 0;
  for (let i = 0; i < agents.length; i++) sumPeaks += agentPeakKw[i];
  res.sumAgentPeaksMw = sumPeaks / 1000;

  res.runtimeMs = Date.now() - t0;
  return res;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function hoursUntil(now: number, target: number): number {
  let d = target - now;
  while (d < 0) d += 24;
  return d;
}

function fmtHour(h: number): string {
  const hh = Math.floor(h);
  const mm = Math.round((h - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function evChargeNote(
  mode: string,
  hod: number,
  kw: number,
  offPeakStart: number,
): string {
  switch (mode) {
    case 'touTimer':
      return `Charge timer fired at the ${fmtHour(offPeakStart)} off-peak boundary — ${kw.toFixed(1)} kW`;
    case 'managed':
      return `Aggregator released charging at ${fmtHour(hod)} — ${kw.toFixed(1)} kW, scheduled to finish before departure`;
    case 'v2g':
      return `Managed charging started at ${fmtHour(hod)} — ${kw.toFixed(1)} kW`;
    default:
      return `Began charging on arrival at ${fmtHour(hod)} — ${kw.toFixed(1)} kW, uncontrolled`;
  }
}

function describeAgent(ag: CustomerAgent): Record<string, string> {
  const p: Record<string, string> = {
    Class:
      ag.cls === 'res' ? 'Residential' : ag.cls === 'smallCom' ? 'Small commercial' : 'C&I',
    Feeder: `Feeder ${ag.feederId + 1}`,
    'Base peak': `${ag.basePeakKw.toFixed(2)} kW`,
    'Price elasticity': ag.elasticity.toFixed(3),
    'DR enrolled': ag.enrolledDr ? 'Yes' : 'No',
    'VPP enrolled': ag.enrolledVpp ? 'Yes' : 'No',
    'Override probability': `${(ag.overrideProb * 100).toFixed(0)} %`,
    'Comfort tolerance': `${ag.comfortToleranceDegH.toFixed(1)} °C·h`,
    'Response delay': `${ag.responseDelaySteps * 15} min`,
    'Price alerts': ag.receivesPriceAlerts ? 'Subscribed' : 'No',
  };
  if (ag.hvac) {
    p['HVAC capacity'] = `${(ag.hvac.qRatedTh / ag.hvac.cop).toFixed(2)} kW electrical`;
    p['HVAC setpoint'] = `${ag.hvac.baseSetpointC.toFixed(1)} °C`;
    p['Thermal time constant'] = `${(ag.hvac.r * ag.hvac.c).toFixed(1)} h`;
  }
  if (ag.ev) {
    p['EV battery'] = `${ag.ev.batteryKwh.toFixed(0)} kWh`;
    p['EV charger'] = `${ag.ev.chargerKw.toFixed(1)} kW`;
    p['EV daily miles'] = ag.ev.dailyMiles.toFixed(0);
    p['EV home / away'] = `${fmtHour(ag.ev.arrivalHour)} – ${fmtHour(ag.ev.departureHour)}`;
  }
  if (ag.pv) {
    p['PV array'] = `${ag.pv.dcKw.toFixed(1)} kW-dc / ${ag.pv.acKw.toFixed(1)} kW-ac`;
  }
  if (ag.battery) {
    p['Battery'] = `${ag.battery.usableKwh.toFixed(1)} kWh / ${ag.battery.powerKw.toFixed(1)} kW`;
    p['Backup reserve'] = `${(ag.battery.reserveSoc * 100).toFixed(0)} %`;
  }
  if (ag.waterHeater) p['Water heater'] = `${ag.waterHeater.elementKw.toFixed(1)} kW element`;
  if (ag.poolPump) p['Pool pump'] = `${ag.poolPump.powerKw.toFixed(1)} kW`;
  return p;
}
