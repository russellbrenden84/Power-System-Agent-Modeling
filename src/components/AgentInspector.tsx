/**
 * Agent inspector.
 *
 * Drills into a stratified sample of individual agents to answer "why did this
 * customer do that?" — profile, per-equipment demand, internal state (indoor
 * temperature, state of charge, tank temperature), and a timestamped decision
 * log written by the agents themselves as they ran.
 */

import { useMemo, useState } from 'react';
import type { AgentTrace, RunResult } from '../sim/engine.ts';
import { stepToClock } from '../sim/metrics.ts';
import { STACK_ORDER } from '../sim/types.ts';
import { EQUIPMENT_COLOR, EQUIPMENT_LABEL } from '../charts/palette.ts';
import { TimeSeriesChart, type ChartBand, type ChartSeries } from '../charts/TimeSeriesChart.tsx';
import { Card } from './controls.tsx';

interface Props {
  result: RunResult;
  bands: ChartBand[];
  cursor: number | null;
  onCursor: (s: number | null) => void;
}

function agentTags(t: AgentTrace): string[] {
  const tags: string[] = [];
  if (t.profile['EV charger']) tags.push('EV');
  if (t.profile['PV array']) tags.push('Solar');
  if (t.profile['Battery']) tags.push('Battery');
  if (t.profile['HVAC capacity']) tags.push('HVAC');
  if (t.profile['Water heater']) tags.push('Water htr');
  if (t.profile['Pool pump']) tags.push('Pool');
  if (t.profile['DR enrolled'] === 'Yes') tags.push('DR enrolled');
  if (t.profile['VPP enrolled'] === 'Yes') tags.push('VPP');
  return tags;
}

export function AgentInspector({ result, bands, cursor, onCursor }: Props) {
  // Default to the richest residential agent — a featureless C&I account is a
  // poor first impression of what the inspector is for.
  const defaultId = useMemo(() => {
    let best = result.traces[0]?.id ?? 0;
    let bestScore = -1;
    for (const t of result.traces) {
      const score = agentTags(t).length + (t.profile['Class'] === 'Residential' ? 3 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = t.id;
      }
    }
    return best;
  }, [result.traces]);
  const [selectedId, setSelectedId] = useState<number>(defaultId);
  const trace =
    result.traces.find((t) => t.id === selectedId) ??
    result.traces.find((t) => t.id === defaultId) ??
    result.traces[0];

  const stackSeries: ChartSeries[] = useMemo(() => {
    if (!trace) return [];
    return STACK_ORDER.filter((k) => {
      let any = false;
      for (let i = 0; i < trace.byKind[k].length; i++) {
        if (Math.abs(trace.byKind[k][i]) > 1e-6) {
          any = true;
          break;
        }
      }
      return any;
    }).map((k) => ({
      key: k,
      label: EQUIPMENT_LABEL[k],
      color: EQUIPMENT_COLOR[k],
      values: trace.byKind[k],
      kind: 'area' as const,
    }));
  }, [trace]);

  const stateSeries: ChartSeries[] = useMemo(() => {
    if (!trace) return [];
    const out: ChartSeries[] = [];
    if (trace.indoorTempC) {
      out.push({
        key: 'tin',
        label: 'Indoor temperature (°C)',
        color: 'var(--series-2)',
        values: trace.indoorTempC,
      });
    }
    if (trace.tankTempC) {
      out.push({
        key: 'tank',
        label: 'Water tank temperature (°C)',
        color: 'var(--series-4)',
        values: trace.tankTempC,
      });
    }
    return out;
  }, [trace]);

  const socSeries: ChartSeries[] = useMemo(() => {
    if (!trace) return [];
    const out: ChartSeries[] = [];
    if (trace.evSoc) {
      const pct = new Float32Array(trace.evSoc.length);
      for (let i = 0; i < pct.length; i++) pct[i] = trace.evSoc[i] * 100;
      out.push({ key: 'evsoc', label: 'EV state of charge', color: 'var(--series-3)', values: pct });
    }
    if (trace.batterySoc) {
      const pct = new Float32Array(trace.batterySoc.length);
      for (let i = 0; i < pct.length; i++) pct[i] = trace.batterySoc[i] * 100;
      out.push({
        key: 'battsoc',
        label: 'Battery state of charge',
        color: 'var(--series-6)',
        values: pct,
      });
    }
    return out;
  }, [trace]);

  if (!trace) {
    return (
      <Card>
        <div className="empty">No sampled agents in this run.</div>
      </Card>
    );
  }

  return (
    <>
      <Card
        title="Sample agents"
        sub="A stratified sample recorded in full during the run — deliberately over-weighted toward agents with interesting equipment portfolios."
      >
        <div className="agent-grid">
          {result.traces.map((t) => (
            <button
              key={t.id}
              className="agent-card"
              aria-pressed={t.id === selectedId}
              onClick={() => setSelectedId(t.id)}
            >
              <div className="agent-card-title">
                Agent #{t.id} · {t.profile['Class']}
              </div>
              <div className="agent-card-tags">
                {agentTags(t).map((tag) => (
                  <span className="tag" key={tag}>
                    {tag}
                  </span>
                ))}
                {agentTags(t).length === 0 && <span className="tag">Base load only</span>}
              </div>
            </button>
          ))}
        </div>
      </Card>

      <Card title={`Agent #${trace.id} — profile`} sub="Attributes drawn independently for this agent at population synthesis.">
        <div className="profile-grid">
          {Object.entries(trace.profile).map(([k, v]) => (
            <div className="profile-cell" key={k}>
              <div className="profile-key">{k}</div>
              <div className="profile-val">{v}</div>
            </div>
          ))}
        </div>
      </Card>

      <Card
        title="Demand by equipment"
        sub="This agent's own load. Solar generation and battery discharge stack downward."
      >
        <TimeSeriesChart
          series={stackSeries}
          stacked
          hours={result.hour}
          yLabel="Demand"
          unit="kW"
          height={210}
          bands={bands}
          cursor={cursor}
          onCursorChange={onCursor}
        />
      </Card>

      <div className="grid-2">
        {stateSeries.length > 0 && (
          <Card
            title="Thermal state"
            sub="Indoor and tank temperatures — the storage that makes this agent controllable, and the comfort that limits it."
          >
            <TimeSeriesChart
              series={stateSeries}
              hours={result.hour}
              yLabel="Temperature"
              unit="°C"
              height={185}
              includeZero={false}
              decimals={1}
              bands={bands}
              cursor={cursor}
              onCursorChange={onCursor}
            />
          </Card>
        )}
        {socSeries.length > 0 && (
          <Card title="State of charge" sub="Vehicle and battery energy through the horizon.">
            <TimeSeriesChart
              series={socSeries}
              hours={result.hour}
              yLabel="State of charge"
              unit="%"
              height={185}
              decimals={0}
              bands={bands}
              cursor={cursor}
              onCursorChange={onCursor}
            />
          </Card>
        )}
      </div>

      <Card
        title="Decision log"
        sub="Written by the agent as it ran. Select a row to move the time cursor to that moment."
      >
        {trace.notes.length === 0 ? (
          <div className="empty">
            This agent made no notable decisions — it followed its base profile throughout.
          </div>
        ) : (
          <div className="log">
            {trace.notes.map((note, i) => (
              <button
                key={i}
                className="log-row"
                data-active={cursor === note.step}
                onClick={() => onCursor(note.step)}
              >
                <span className="log-time">{stepToClock(note.step)}</span>
                <span className="log-text">{note.text}</span>
              </button>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
