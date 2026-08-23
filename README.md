# GridSim ABM — Agent-Based Demand-Side Grid Impact Platform

An interactive, client-side simulation of how **orchestrated and non-orchestrated
demand-side behaviour** shows up on the electric distribution grid.

Customers and their equipment are modelled as autonomous agents. They respond to
price signals, dispatched demand response events, aggregator commands, and the
voltage and frequency at their own point of connection — and the platform
aggregates those individual decisions into feeder- and system-level impact.

It is built for a utility grid strategy team: sizing scenarios, stress-testing
rate designs and programme assumptions, and producing a defensible readout for a
planning or executive conversation.

---

## Quick start

```bash
npm install
npm run dev          # development server on http://localhost:5173
npm run build        # production build to dist/
npm run build:single # one self-contained dist-single/index.html
npm test             # headless plausibility harness (85 assertions)
```

Open `http://localhost:5173` and the first scenario runs on load — no button to
press. From there: pick a preset, drag the adoption sliders, toggle mechanisms
on the left, and scrub the clock at the bottom of the chart column.

Everything runs in the browser. There is no backend and no data leaves the page.

`npm run build:single` inlines the markup, styles, app bundle and the simulation
worker into a single `dist-single/index.html`. That file needs no server and no
network — open it directly, email it, or drop it on any static host. It is the
form to hand to someone who will not install Node.

---

## What it models

### Agents

Every customer agent is drawn independently — class, base load shape, price
elasticity, programme enrollment, override probability, comfort tolerance,
response delay, rebound factor, and a portfolio of equipment agents:

| Equipment | Model |
|---|---|
| **HVAC** | 1R1C equivalent thermal parameter envelope with a hysteresis thermostat, sub-stepped at 3 minutes to preserve duty-cycle diversity |
| **EV charger** | Arrival/departure distributions, state of charge, four control postures: unmanaged, customer timer, aggregator-managed, and V2G |
| **Battery** | Usable capacity, power rating, split round-trip efficiency, backup reserve, four dispatch logics |
| **Solar inverter** | Irradiance-driven output with orientation spread, temperature derate and clipping — plus volt-var, volt-watt, frequency-watt, fixed power factor, and trip/ride-through under both IEEE 1547-2003 and 1547-2018 settings |
| **Water heater** | Stored-energy tank with a draw profile, so shedding defers energy rather than saving it |
| **Pool pump** | Fully shiftable daily runtime block |

### Response mechanisms

**Orchestrated** — someone dispatched it:

1. **Price signals** — flat, TOU, TOU + critical peak pricing, real-time pricing.
   Elastic response on discretionary load with explicit deferred-energy
   bookkeeping, plus wholesale schedule shifting for timered equipment.
2. **Direct load control** — enrollment, per-event override rolls, response
   delay, comfort-driven mid-event abandonment, and thermostat/water-heater/pool
   control.
3. **VPP dispatch** — pro-rata fleet allocation with telemetry lag, partial
   compliance, and reserve/state-of-charge limits enforced device by device.

**Non-orchestrated** — nobody dispatched it:

4. **Autonomous inverter functions** — volt-var, volt-watt and frequency-watt
   responding to local conditions, and mass trip or ride-through under
   disturbance.
5. **Uncoordinated customer behaviour** — charge timers firing together on the
   off-peak boundary, weather-driven HVAC coincidence, and synchronised
   pre-cooling from app-based price alerts.

### Grid

Agents are assigned to feeders. Each feeder aggregates real and reactive power
against a thermal rating and estimates voltage at a representative
end-of-feeder node from linear `dV/dP` and `dV/dQ` sensitivities, with a stepping
voltage regulator on top. Thermal, voltage and ramp violations are flagged per
interval.

The model closes exactly one physical loop: inverter output depends on the
voltage each unit sees, and feeder voltage depends on aggregate inverter output.
That is solved as a damped fixed point every interval — which is what lets a
voltage sag trip inverters, the lost generation deepen the sag, and more
inverters trip in turn.

---

## The emergent effects it is built to expose

The presets exist to surface behaviour that is not visible in a spreadsheet:

