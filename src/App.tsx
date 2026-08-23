/**
 * Application shell.
 *
 * Holds the scenario workbench (several scenarios, one active), the shared
 * assumptions table, the shared time cursor and the tab routing. Simulation
 * runs are debounced and dispatched to a worker pool; previous results are held
 * at reduced opacity while a new run is in flight.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_ASSUMPTIONS, type Assumptions } from './sim/assumptions.ts';
import { PRESETS, presetByKey } from './sim/presets.ts';
import type { ScenarioConfig } from './sim/scenarioConfig.ts';
import { EMPTY_SLOT, useSimRunner } from './state/useSimRunner.ts';
import { ScenarioBuilder } from './components/ScenarioBuilder.tsx';
import { OverviewTab, buildBands } from './components/OverviewTab.tsx';
import { CompareTab } from './components/CompareTab.tsx';
import { AgentInspector } from './components/AgentInspector.tsx';
import { AssumptionsTab } from './components/AssumptionsTab.tsx';
import { MethodTab } from './components/MethodTab.tsx';
import { Scrubber } from './components/Scrubber.tsx';
import { Card } from './components/controls.tsx';

type TabKey = 'overview' | 'compare' | 'agent' | 'assumptions' | 'method';

const TABS: { key: TabKey; label: string }[] = [
  { key: 'overview', label: 'Grid impact' },
  { key: 'compare', label: 'Scenario comparison' },
  { key: 'agent', label: 'Agent inspector' },
  { key: 'assumptions', label: 'Assumptions' },
  { key: 'method', label: 'Method & limits' },
];

interface Workbench {
  id: string;
  cfg: ScenarioConfig;
  presetKey: string | null;
}

let uid = 0;
const nextId = () => `s${++uid}`;

function initialWorkbench(): Workbench[] {
  return ['baselineToday', 'highEvUnmanaged', 'touTimerPeak'].map((k) => {
    const p = presetByKey(k)!;
    const cfg = p.build();
    return { id: nextId(), cfg: { ...cfg, description: p.blurb }, presetKey: k };
  });
}

export default function App() {
  const [assumptions, setAssumptions] = useState<Assumptions>(DEFAULT_ASSUMPTIONS);
  const [workbench, setWorkbench] = useState<Workbench[]>(initialWorkbench);
  const [activeId, setActiveId] = useState<string>(() => 's1');
  const [tab, setTab] = useState<TabKey>('overview');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(32);

  const { slots, run, drop } = useSimRunner();
  const active = workbench.find((w) => w.id === activeId) ?? workbench[0];
  const activeSlot = slots[active?.id] ?? EMPTY_SLOT;

  // Debounced auto-run whenever a scenario config or the assumptions change.
  const timers = useRef<Record<string, number>>({});
  const schedule = useCallback(
    (w: Workbench, a: Assumptions, delay = 350) => {
      window.clearTimeout(timers.current[w.id]);
      timers.current[w.id] = window.setTimeout(() => run(w.id, w.cfg, a), delay);
    },
    [run],
  );

  useEffect(() => {
    for (const w of workbench) schedule(w, assumptions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workbench, assumptions]);

  useEffect(() => {
    setCompareIds((ids) => {
      if (ids.length) return ids;
      return workbench.slice(0, 3).map((w) => w.id);
    });
  }, [workbench]);

  const patchActive = useCallback(
    (patch: Partial<ScenarioConfig>) => {
      setWorkbench((ws) =>
        ws.map((w) =>
          w.id === activeId
            ? { ...w, cfg: { ...w.cfg, ...patch }, presetKey: null }
            : w,
        ),
      );
    },
    [activeId],
  );

  const applyPreset = useCallback(
    (key: string) => {
      const p = presetByKey(key);
      if (!p) return;
      const built = p.build();
      setWorkbench((ws) =>
        ws.map((w) =>
          w.id === activeId
            ? { ...w, cfg: { ...built, id: w.cfg.id, name: p.name, description: p.blurb }, presetKey: key }
            : w,
        ),
      );
    },
    [activeId],
  );

  const addScenario = useCallback(() => {
    const base = active?.cfg;
    if (!base) return;
    const id = nextId();
    setWorkbench((ws) => [
      ...ws,
      {
        id,
        cfg: { ...base, id, name: `${base.name} (copy)` },
        presetKey: null,
      },
    ]);
    setActiveId(id);
  }, [active]);

  const removeScenario = useCallback(
    (id: string) => {
      setWorkbench((ws) => (ws.length <= 1 ? ws : ws.filter((w) => w.id !== id)));
      setCompareIds((ids) => ids.filter((x) => x !== id));
      drop(id);
      if (activeId === id) {
        const remaining = workbench.filter((w) => w.id !== id);
        if (remaining.length) setActiveId(remaining[0].id);
      }
    },
    [activeId, workbench, drop],
  );

  const result = activeSlot.result;
  const bands = useMemo(
    () => (result && active ? buildBands(active.cfg, result.result.steps) : []),
    [active, result],
  );

  // Keep the cursor inside the horizon when it changes length.
  useEffect(() => {
    if (result && cursor !== null && cursor >= result.result.steps) {
      setCursor(result.result.steps - 1);
    }
  }, [result, cursor]);

  const statusLabel = (() => {
    switch (activeSlot.status) {
      case 'queued':
        return 'Queued';
      case 'running':
        return `Simulating ${(activeSlot.progress * 100).toFixed(0)} %`;
      case 'error':
        return 'Run failed';
      case 'done':
        return `${result?.totalMs ?? 0} ms · ${active?.cfg.agentCount.toLocaleString()} agents`;
      default:
        return 'Idle';
    }
  })();
  const dotClass =
    activeSlot.status === 'running' || activeSlot.status === 'queued'
      ? 'dot--running'
      : activeSlot.status === 'error'
        ? 'dot--error'
        : activeSlot.status === 'done'
          ? 'dot--done'
          : 'dot--idle';

  const showRail = tab === 'overview' || tab === 'agent';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">GridSim ABM</span>
          <span className="brand-sub">Demand-side grid impact</span>
        </div>

        <div className="chips" style={{ flex: 1, minWidth: 0 }}>
          {workbench.map((w) => (
            <span key={w.id} style={{ display: 'inline-flex' }}>
              <button
                className="chip"
                aria-pressed={w.id === activeId}
                onClick={() => setActiveId(w.id)}
                title={w.cfg.description || w.cfg.name}
              >
                {slots[w.id]?.status === 'running' || slots[w.id]?.status === 'queued' ? '◌ ' : ''}
                {w.cfg.name}
                {workbench.length > 1 && (
                  <span
                    role="button"
                    tabIndex={0}
                    aria-label={`Remove ${w.cfg.name}`}
                    style={{ marginLeft: 7, opacity: 0.55 }}
                    onClick={(e) => {
                      e.stopPropagation();
                      removeScenario(w.id);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.stopPropagation();
                        removeScenario(w.id);
                      }
                    }}
                  >
                    ✕
                  </span>
                )}
              </button>
            </span>
          ))}
          <button className="chip" onClick={addScenario} title="Duplicate the active scenario">
            + Scenario
          </button>
        </div>

        <div className="topbar-spacer" />

        <div className="run-status">
          <span className={`dot ${dotClass}`} />
          <span>{statusLabel}</span>
          {(activeSlot.status === 'running' || activeSlot.status === 'queued') && (
            <span className="progress">
              <span className="progress-bar" style={{ width: `${activeSlot.progress * 100}%` }} />
            </span>
          )}
        </div>
        <button
          className="btn"
          onClick={() => active && run(active.id, active.cfg, assumptions)}
          disabled={activeSlot.status === 'running'}
        >
          ↻ Re-run
        </button>
      </header>

      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            className="tab"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <div className={`workspace ${showRail ? '' : 'workspace--wide'}`}>
        {showRail && active && (
          <ScenarioBuilder
            cfg={active.cfg}
            onChange={patchActive}
            onPreset={applyPreset}
            activePreset={active.presetKey}
          />
        )}

        <main className="main">
          {activeSlot.error && (
            <Card title="Simulation error">
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 11.5, color: 'var(--critical)', margin: 0 }}>
                {activeSlot.error}
              </pre>
            </Card>
          )}

          {tab !== 'assumptions' && tab !== 'method' && result && (
            <Scrubber
              result={result.result}
              cursor={cursor}
              onCursor={setCursor}
              playing={playing}
              onPlayingChange={setPlaying}
              speed={speed}
              onSpeedChange={setSpeed}
            />
          )}

          <div className={activeSlot.stale ? 'stale' : ''} style={{ display: 'contents' }}>
            {tab === 'overview' &&
              (result && active ? (
                <OverviewTab
                  cfg={active.cfg}
                  result={result.result}
                  counterfactual={result.counterfactual}
                  metrics={result.metrics}
                  cfMetrics={result.counterfactualMetrics}
                  delta={result.delta}
                  narrative={result.narrative}
                  cursor={cursor}
                  onCursor={setCursor}
                />
              ) : (
                <Card>
                  <div className="empty">Running the first simulation…</div>
                </Card>
              ))}

            {tab === 'compare' && (
              <CompareTab
                entries={workbench.map((w) => ({
                  id: w.id,
                  cfg: w.cfg,
                  slot: slots[w.id] ?? EMPTY_SLOT,
                }))}
                selected={compareIds}
                onToggle={(id) =>
                  setCompareIds((ids) =>
                    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id],
                  )
                }
                cursor={cursor}
                onCursor={setCursor}
              />
            )}

            {tab === 'agent' &&
              (result ? (
                <AgentInspector
                  result={result.result}
                  bands={bands}
                  cursor={cursor}
                  onCursor={setCursor}
                />
              ) : (
                <Card>
                  <div className="empty">Waiting for the simulation to finish…</div>
                </Card>
              ))}

            {tab === 'assumptions' && (
              <AssumptionsTab
                assumptions={assumptions}
                onChange={(patch) => setAssumptions((a) => ({ ...a, ...patch }))}
                onReset={() => setAssumptions(DEFAULT_ASSUMPTIONS)}
              />
            )}

            {tab === 'method' && <MethodTab />}
          </div>

          {tab === 'overview' && active?.presetKey && (
            <Card title="About this preset" sub={PRESETS.find((p) => p.key === active.presetKey)?.blurb}>
              <div className="doc">
                <p>
                  <strong>What to watch for:</strong>{' '}
                  {PRESETS.find((p) => p.key === active.presetKey)?.watchFor}
                </p>
              </div>
            </Card>
          )}
        </main>
      </div>
    </div>
  );
}
