/**
 * Headless plausibility harness.
 *
 * Runs every preset and asserts that the numbers land where a distribution
 * planner would expect. This is the guard against the failure mode that matters
 * most for this tool: results that look confident and are physically nonsense.
 *
 *   node --experimental-strip-types scripts/sanity.ts
 */

import { runSimulation } from '../src/sim/engine.ts';
import { computeMetrics } from '../src/sim/metrics.ts';
import { DEFAULT_ASSUMPTIONS } from '../src/sim/assumptions.ts';
import { PRESETS } from '../src/sim/presets.ts';
import { toCounterfactual } from '../src/sim/scenarioConfig.ts';
import { STEPS_PER_HOUR } from '../src/sim/exogenous.ts';

let failures = 0;
let checks = 0;

function check(name: string, ok: boolean, detail: string) {
  checks++;
  if (!ok) {
    failures++;
    console.log(`  FAIL  ${name} — ${detail}`);
  } else {
    console.log(`  ok    ${name} — ${detail}`);
  }
}

function between(name: string, x: number, lo: number, hi: number, unit = '') {
  check(name, x >= lo && x <= hi, `${x.toFixed(3)}${unit} (expected ${lo}–${hi}${unit})`);
}

console.log('\n=== Per-preset plausibility ===');

const results = new Map<string, ReturnType<typeof computeMetrics>>();
const runs = new Map<string, ReturnType<typeof runSimulation>>();

for (const preset of PRESETS) {
  const cfg = preset.build();
  cfg.agentCount = 2000;
  const t0 = Date.now();
  const r = runSimulation(cfg, DEFAULT_ASSUMPTIONS);
  const m = computeMetrics(r);
  results.set(preset.key, m);
  runs.set(preset.key, r);

  const nRes = r.populationStats.counts.res;
  const perCustomerPeakKw = (m.peakMw * 1000) / cfg.agentCount;

  console.log(`\n[${preset.name}]  ${Date.now() - t0} ms`);
  console.log(
    `  population: ${nRes} res / ${r.populationStats.counts.smallCom} com / ${r.populationStats.counts.ci} C&I; ` +
      `${r.populationStats.withEv} EV, ${r.populationStats.withPv} PV, ${r.populationStats.withBattery} battery`,
  );
  between('system peak per customer', perCustomerPeakKw, 1.5, 12, ' kW');
  between('load factor', m.loadFactor, 0.35, 0.95);
  between('coincidence factor', m.coincidenceFactor, 0.15, 0.85);
  between('min voltage', m.minVoltagePu, 0.8, 1.02, ' pu');
  between('max voltage', m.maxVoltagePu, 0.95, 1.1, ' pu');
  between('peak feeder loading', m.peakFeederLoadingPct, 20, 200, ' %');
  check(
    'net load stays positive at night',
    m.minMw > 0,
    `min ${m.minMw.toFixed(2)} MW`,
  );
  check(
    'stack sums to net load',
    (() => {
      let worst = 0;
      for (let t = 0; t < r.steps; t++) {
        let s = 0;
        for (const k of Object.keys(r.stack) as (keyof typeof r.stack)[]) s += r.stack[k][t];
        worst = Math.max(worst, Math.abs(s - r.systemNetMw[t]));
      }
      return worst < 0.02;
    })(),
    'max stack-vs-net mismatch < 0.02 MW',
  );
}

