/** In-app documentation: what the model does, and — as importantly — what it does not. */

import { Card } from './controls.tsx';

export function MethodTab() {
  return (
    <>
      <Card title="What this tool is for">
        <div className="doc">
          <p>
            This is a <strong>scale-of-impact and strategy tool</strong>. It models customers and
            their equipment as independent agents, lets them respond to price signals, dispatched
            events, aggregator commands and local grid conditions, and aggregates the result to
            feeder and system level. It is built to answer questions like “how much peak reduction
            could a 35 % enrolled DR programme actually deliver, and what happens in the hour
            afterwards?”
          </p>
          <p>
            It is <strong>not</strong> a power flow, and it will not replace one. Use it to size and
            compare, then take the scenarios that matter into a proper distribution model.
          </p>
        </div>
      </Card>

      <Card title="Architecture">
        <div className="doc">
          <h3>Agents</h3>
          <p>
            Each customer agent carries a class, a stochastically drawn base load shape, a
            behavioural profile (price elasticity, enrollment, override probability, comfort
            tolerance, response delay, rebound factor) and a portfolio of equipment agents. Every
            equipment agent has its own state and constraints:
          </p>
          <ul>
            <li>
              <strong>HVAC</strong> — a 1R1C equivalent thermal parameter model with a hysteresis
              thermostat, sub-stepped at three minutes so duty-cycle diversity is preserved.
            </li>
            <li>
              <strong>EV</strong> — arrival and departure distributions, state of charge, and four
              control postures from fully unmanaged through to vehicle-to-grid.
            </li>
            <li>
              <strong>Battery</strong> — usable capacity, power rating, split round-trip efficiency,
              backup reserve, and four dispatch logics.
            </li>
            <li>
              <strong>Solar inverter</strong> — irradiance-driven output with orientation spread,
              temperature derate and inverter clipping, plus volt-var, volt-watt, frequency-watt,
              fixed power factor, and trip/ride-through behaviour under both IEEE 1547-2003 and
              1547-2018 settings.
            </li>
            <li>
              <strong>Water heater</strong> — a stored-energy tank model with a draw profile, so
              shedding it defers energy rather than saving it.
            </li>
            <li>
              <strong>Pool pump</strong> — a fully shiftable daily runtime block.
            </li>
          </ul>

          <h3>Grid</h3>
          <p>
            Agents are assigned to feeders. Each feeder aggregates real and reactive power, computes
            apparent power against a thermal rating, and estimates the voltage at a single
            representative end-of-feeder node using linear sensitivities{' '}
            <code>dV/dP</code> and <code>dV/dQ</code>. A stepping voltage regulator with a
            configurable time delay sits on top.
          </p>
          <p>
            There is exactly one closed physical loop in the model: inverter output depends on the
            voltage each unit sees, and feeder voltage depends on aggregate inverter output. That is
            solved as a damped fixed point at every interval, which is what allows a voltage sag to
            trip inverters, the lost generation to deepen the sag, and more inverters to trip in
            turn.
          </p>

          <h3>The counterfactual</h3>
          <p>
            Every scenario is run twice: once as configured, and once with the identical agent
            population and seed but every mechanism switched off. All Δ figures are measured against
            that paired counterfactual, so a reported peak reduction is the effect of the mechanisms
            rather than an artefact of a different population draw.
          </p>

          <h3>Reproducibility</h3>
          <p>
            All randomness runs through named, seeded streams. Population synthesis, event-time
            draws and interval noise use separate streams, so changing an event parameter does not
            reshuffle the customer population. A given (scenario, seed) pair reproduces exactly.
          </p>
        </div>
      </Card>

      <Card title="Where the numbers come from">
        <div className="doc">
          <p>
            Defaults sit inside ranges a distribution planner would recognise: Level 2 chargers at
            7.2–11.5 kW, residential non-HVAC base load around 0.5 kW average, HVAC sized to hold
            setpoint at design temperature with a 1.3 oversize factor, envelope time constants of
            2–4 hours, residential short-run price elasticities between −0.03 and −0.13, IEEE
            1547-2018 Category B volt-var settings (0.92/0.98/1.02/1.08 pu at 44 % of rated VA), and
            ANSI C84.1 Range A voltage limits. Every one of them is editable and documented in the
            Assumptions tab.
          </p>
          <p>
            A headless plausibility harness ships with the source and asserts that per-customer
            peaks, indoor temperature ranges, charger powers, solar peak timing and load factors all
            land in credible bands for every preset — so a change to the model that produces
            nonsense fails loudly rather than quietly.
          </p>
        </div>
      </Card>

      <Card title="Known limitations — read before quoting a number">
        <div className="doc">
          <ul>
            <li>
              <strong>No power flow.</strong> Voltage is a linear sensitivity at one representative
              node per feeder. There are no individual customer voltages, no unbalanced phases, no
              impedance topology, and no fault current. Hosting-capacity conclusions need a real
              model.
            </li>
            <li>
              <strong>Sub-interval dynamics are approximated.</strong> The horizon runs at 15-minute
              resolution. A voltage excursion is characterised by its depth and duration and applied
              within one interval; the ride-through decision is made against the correct
              depth/duration curve, but the model cannot show the millisecond-scale behaviour.
            </li>
            <li>
              <strong>Elasticity is a reduced form.</strong> Price response on base load is a
              constant-elasticity relationship with explicit deferred-energy bookkeeping. It is
              calibrated to pilot-scale results, not derived from appliance-level choice modelling.
            </li>
            <li>
              <strong>The unmodelled feeder block is flat.</strong> Load outside the agent
              population is represented as a constant, so feeder loading percentages are indicative
              rather than a match to any specific circuit.
            </li>
            <li>
              <strong>Weather is synthetic.</strong> Temperature and irradiance come from
              parameterised diurnal profiles with a stochastic cloud process, not from a historical
              weather file.
            </li>
            <li>
              <strong>No economics.</strong> There is no bill impact, no programme cost, no avoided
              capacity value. This tool sizes the physical effect only.
            </li>
          </ul>
        </div>
      </Card>

      <Card title="Reading the results">
        <div className="doc">
          <h3>Orchestrated vs. non-orchestrated</h3>
          <p>
            Mechanisms are grouped and labelled throughout by whether somebody dispatched them.
            Event windows are shaded and captioned in the charts on the same basis. The distinction
            matters because the two classes fail differently: an orchestrated mechanism
            underdelivers (enrollment, overrides, compliance, lag), while a non-orchestrated one
            oversynchronises — thousands of devices doing the correct local thing at the same
            instant.
          </p>
          <h3>Watch the coincidence factor</h3>
          <p>
            Diversity is a grid asset. A mechanism that reduces the peak while raising the
            coincidence factor has spent diversity to buy headroom, and it will behave worse as
            adoption grows. That number is on the impact panel for exactly this reason.
          </p>
          <h3>Watch energy against peak</h3>
          <p>
            If the peak moves and total energy does not, load was shifted, not saved — so ask where
            it went. The Δ chart answers that directly: a trough with a matching crest is a shift, a
            trough alone is genuine conservation.
          </p>
        </div>
      </Card>
    </>
  );
}
