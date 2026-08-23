/** The main results view: load, stack, delta, feeder condition, violations. */

import { useMemo } from 'react';
import type { RunResult } from '../sim/engine.ts';
import { STEPS_PER_HOUR } from '../sim/exogenous.ts';
import type { Delta, Metrics } from '../sim/metrics.ts';
import type { ScenarioConfig } from '../sim/scenarioConfig.ts';
import { STACK_ORDER } from '../sim/types.ts';
import { EQUIPMENT_COLOR, EQUIPMENT_LABEL } from '../charts/palette.ts';
import { TimeSeriesChart, type ChartBand, type ChartSeries } from '../charts/TimeSeriesChart.tsx';
import { Card } from './controls.tsx';
import { ImpactPanel, ViolationsTable } from './ImpactPanel.tsx';
import { NarrativePanel } from './NarrativePanel.tsx';
import type { NarrativeSection } from '../sim/narrative.ts';

interface Props {
  cfg: ScenarioConfig;
  result: RunResult;
  counterfactual: RunResult;
  metrics: Metrics;
  cfMetrics: Metrics;
  delta: Delta;
  narrative: NarrativeSection[];
  cursor: number | null;
  onCursor: (s: number | null) => void;
}

/** Event windows to shade, tagged by whether anyone dispatched them. */
export function buildBands(cfg: ScenarioConfig, steps: number): ChartBand[] {
  const bands: ChartBand[] = [];
  const days = Math.max(1, Math.ceil(steps / (24 * STEPS_PER_HOUR)));

  for (let d = 0; d < days; d++) {
    const dayOffset = d * 24 * STEPS_PER_HOUR;
    if (cfg.dr.enabled) {
      bands.push({
        fromStep: dayOffset + cfg.dr.event.startHour * STEPS_PER_HOUR,
        toStep: dayOffset + (cfg.dr.event.startHour + cfg.dr.event.durationHours) * STEPS_PER_HOUR,
        label: 'DR event',
        tone: 'orchestrated',
      });
    }
    if (cfg.vpp.enabled) {
      bands.push({
        fromStep: dayOffset + cfg.vpp.event.startHour * STEPS_PER_HOUR,
        toStep: dayOffset + (cfg.vpp.event.startHour + cfg.vpp.event.durationHours) * STEPS_PER_HOUR,
        label: 'VPP dispatch',
        tone: 'orchestrated',
      });
    }
    if (cfg.priceResponseEnabled && cfg.rate.design === 'touCpp') {
      bands.push({
        fromStep: dayOffset + cfg.rate.cppEvent.startHour * STEPS_PER_HOUR,
        toStep: dayOffset + (cfg.rate.cppEvent.startHour + cfg.rate.cppEvent.durationHours) * STEPS_PER_HOUR,
        label: 'CPP',
        tone: 'orchestrated',
      });
    }
    if (
      cfg.priceResponseEnabled &&
      cfg.uncoordinated.evTimerResponse &&
      cfg.evChargeMode === 'unmanaged' &&
      cfg.rate.design !== 'flat'
    ) {
      bands.push({
        fromStep: dayOffset + cfg.rate.offPeakStart * STEPS_PER_HOUR,
        toStep: dayOffset + cfg.rate.offPeakStart * STEPS_PER_HOUR + 1,
        label: 'Timer boundary',
        tone: 'autonomous',
      });
    }
  }
  if (cfg.inverter.excursionEnabled) {
    bands.push({
      fromStep: cfg.inverter.excursion.startHour * STEPS_PER_HOUR,
      toStep: (cfg.inverter.excursion.startHour + cfg.inverter.excursion.durationHours) * STEPS_PER_HOUR,
      label: 'Voltage excursion',
      tone: 'autonomous',
    });
  }

  // A CPP window and a DR event called over the same hours are one window on
  // the chart, with one combined caption — two captions at the same x collide.
  const merged: ChartBand[] = [];
  for (const b of bands) {
    const twin = merged.find(
      (m) => m.fromStep === b.fromStep && m.toStep === b.toStep && m.tone === b.tone,
    );
    if (twin) twin.label = `${twin.label} + ${b.label}`;
    else merged.push({ ...b });
  }
  return merged;
}

