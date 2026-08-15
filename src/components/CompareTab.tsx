/**
 * Scenario comparison.
 *
 * Capped at three coloured overlays plus a neutral baseline reference. That cap
 * is a colour-safety constraint, not a UI preference: overlaid lines cross, so
 * every pair of series is adjacent, and a fourth hue drops below both the
 * colour-vision-deficiency and the normal-vision separation floors on this
 * surface. Past three, the comparison table carries the extra scenarios.
 */

import { useMemo } from 'react';
import type { SlotState } from '../state/useSimRunner.ts';
import type { ScenarioConfig } from '../sim/scenarioConfig.ts';
import { MAX_COMPARE_SERIES, SERIES_SLOTS } from '../charts/palette.ts';
import { TimeSeriesChart, type ChartSeries } from '../charts/TimeSeriesChart.tsx';
import { stepToClock } from '../sim/metrics.ts';
import { Card } from './controls.tsx';

export interface CompareEntry {
  id: string;
  cfg: ScenarioConfig;
  slot: SlotState;
}

interface Props {
  entries: CompareEntry[];
  selected: string[];
  onToggle: (id: string) => void;
  cursor: number | null;
  onCursor: (s: number | null) => void;
}

/**
 * DER adoption actually in force for a scenario. Shown per row because two
 * scenarios with different adoption have different populations, and their Δ is
 * therefore not a clean read on the mechanisms alone.
 */
function adoptionPct(
  cfg: ScenarioConfig,
  key: 'evAdoption' | 'pvAdoption' | 'batteryAdoption',
  fallback: number,
): string {
  return `${((cfg.assumptionOverrides[key] ?? fallback) * 100).toFixed(0)} %`;
}