console.log('\n=== Physical plausibility of individual agents ===');
{
  const cfg = PRESETS[1].build(); // High EV, unmanaged
  cfg.agentCount = 2000;
  const r = runSimulation(cfg, DEFAULT_ASSUMPTIONS);

  // Residential per-agent peaks.
  const resTraces = r.traces.filter((t) => t.cls === 'res');
  let maxRes = 0;
  let maxResNoEv = 0;
  for (const t of resTraces) {
    for (let i = 0; i < t.totalKw.length; i++) {
      maxRes = Math.max(maxRes, t.totalKw[i]);
      const noEv = t.totalKw[i] - t.byKind.ev[i];
      maxResNoEv = Math.max(maxResNoEv, noEv);
    }
  }
  between('residential peak excluding EV', maxResNoEv, 1.5, 12, ' kW');
  between('residential peak including EV', maxRes, 2, 22, ' kW');

  // EV charger power must sit in the L2 band whenever charging.
  let maxEv = 0;
  for (const t of r.traces) for (let i = 0; i < t.byKind.ev.length; i++) maxEv = Math.max(maxEv, t.byKind.ev[i]);
  check('EV charge power in L1/L2 band', maxEv <= 11.6, `max ${maxEv.toFixed(2)} kW`);

  // HVAC indoor temperature must stay in a habitable band.
  let tLo = Infinity;
  let tHi = -Infinity;
  for (const t of r.traces) {
    if (!t.indoorTempC) continue;
    for (let i = 0; i < t.indoorTempC.length; i++) {
      tLo = Math.min(tLo, t.indoorTempC[i]);
      tHi = Math.max(tHi, t.indoorTempC[i]);
    }
  }
  between('indoor temperature range (low)', tLo, 17, 26, ' °C');
  between('indoor temperature range (high)', tHi, 20, 32, ' °C');

  // Solar peaks near midday, and per-kW output is credible.
  const pvSeries = r.stack.pv;
  let pvMinStep = 0;
  for (let i = 0; i < pvSeries.length; i++) if (pvSeries[i] < pvSeries[pvMinStep]) pvMinStep = i;
  const pvPeakHour = (pvMinStep / STEPS_PER_HOUR) % 24;
  between('solar peak hour', pvPeakHour, 11, 14.5, ' h');
  const pvMw = -pvSeries[pvMinStep];
  const pvFleetMwDc = (r.populationStats.withPv * DEFAULT_ASSUMPTIONS.pvDcKw) / 1000;
  between('solar peak as fraction of dc nameplate', pvMw / pvFleetMwDc, 0.55, 0.9);
}

