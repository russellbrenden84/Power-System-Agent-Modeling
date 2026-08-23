/** Grid impact stat tiles and the violations table. */

import { STEPS_PER_HOUR } from '../sim/exogenous.ts';
import { stepToClock, summariseViolations, type Delta, type Metrics } from '../sim/metrics.ts';
import type { RunResult } from '../sim/engine.ts';
import { Card } from './controls.tsx';

function Kpi({
  label,
  value,
  unit,
  delta,
  deltaLabel,
  goodWhen = 'down',
  hint,
  forceTone,
}: {
  label: string;
  value: string;
  unit?: string;
  delta?: number;
  deltaLabel?: string;
  goodWhen?: 'up' | 'down' | 'none';
  hint?: string;
  /** Overrides the delta-derived tone when the delta is not the whole story. */
  forceTone?: 'good' | 'bad' | 'neutral';
}) {
  let tone: 'good' | 'bad' | 'neutral' = 'neutral';
  if (delta !== undefined && Math.abs(delta) > 1e-6 && goodWhen !== 'none') {
    const improved = goodWhen === 'down' ? delta < 0 : delta > 0;
    tone = improved ? 'good' : 'bad';
  }
  if (forceTone) tone = forceTone;
  return (
    <div className="kpi" title={hint}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">
        {value}
        {unit && <span className="kpi-unit">{unit}</span>}
      </div>
      {deltaLabel && (
        <div className={`kpi-delta kpi-delta--${tone}`}>
          {tone === 'good' ? '▼' : tone === 'bad' ? '▲' : '•'} {deltaLabel}
        </div>
      )}
    </div>
  );
}

export function ImpactPanel({
  m,
  cf,
  d,
  result,
}: {
  m: Metrics;
  cf: Metrics;
  d: Delta;
  result: RunResult;
}) {
  const violationTotal =
    m.violations.thermal + m.violations.overvoltage + m.violations.undervoltage + m.violations.ramp;

  return (
    <div className="kpi-grid">
      <Kpi
        label="System peak"
        value={m.peakMw.toFixed(2)}
        unit="MW"
        delta={d.peakMw}
        deltaLabel={`${d.peakMw >= 0 ? '+' : ''}${d.peakMw.toFixed(2)} MW (${d.peakPct >= 0 ? '+' : ''}${d.peakPct.toFixed(1)} %) vs counterfactual`}
        goodWhen="down"
        hint={`Peak at ${stepToClock(m.peakStep)}. Counterfactual peak ${cf.peakMw.toFixed(2)} MW.`}
      />
      <Kpi
        label="Peak feeder loading"
        value={m.peakFeederLoadingPct.toFixed(1)}
        unit="%"
        delta={m.peakFeederLoadingPct - cf.peakFeederLoadingPct}
        deltaLabel={`${(m.peakFeederLoadingPct - cf.peakFeederLoadingPct >= 0 ? '+' : '') + (m.peakFeederLoadingPct - cf.peakFeederLoadingPct).toFixed(1)} pts`}
        goodWhen="down"
        hint="Worst feeder, worst interval, as a share of thermal rating."
      />
      <Kpi
        label="Max 15-min ramp"
        value={m.maxRamp15Mw.toFixed(2)}
        unit="MW"
        delta={d.rampMw}
        deltaLabel={`${d.rampMw >= 0 ? '+' : ''}${d.rampMw.toFixed(2)} MW vs counterfactual`}
        goodWhen="down"
        hint={`Steepest interval-to-interval change, at ${stepToClock(m.maxRamp15Step)}.`}
      />
      <Kpi
        label="Load factor"
        value={m.loadFactor.toFixed(3)}
        delta={d.loadFactor}
        deltaLabel={`${d.loadFactor >= 0 ? '+' : ''}${d.loadFactor.toFixed(3)}`}
        goodWhen="up"
        hint="Average load ÷ peak load. Higher means the existing system is better used."
      />
      <Kpi
        label="Coincidence factor"
        value={m.coincidenceFactor.toFixed(3)}
        delta={m.coincidenceFactor - cf.coincidenceFactor}
        deltaLabel={`${m.coincidenceFactor - cf.coincidenceFactor >= 0 ? '+' : ''}${(m.coincidenceFactor - cf.coincidenceFactor).toFixed(3)}`}
        goodWhen="down"
        hint="System peak ÷ sum of every customer's own peak. Rising means behaviour is becoming more synchronised."
      />
      <Kpi
        label="Voltage range"
        value={`${m.minVoltagePu.toFixed(3)}–${m.maxVoltagePu.toFixed(3)}`}
        unit="pu"
        goodWhen="none"
        deltaLabel={
          m.minVoltagePu < 0.95 || m.maxVoltagePu > 1.05
            ? 'Outside ANSI Range A'
            : 'Within ANSI Range A'
        }
        hint="At the representative end-of-feeder node. ANSI C84.1 Range A is 0.950–1.050 pu."
      />
      <Kpi
        label="Violations flagged"
        value={String(violationTotal)}
        unit="intervals"
        delta={d.violations}
        deltaLabel={
          `${d.violations >= 0 ? '+' : ''}${d.violations} vs counterfactual` +
          (m.criticalViolations > 0 ? ` · ${m.criticalViolations} critical` : ' · none critical')
        }
        goodWhen="down"
        // A scenario with critical exceedances is never a "good" result, even
        // when it has fewer of them than the counterfactual.
        forceTone={m.criticalViolations > 0 ? 'bad' : undefined}
        hint="Interval-level thermal, voltage and ramp exceedances across all feeders."
      />
      <Kpi
        label="Solar not delivered"
        value={(m.pvCurtailedMwh + m.pvTrippedMwh).toFixed(2)}
        unit="MWh"
        goodWhen="none"
        deltaLabel={`${m.pvCurtailedMwh.toFixed(2)} curtailed · ${m.pvTrippedMwh.toFixed(2)} tripped off`}
        hint="Energy lost to autonomous inverter curtailment and to disconnection."
      />
      <Kpi
        label="Energy delivered"
        value={m.energyMwh.toFixed(1)}
        unit="MWh"
        delta={d.energyPct}
        deltaLabel={`${d.energyPct >= 0 ? '+' : ''}${d.energyPct.toFixed(1)} % vs counterfactual`}
        goodWhen="none"
        hint="If this is roughly unchanged while the peak moves, the mechanisms shifted load rather than saving it."
      />
      <Kpi
        label="Inverters tripped"
        value={String(m.maxTrippedPv)}
        unit={`of ${result.populationStats.withPv}`}
        goodWhen="none"
        deltaLabel={
          result.populationStats.withPv > 0
            ? `${((m.maxTrippedPv / result.populationStats.withPv) * 100).toFixed(0)} % of the fleet at worst`
            : 'No PV in population'
        }
        hint="Maximum simultaneous disconnections during the horizon."
      />
    </div>
  );
}