export function OverviewTab({
  cfg,
  result,
  counterfactual,
  metrics,
  cfMetrics,
  delta,
  narrative,
  cursor,
  onCursor,
}: Props) {
  const bands = useMemo(() => buildBands(cfg, result.steps), [cfg, result.steps]);

  const loadSeries: ChartSeries[] = useMemo(
    () => [
      {
        key: 'scenario',
        label: 'Scenario net load',
        color: 'var(--series-1)',
        values: result.systemNetMw,
      },
      {
        key: 'counterfactual',
        label: 'Counterfactual (no mechanisms)',
        color: 'var(--text-muted)',
        values: counterfactual.systemNetMw,
        reference: true,
      },
    ],
    [result, counterfactual],
  );

  const deltaValues = useMemo(() => {
    const out = new Float32Array(result.steps);
    for (let i = 0; i < result.steps; i++) out[i] = result.systemNetMw[i] - counterfactual.systemNetMw[i];
    return out;
  }, [result, counterfactual]);

  const stackSeries: ChartSeries[] = useMemo(
    () =>
      STACK_ORDER.map((k) => ({
        key: k,
        label: EQUIPMENT_LABEL[k],
        color: EQUIPMENT_COLOR[k],
        values: result.stack[k],
        kind: 'area' as const,
      })),
    [result],
  );

  const feederLoadSeries: ChartSeries[] = useMemo(
    () =>
      result.feeders.map((f, i) => ({
        key: `f${f.id}`,
        label: `Feeder ${f.id + 1}`,
        color: `var(--series-${(i % 7) + 1})`,
        values: f.loadingPct,
      })),
    [result],
  );

  const voltageSeries: ChartSeries[] = useMemo(
    () =>
      result.feeders.map((f, i) => ({
        key: `v${f.id}`,
        label: `Feeder ${f.id + 1}`,
        color: `var(--series-${(i % 7) + 1})`,
        values: f.voltagePu,
      })),
    [result],
  );

  const priceSeries: ChartSeries[] = useMemo(
    () => [
      { key: 'price', label: 'Retail price', color: 'var(--series-4)', values: result.priceCents },
    ],
    [result],
  );

  const showTripChart = metrics.maxTrippedPv > 0 || result.pvCurtailedMwh > 0.01;
  const tripSeries: ChartSeries[] = useMemo(
    () => [
      {
        key: 'tripped',
        label: 'Inverters disconnected',
        color: 'var(--series-7)',
        values: result.trippedPvCount,
      },
    ],
    [result],
  );

  return (
    <>
      <ImpactPanel m={metrics} cf={cfMetrics} d={delta} result={result} />

      <Card
        title="System net load vs. counterfactual"
        sub="The counterfactual is the same agent population, same seed, with every mechanism switched off — so the gap between the two lines is the effect of the mechanisms alone. Shaded windows are labelled by whether they were dispatched or emerged on their own."
      >
        <TimeSeriesChart
          series={loadSeries}
          hours={result.hour}
          yLabel="System net load"
          unit="MW"
          height={250}
          bands={bands}
          cursor={cursor}
          onCursorChange={onCursor}
          includeZero={false}
        />
      </Card>

      <Card
        title="Change against the counterfactual"
        sub="Above zero the mechanisms added load at that moment; below zero they removed it. A mechanism that shifts rather than saves shows as a trough followed by a matching crest."
      >
        <TimeSeriesChart
          series={[
            {
              key: 'delta',
              label: 'Δ net load',
              color: 'var(--series-2)',
              values: deltaValues,
              kind: 'area',
            },
          ]}
          stacked
          hours={result.hour}
          yLabel="Delta"
          unit="MW"
          height={165}
          bands={bands}
          cursor={cursor}
          onCursorChange={onCursor}
        />
      </Card>

      <Card
        title="Contribution by equipment type"
        sub="Positive segments are demand; solar generation and battery discharge stack downward as negative load. The segments sum to the net load line above."
      >
        <TimeSeriesChart
          series={stackSeries}
          stacked
          hours={result.hour}
          yLabel="Load contribution"
          unit="MW"
          height={270}
          bands={bands}
          cursor={cursor}
          onCursorChange={onCursor}
        />
      </Card>

      <div className="grid-2">
        <Card
          title="Feeder loading"
          sub="Apparent power as a share of each feeder's thermal rating."
        >
          <TimeSeriesChart
            series={feederLoadSeries}
            hours={result.hour}
            yLabel="Feeder loading"
            unit="%"
            height={200}
            thresholds={[
              { value: 100, label: 'Rating', tone: 'critical' },
              { value: 90, label: 'Planning', tone: 'warning' },
            ]}
            bands={bands}
            cursor={cursor}
            onCursorChange={onCursor}
            decimals={1}
          />
        </Card>

        <Card
          title="End-of-feeder voltage"
          sub="Sensitivity-based estimate at a representative far node, after inverter response and regulator action."
        >
          <TimeSeriesChart
            series={voltageSeries}
            hours={result.hour}
            yLabel="Voltage"
            unit="pu"
            height={200}
            includeZero={false}
            decimals={3}
            thresholds={[
              { value: 1.05, label: 'Range A', tone: 'warning' },
              { value: 0.95, label: 'Range A', tone: 'warning' },
            ]}
            bands={bands}
            cursor={cursor}
            onCursorChange={onCursor}
          />
        </Card>
      </div>

      <div className="grid-2">
        <Card title="Retail price signal" sub="The price every price-responsive agent saw.">
          <TimeSeriesChart
            series={priceSeries}
            hours={result.hour}
            yLabel="Price"
            unit="¢/kWh"
            height={160}
            bands={bands}
            cursor={cursor}
            onCursorChange={onCursor}
            decimals={1}
          />
        </Card>

        {showTripChart ? (
          <Card
            title="Distributed generation disconnected"
            sub="Inverters off-line at each interval. Nothing dispatched this — it is the fleet reacting to local voltage and frequency."
          >
            <TimeSeriesChart
              series={tripSeries}
              hours={result.hour}
              yLabel="Inverters off-line"
              unit="units"
              height={160}
              bands={bands}
              cursor={cursor}
              onCursorChange={onCursor}
              decimals={0}
            />
          </Card>
        ) : (
          <Card title="Weather drivers" sub="Ambient temperature and plane-of-array irradiance.">
            <TimeSeriesChart
              series={[
                { key: 'temp', label: 'Ambient temperature', color: 'var(--series-2)', values: result.tempC },
              ]}
              hours={result.hour}
              yLabel="Temperature"
              unit="°C"
              height={160}
              cursor={cursor}
              onCursorChange={onCursor}
              decimals={1}
              includeZero={false}
            />
          </Card>
        )}
      </div>

      <ViolationsTable result={result} />
      <NarrativePanel sections={narrative} title={cfg.name} />
    </>
  );
}