- **"TOU rate — timer peak"** solves the evening peak and manufactures a sharper
  one at the off-peak boundary, because every customer's timer fires at the same
  instant.
- **"CPP event with snapback"** sheds cleanly through the event, then recovers to
  a peak *above* the level the event was called to manage — every controlled
  thermostat finishes at the top of its deadband simultaneously.
- **"Voltage event — legacy inverter trip"** shows a 0.82 pu sag disconnecting an
  entire IEEE 1547-2003 fleet, with the lost generation appearing instantly as
  net load. Its twin, **"1547-2018 ride-through"**, is the identical disturbance
  and fleet under the modern standard — overlay the two in the comparison tab.
- **"Full VPP orchestration"** delivers a real peak reduction, but well below
  fleet nameplate once lag, compliance and backup reserve take their slices.

---

## Methodology notes

**The counterfactual.** Every scenario runs twice: as configured, and with the
identical agent population and seed but every mechanism switched off. All Δ
figures are measured against that paired counterfactual, so a reported peak
reduction is the effect of the mechanisms rather than an artefact of a different
population draw.

**Reproducibility.** All randomness runs through named, seeded streams.
Population synthesis, event-time draws and interval noise are independent, so
changing an event parameter does not reshuffle the customer population. A given
(scenario, seed) pair reproduces exactly.

**Warm-up.** Each run begins with an unrecorded warm-up that wraps around the
horizon, so the first recorded interval reflects a settled population rather than
whatever happened to be calling for energy at initialisation.

**Assumptions.** Every parameter is exposed in the in-app Assumptions register
with its plausible range and the reasoning behind its default, and every one is
editable.

---

## Limitations — read before quoting a number

- **This is not a power flow.** Voltage is a linear sensitivity at one
  representative node per feeder. No individual customer voltages, no unbalanced
  phases, no impedance topology, no fault current. Hosting-capacity conclusions
  need a real distribution model.
- **Sub-interval dynamics are approximated.** The horizon runs at 15 minutes. A
  voltage excursion is characterised by depth and duration and evaluated against
  the correct ride-through curve, but millisecond behaviour is out of scope.
- **Elasticity is a reduced form**, calibrated to pilot-scale results rather than
  derived from appliance-level choice modelling.
- **Weather is synthetic** — parameterised diurnal profiles with a stochastic
  cloud process, not a historical weather file.
- **No economics** — no bill impacts, programme costs or avoided capacity value.
  This tool sizes the physical effect only.

---

## Verification

`npm test` runs a headless harness that asserts, for every preset, that the
numbers land where a distribution planner would expect them:

- per-customer peaks, residential peaks with and without EV charging
- charger power inside the L1/L2 band
- indoor temperatures inside a habitable range
- solar peaking near midday at a credible fraction of DC nameplate
- load factors, coincidence factors, voltages and feeder loading in plausible
  bands
- the equipment stack summing to net load at every interval
- each emergent effect reproducing (timer peak, snapback, legacy trip vs.
  ride-through, sub-nameplate VPP delivery)
- seed reproducibility, and 5,000 agents × 72 hours completing in seconds

A model change that produces nonsense fails loudly rather than quietly.

---

## Project layout

```
src/
  sim/
    rng.ts               seeded streams and distributions
    assumptions.ts       the assumptions register, with documentation
    exogenous.ts         weather, irradiance, price and frequency signals
    scenarioConfig.ts    scenario definition and the counterfactual transform
    agents/              customer synthesis + one module per equipment type
    mechanisms/          price, direct load control, VPP dispatch
    grid.ts              feeder aggregation, voltage, regulator, violations
    engine.ts            the simulation loop
    metrics.ts           planning metrics and deltas
    narrative.ts         auto-generated executive readout
    presets.ts           preset scenarios
    worker.ts            web worker entry point
  charts/                hand-rolled SVG chart kit and the validated palette
  components/            UI
  state/                 worker pool and run queue
scripts/sanity.ts        headless plausibility harness
```

Agent types, mechanisms, grid aggregation and UI are separated so a new agent
type or mechanism can be added without touching the others.
