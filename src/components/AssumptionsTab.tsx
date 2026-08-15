/** Editable assumptions register — every number the model uses, documented. */

import { useMemo, useState } from 'react';
import {
  ASSUMPTION_GROUPS,
  ASSUMPTION_META,
  DEFAULT_ASSUMPTIONS,
  type AssumptionGroup,
  type Assumptions,
} from '../sim/assumptions.ts';
import { Card, Slider } from './controls.tsx';

interface Props {
  assumptions: Assumptions;
  onChange: (patch: Partial<Assumptions>) => void;
  onReset: () => void;
}

export function AssumptionsTab({ assumptions, onChange, onReset }: Props) {
  const [group, setGroup] = useState<AssumptionGroup>('Customer & base load');
  const [query, setQuery] = useState('');

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ASSUMPTION_META.filter((m) => {
      if (q) return m.label.toLowerCase().includes(q) || m.note.toLowerCase().includes(q);
      return m.group === group;
    });
  }, [group, query]);

  const changed = ASSUMPTION_META.filter(
    (m) =>
      assumptions[m.key as keyof Assumptions] !== DEFAULT_ASSUMPTIONS[m.key as keyof Assumptions],
  );

  return (
    <>
      <Card
        title="Assumptions register"
        sub="Every parameter the simulation depends on, with the reasoning behind its default. Changes apply to all scenarios and trigger a re-run."
        actions={
          <button className="btn btn--sm" onClick={onReset} disabled={changed.length === 0}>
            Reset {changed.length > 0 ? `${changed.length} change${changed.length > 1 ? 's' : ''}` : 'to defaults'}
          </button>
        }
      >
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="text"
            placeholder="Search assumptions…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ maxWidth: 260 }}
            aria-label="Search assumptions"
          />
          {changed.length > 0 && (
            <span className="pill pill--warning">
              ⚠ {changed.length} parameter{changed.length > 1 ? 's' : ''} away from default
            </span>
          )}
        </div>
        {!query && (
          <div className="chips" style={{ marginTop: 12 }}>
            {ASSUMPTION_GROUPS.map((g) => (
              <button
                key={g}
                className="chip"
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
              >
                {g}
              </button>
            ))}
          </div>
        )}
      </Card>

      <Card title={query ? `Search results (${items.length})` : group}>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
            gap: '18px 26px',
            marginTop: 6,
          }}
        >
          {items.map((m) => {
            const key = m.key as keyof Assumptions;
            const value = assumptions[key];
            const isDefault = value === DEFAULT_ASSUMPTIONS[key];
            return (
              <div key={m.key}>
                <Slider
                  label={m.label}
                  value={value}
                  min={m.min}
                  max={m.max}
                  step={m.step}
                  format={(v) =>
                    `${m.step < 0.01 ? v.toFixed(3) : m.step < 1 ? v.toFixed(2) : v.toFixed(0)} ${m.unit}`
                  }
                  note={m.note}
                  onChange={(v) => onChange({ [key]: v } as Partial<Assumptions>)}
                />
                {!isDefault && (
                  <button
                    className="btn btn--sm"
                    style={{ marginTop: 6 }}
                    onClick={() => onChange({ [key]: DEFAULT_ASSUMPTIONS[key] } as Partial<Assumptions>)}
                  >
                    Restore default ({DEFAULT_ASSUMPTIONS[key]} {m.unit})
                  </button>
                )}
              </div>
            );
          })}
        </div>
        {items.length === 0 && <div className="empty">No assumptions match “{query}”.</div>}
      </Card>
    </>
  );
}