console.log('\n=== Emergent-effect regressions ===');
{
  // 1. TOU timer creates a secondary peak at the off-peak boundary.
  const tou = runs.get('touTimerPeak')!;
  const touM = results.get('touTimerPeak')!;
  const unmanagedM = results.get('highEvUnmanaged')!;
  const boundaryStep = 21 * STEPS_PER_HOUR;
  let evAtBoundary = 0;
  for (let i = boundaryStep; i < boundaryStep + 4; i++) evAtBoundary = Math.max(evAtBoundary, tou.stack.ev[i]);
  let evBeforeBoundary = 0;
  for (let i = boundaryStep - 8; i < boundaryStep; i++)
    evBeforeBoundary = Math.max(evBeforeBoundary, tou.stack.ev[i]);
  check(
    'TOU timer produces an EV spike at the off-peak boundary',
    evAtBoundary > evBeforeBoundary * 3 && evAtBoundary > 1,
    `${evBeforeBoundary.toFixed(2)} MW before → ${evAtBoundary.toFixed(2)} MW after 21:00`,
  );
  check(
    'TOU timer peak lands at night, not in the evening',
    touM.peakStep >= 20 * STEPS_PER_HOUR || touM.secondaryPeakStep >= 20 * STEPS_PER_HOUR,
    `peak ${(touM.peakStep / STEPS_PER_HOUR).toFixed(2)} h, secondary ${(touM.secondaryPeakStep / STEPS_PER_HOUR).toFixed(2)} h`,
  );

  // 2. Managed charging should beat the timer case on peak and on ramp.
  const managedM = results.get('highEvManaged')!;
  check(
    'managed charging beats TOU timers on system peak',
    managedM.peakMw < touM.peakMw,
    `managed ${managedM.peakMw.toFixed(2)} MW vs timer ${touM.peakMw.toFixed(2)} MW`,
  );
  check(
    'managed charging beats unmanaged on system peak',
    managedM.peakMw < unmanagedM.peakMw,
    `managed ${managedM.peakMw.toFixed(2)} MW vs unmanaged ${unmanagedM.peakMw.toFixed(2)} MW`,
  );

  // 3. DR event produces a shed then a snapback.
  const cpp = runs.get('cppSnapback')!;
  const start = 16 * STEPS_PER_HOUR;
  const end = 20 * STEPS_PER_HOUR;
  let minDuring = Infinity;
  for (let i = start; i < end; i++) minDuring = Math.min(minDuring, cpp.systemNetMw[i]);
  let maxAfter = 0;
  for (let i = end; i < Math.min(cpp.steps, end + 3 * STEPS_PER_HOUR); i++)
    maxAfter = Math.max(maxAfter, cpp.systemNetMw[i]);
  const preEvent = cpp.systemNetMw[start - 1];
  check(
    'DR event sheds load during the window',
    minDuring < preEvent,
    `pre-event ${preEvent.toFixed(2)} MW → min during ${minDuring.toFixed(2)} MW`,
  );
  check(
    'DR event is followed by a recovery peak',
    maxAfter > minDuring * 1.05,
    `min during ${minDuring.toFixed(2)} MW → max after ${maxAfter.toFixed(2)} MW`,
  );

  // 4. Legacy inverters trip on an excursion that 1547-2018 rides through.
  const legacyCfg = PRESETS.find((p) => p.key === 'legacyTrip')!.build();
  legacyCfg.agentCount = 2000;
  const legacy = runSimulation(legacyCfg, DEFAULT_ASSUMPTIONS);
  const modernCfg = { ...legacyCfg, inverter: { ...legacyCfg.inverter, profile: 'ieee1547_2018' as const } };
  const modern = runSimulation(modernCfg, DEFAULT_ASSUMPTIONS);
  const legacyTripped = Math.max(...Array.from(legacy.trippedPvCount));
  const modernTripped = Math.max(...Array.from(modern.trippedPvCount));
  check(
    'legacy inverters trip on the 0.82 pu excursion',
    legacyTripped > legacy.populationStats.withPv * 0.5,
    `${legacyTripped} of ${legacy.populationStats.withPv} tripped`,
  );
  check(
    'IEEE 1547-2018 inverters ride the same excursion through',
    modernTripped === 0,
    `${modernTripped} tripped`,
  );
  const excStep = 13 * STEPS_PER_HOUR;
  const legacyJump = legacy.systemNetMw[excStep] - legacy.systemNetMw[excStep - 1];
  const modernJump = modern.systemNetMw[excStep] - modern.systemNetMw[excStep - 1];
  check(
    'the trip makes net load jump relative to ride-through',
    legacyJump > modernJump + 0.5,
    `legacy +${legacyJump.toFixed(2)} MW vs modern +${modernJump.toFixed(2)} MW at the excursion`,
  );

  // 5. VPP delivers less than nameplate.
  const vpp = runs.get('fullVpp')!;
  let maxReq = 0;
  let maxDel = 0;
  for (let i = 0; i < vpp.steps; i++) {
    maxReq = Math.max(maxReq, vpp.vppRequestedMw[i]);
    maxDel = Math.max(maxDel, vpp.vppDeliveredMw[i]);
  }
  check(
    'VPP delivers a positive but sub-nameplate response',
    maxDel > 0 && maxDel < maxReq,
    `requested ${maxReq.toFixed(2)} MW, delivered ${maxDel.toFixed(2)} MW`,
  );
  const vppM = results.get('fullVpp')!;
  const vppCf = computeMetrics(
    runSimulation(toCounterfactual(PRESETS.find((p) => p.key === 'fullVpp')!.build()), DEFAULT_ASSUMPTIONS),
  );
  check(
    'full orchestration reduces the peak versus its own counterfactual',
    vppM.peakMw < vppCf.peakMw,
    `${vppM.peakMw.toFixed(2)} MW vs counterfactual ${vppCf.peakMw.toFixed(2)} MW`,
  );
}

console.log('\n=== Reproducibility ===');
{
  const cfg = PRESETS[0].build();
  cfg.agentCount = 800;
  const a = computeMetrics(runSimulation(cfg, DEFAULT_ASSUMPTIONS));
  const b = computeMetrics(runSimulation(cfg, DEFAULT_ASSUMPTIONS));
  check('same seed reproduces the same peak', a.peakMw === b.peakMw, `${a.peakMw} vs ${b.peakMw}`);
  const cfg2 = { ...cfg, seed: cfg.seed + 1 };
  const c = computeMetrics(runSimulation(cfg2, DEFAULT_ASSUMPTIONS));
  check('a different seed gives a different draw', c.peakMw !== a.peakMw, `${a.peakMw} vs ${c.peakMw}`);
}

console.log('\n=== Performance ===');
{
  const cfg = PRESETS[6].build();
  cfg.agentCount = 5000;
  cfg.horizonDays = 3;
  cfg.feederCount = 5;
  const t0 = Date.now();
  runSimulation(cfg, DEFAULT_ASSUMPTIONS);
  const ms = Date.now() - t0;
  check('5,000 agents × 72 h runs in under 12 s', ms < 12000, `${ms} ms`);
}

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures) process.exit(1);