export function CompareTab({ entries, selected, onToggle, cursor, onCursor }: Props) {
  const ready = entries.filter((e) => e.slot.result);
  const chosen = ready.filter((e) => selected.includes(e.id));
  const charted = chosen.slice(0, MAX_COMPARE_SERIES);

  const hours = charted[0]?.slot.result?.result.hour;

  const netSeries: ChartSeries[] = useMemo(() => {
    if (!charted.length) return [];
    const s: ChartSeries[] = charted.map((e, i) => ({
      key: e.id,
      label: e.cfg.name,
      color: SERIES_SLOTS[i],
      values: e.slot.result!.result.systemNetMw,
    }));
    // The first scenario's counterfactual anchors the comparison as a neutral
    // reference — it is a baseline, not a peer, so it never takes a hue.
    s.push({
      key: '__baseline',
      label: `Counterfactual of “${charted[0].cfg.name}”`,
      color: 'var(--text-muted)',
      values: charted[0].slot.result!.counterfactual.systemNetMw,
      reference: true,
    });
    return s;
  }, [charted]);

  const loadingSeries: ChartSeries[] = useMemo(
    () =>
      charted.map((e, i) => ({
        key: e.id,
        label: e.cfg.name,
        color: SERIES_SLOTS[i],
        values: e.slot.result!.result.worstLoadingPct,
      })),
    [charted],
  );

  return (
    <>
      <Card
        title="Scenarios to overlay"
        sub={`Select up to ${MAX_COMPARE_SERIES} for the charts. Additional selections still appear in the comparison table below.`}
      >
        <div className="chips">
          {entries.map((e) => {
            const idx = selected.indexOf(e.id);
            const overCap = idx >= MAX_COMPARE_SERIES;
            return (
              <button
                key={e.id}
                className="chip"
                aria-pressed={idx >= 0}
                onClick={() => onToggle(e.id)}
                disabled={!e.slot.result}
                title={
                  !e.slot.result
                    ? 'Still running'
                    : overCap
                      ? 'Selected — shown in the table only, past the three-colour chart limit'
                      : e.cfg.description || e.cfg.name
                }
              >
                {idx >= 0 && idx < MAX_COMPARE_SERIES && (
                  <span
                    className="legend-swatch legend-swatch--line"
                    style={{ background: SERIES_SLOTS[idx], marginRight: 6, display: 'inline-block' }}
                  />
                )}
                {e.cfg.name}
                {overCap && ' (table only)'}
                {!e.slot.result && ' …'}
              </button>
            );
          })}
        </div>
      </Card>

      {charted.length === 0 || !hours ? (
        <Card>
          <div className="empty">
            Select at least one completed scenario to overlay. Add scenarios from the header bar.
          </div>
        </Card>
      ) : (
        <>
          <Card
            title="System net load — scenario overlay"
            sub="All scenarios share the same random seed. Where two scenarios also share their population and DER-adoption assumptions, the gap between their lines is the mechanisms alone — the adoption columns in the table below show where that holds and where it does not."
          >
            <TimeSeriesChart
              series={netSeries}
              hours={hours}
              yLabel="System net load"
              unit="MW"
              height={280}
              includeZero={false}
              cursor={cursor}
              onCursorChange={onCursor}
            />
          </Card>

          <Card title="Worst-feeder loading — scenario overlay" sub="The binding constraint in most planning conversations.">
            <TimeSeriesChart
              series={loadingSeries}
              hours={hours}
              yLabel="Worst feeder loading"
              unit="%"
              height={220}
              decimals={1}
              thresholds={[
                { value: 100, label: 'Rating', tone: 'critical' },
                { value: 90, label: 'Planning', tone: 'warning' },
              ]}
              cursor={cursor}
              onCursorChange={onCursor}
            />
          </Card>
        </>
      )}

      <Card
        title="Metric comparison"
        sub="Δ columns are each scenario against its own counterfactual — the isolated effect of that scenario's mechanisms."
      >
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th>Scenario</th>
                <th className="num">EV</th>
                <th className="num">PV</th>
                <th className="num">Batt</th>
                <th className="num">Peak (MW)</th>
                <th className="num">Δ peak</th>
                <th className="num">Δ peak %</th>
                <th>Peak time</th>
                <th className="num">Worst feeder</th>
                <th className="num">Max ramp</th>
                <th className="num">Load factor</th>
                <th className="num">Coincidence</th>
                <th className="num">Min V</th>
                <th className="num">Violations</th>
                <th className="num">Energy (MWh)</th>
              </tr>
            </thead>
            <tbody>
              {chosen.map((e) => {
                const r = e.slot.result!;
                const m = r.metrics;
                const d = r.delta;
                const v =
                  m.violations.thermal +
                  m.violations.overvoltage +
                  m.violations.undervoltage +
                  m.violations.ramp;
                const idx = selected.indexOf(e.id);
                return (
                  <tr key={e.id}>
                    <td>
                      {idx < MAX_COMPARE_SERIES && (
                        <span
                          className="legend-swatch legend-swatch--line"
                          style={{
                            background: SERIES_SLOTS[idx],
                            display: 'inline-block',
                            marginRight: 7,
                            verticalAlign: 'middle',
                          }}
                        />
                      )}
                      {e.cfg.name}
                    </td>
                    <td className="num">{adoptionPct(e.cfg, 'evAdoption', 0.08)}</td>
                    <td className="num">{adoptionPct(e.cfg, 'pvAdoption', 0.14)}</td>
                    <td className="num">{adoptionPct(e.cfg, 'batteryAdoption', 0.04)}</td>
                    <td className="num">{m.peakMw.toFixed(2)}</td>
                    <td className="num" style={{ color: d.peakMw < 0 ? 'var(--good)' : d.peakMw > 0 ? 'var(--serious)' : undefined }}>
                      {d.peakMw >= 0 ? '+' : ''}
                      {d.peakMw.toFixed(2)}
                    </td>
                    <td className="num" style={{ color: d.peakPct < 0 ? 'var(--good)' : d.peakPct > 0 ? 'var(--serious)' : undefined }}>
                      {d.peakPct >= 0 ? '+' : ''}
                      {d.peakPct.toFixed(1)} %
                    </td>
                    <td>{stepToClock(m.peakStep)}</td>
                    <td className="num">{m.peakFeederLoadingPct.toFixed(1)} %</td>
                    <td className="num">{m.maxRamp15Mw.toFixed(2)}</td>
                    <td className="num">{m.loadFactor.toFixed(3)}</td>
                    <td className="num">{m.coincidenceFactor.toFixed(3)}</td>
                    <td className="num">{m.minVoltagePu.toFixed(3)}</td>
                    <td className="num">
                      {v}
                      {m.criticalViolations > 0 && (
                        <span className="pill pill--critical" style={{ marginLeft: 6 }}>
                          {m.criticalViolations} crit
                        </span>
                      )}
                    </td>
                    <td className="num">{m.energyMwh.toFixed(1)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {chosen.length === 0 && <div className="empty">No scenarios selected.</div>}
      </Card>
    </>
  );
}