export function ViolationsTable({ result }: { result: RunResult }) {
  const rows = summariseViolations(result.violations);
  if (!rows.length) {
    return (
      <Card
        title="Limit violations"
        sub="Thermal, voltage and ramp exceedances across all feeders."
      >
        <div className="empty">
          <span className="pill pill--good">✓ Clear</span>
          <div style={{ marginTop: 8 }}>
            No thermal, voltage or ramp limits were exceeded in this scenario.
          </div>
        </div>
      </Card>
    );
  }

  const label: Record<string, string> = {
    thermal: 'Thermal overload',
    overvoltage: 'Overvoltage',
    undervoltage: 'Undervoltage',
    ramp: 'Excessive ramp',
  };
  const unit: Record<string, string> = { thermal: '%', overvoltage: 'pu', undervoltage: 'pu', ramp: 'MW' };

  return (
    <Card
      title="Limit violations"
      sub="Grouped by type, severity and feeder. Duration is counted in 15-minute intervals."
    >
      <div className="table-scroll">
        <table className="data">
          <thead>
            <tr>
              <th>Severity</th>
              <th>Type</th>
              <th>Feeder</th>
              <th className="num">Intervals</th>
              <th className="num">Duration</th>
              <th>First seen</th>
              <th className="num">Worst</th>
              <th className="num">Limit</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>
                  <span className={`pill pill--${r.severity === 'critical' ? 'critical' : 'warning'}`}>
                    {r.severity === 'critical' ? '⛔' : '⚠'} {r.severity}
                  </span>
                </td>
                <td>{label[r.type]}</td>
                <td>Feeder {r.feederId + 1}</td>
                <td className="num">{r.count}</td>
                <td className="num">{(r.count / STEPS_PER_HOUR).toFixed(2)} h</td>
                <td>{stepToClock(r.firstStep)}</td>
                <td className="num">
                  {r.worstValue.toFixed(r.type === 'thermal' ? 1 : 3)} {unit[r.type]}
                </td>
                <td className="num">
                  {r.limit.toFixed(r.type === 'thermal' ? 1 : 3)} {unit[r.type]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
