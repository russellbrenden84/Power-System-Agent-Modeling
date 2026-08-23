/**
 * Hand-rolled SVG time-series chart.
 *
 * Supports overlaid lines, diverging stacked areas (positive stacks up from
 * zero, negative stacks down — required because PV generation and battery
 * discharge are negative load), shaded event windows, threshold rules, a shared
 * time cursor, and a crosshair tooltip. Every chart also has a table-view twin
 * so no value is reachable only by hovering.
 */

import { useCallback, useId, useMemo, useRef, useState } from 'react';
import type { StatusTone } from './palette.ts';
import { STATUS_COLOR } from './palette.ts';

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  values: Float32Array | Float64Array | number[];
  /** 'line' overlays; 'area' participates in the stack. */
  kind?: 'line' | 'area';
  /** Reference series are drawn thinner, in muted ink, and excluded from stacks. */
  reference?: boolean;
  width?: number;
}

export interface ChartBand {
  fromStep: number;
  toStep: number;
  label: string;
  tone: 'orchestrated' | 'autonomous';
}

export interface ChartThreshold {
  value: number;
  label: string;
  tone: StatusTone;
}

export interface TimeSeriesChartProps {
  series: ChartSeries[];
  /** Hour offset from the start of the horizon, one per step. */
  hours: Float64Array | number[];
  stacked?: boolean;
  height?: number;
  yLabel: string;
  unit: string;
  bands?: ChartBand[];
  thresholds?: ChartThreshold[];
  /** Shared time cursor, in step index. */
  cursor?: number | null;
  onCursorChange?: (step: number | null) => void;
  /** Force the y-domain to include zero. */
  includeZero?: boolean;
  decimals?: number;
  /** Direct-label the endpoint of these series keys. */
  labelEndpoints?: string[];
}

const M = { top: 14, right: 74, bottom: 26, left: 52 };

function niceTicks(lo: number, hi: number, count = 5): number[] {
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo === hi) return [lo];
  const span = hi - lo;
  const raw = span / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm >= 7.5 ? 10 : norm >= 3.5 ? 5 : norm >= 1.5 ? 2 : 1) * mag;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(v);
  return out;
}

function fmtHour(h: number): string {
  const day = Math.floor(h / 24);
  const hod = h % 24;
  const hh = Math.floor(hod);
  const mm = Math.round((hod - hh) * 60);
  const clock = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  return day > 0 ? `D${day + 1} ${clock}` : clock;
}

export function TimeSeriesChart({
  series,
  hours,
  stacked = false,
  height = 230,
  yLabel,
  unit,
  bands = [],
  thresholds = [],
  cursor = null,
  onCursorChange,
  includeZero = true,
  decimals = 2,
  labelEndpoints = [],
}: TimeSeriesChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [showTable, setShowTable] = useState(false);
  const gradId = useId();

  const W = 900;
  const H = height;
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const n = hours.length;

  const visible = useMemo(() => series.filter((s) => !hidden.has(s.key)), [series, hidden]);
  const areaSeries = useMemo(
    () => (stacked ? visible.filter((s) => s.kind !== 'line' && !s.reference) : []),
    [visible, stacked],
  );
  const lineSeries = useMemo(
    () => (stacked ? visible.filter((s) => s.kind === 'line' || s.reference) : visible),
    [visible, stacked],
  );

  /** Diverging stack: positives accumulate upward, negatives downward. */
  const stackBounds = useMemo(() => {
    if (!stacked || !areaSeries.length) return null;
    const lower = areaSeries.map(() => new Float64Array(n));
    const upper = areaSeries.map(() => new Float64Array(n));
    for (let t = 0; t < n; t++) {
      let pos = 0;
      let neg = 0;
      for (let s = 0; s < areaSeries.length; s++) {
        const v = areaSeries[s].values[t] ?? 0;
        if (v >= 0) {
          lower[s][t] = pos;
          pos += v;
          upper[s][t] = pos;
        } else {
          upper[s][t] = neg;
          neg += v;
          lower[s][t] = neg;
        }
      }
    }
    return { lower, upper };
  }, [areaSeries, stacked, n]);

  const [yMin, yMax] = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    if (stackBounds) {
      for (let s = 0; s < areaSeries.length; s++) {
        for (let t = 0; t < n; t++) {
          lo = Math.min(lo, stackBounds.lower[s][t], stackBounds.upper[s][t]);
          hi = Math.max(hi, stackBounds.lower[s][t], stackBounds.upper[s][t]);
        }
      }
    }
    for (const s of lineSeries) {
      for (let t = 0; t < n; t++) {
        const v = s.values[t];
        if (Number.isFinite(v)) {
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
      }
    }
    for (const th of thresholds) {
      lo = Math.min(lo, th.value);
      hi = Math.max(hi, th.value);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 1];
    if (includeZero) {
      lo = Math.min(lo, 0);
      hi = Math.max(hi, 0);
    }
    // A series that is flat at (or near) zero would otherwise get an arbitrary
    // lopsided axis; centre it instead so "no change" reads as no change.
    if (hi - lo < 1e-6) {
      const span = Math.max(Math.abs(hi), 1) * 0.1;
      return [lo - span, hi + span];
    }
    const pad = (hi - lo) * 0.08 || 1;
    return [lo - pad * 0.4, hi + pad];
  }, [stackBounds, areaSeries, lineSeries, thresholds, includeZero, n]);

  const x = useCallback((i: number) => M.left + (i / Math.max(1, n - 1)) * plotW, [n, plotW]);
  const y = useCallback(
    (v: number) => M.top + plotH - ((v - yMin) / (yMax - yMin || 1)) * plotH,
    [yMin, yMax, plotH],
  );

  const yTicks = useMemo(() => niceTicks(yMin, yMax, 5), [yMin, yMax]);
  const xTicks = useMemo(() => {
    const totalH = hours[n - 1] ?? 24;
    const stepH = totalH > 48 ? 12 : totalH > 24 ? 6 : 3;
    const out: number[] = [];
    for (let h = 0; h <= totalH + 1e-9; h += stepH) {
      const idx = Math.round((h / Math.max(1e-9, totalH)) * (n - 1));
      out.push(idx);
    }
    return out;
  }, [hours, n]);

  const linePath = useCallback(
    (values: ChartSeries['values']) => {
      let d = '';
      let pen = false;
      for (let i = 0; i < n; i++) {
        const v = values[i];
        if (!Number.isFinite(v)) {
          pen = false;
          continue;
        }
        d += `${pen ? 'L' : 'M'}${x(i).toFixed(2)},${y(v).toFixed(2)}`;
        pen = true;
      }
      return d;
    },
    [n, x, y],
  );

  const areaPath = useCallback(
    (lower: Float64Array, upper: Float64Array) => {
      let d = '';
      for (let i = 0; i < n; i++) d += `${i ? 'L' : 'M'}${x(i).toFixed(2)},${y(upper[i]).toFixed(2)}`;
      for (let i = n - 1; i >= 0; i--) d += `L${x(i).toFixed(2)},${y(lower[i]).toFixed(2)}`;
      return d + 'Z';
    },
    [n, x, y],
  );

  const activeStep = hover ?? cursor;

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const idx = Math.round(((px - M.left) / plotW) * (n - 1));
    const clamped = Math.max(0, Math.min(n - 1, idx));
    setHover(clamped);
    onCursorChange?.(clamped);
  };

  const handleKey = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const base = activeStep ?? 0;
    const next = Math.max(0, Math.min(n - 1, base + (e.key === 'ArrowRight' ? 1 : -1)));
    setHover(next);
    onCursorChange?.(next);
  };

  const toggle = (key: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Tooltip placement in wrapper-relative percentages so it tracks on resize.
  const tipLeftPct = activeStep !== null ? (x(activeStep) / W) * 100 : 0;
  const tipFlip = tipLeftPct > 58;

  return (
    <div className="chart-wrap" ref={wrapRef}>
      <svg
        className="chart-svg"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        style={{ height: H }}
        role="img"
        aria-label={`${yLabel} over time`}
        tabIndex={0}
        onMouseMove={handleMove}
        onMouseLeave={() => {
          setHover(null);
          onCursorChange?.(null);
        }}
        onKeyDown={handleKey}
      >
        <defs>
          {areaSeries.map((s) => (
            <linearGradient key={s.key} id={`${gradId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={0.85} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0.6} />
            </linearGradient>
          ))}
        </defs>

        {/* Event windows — the orchestrated / non-orchestrated distinction is
            carried into the plot itself, with a label, not colour alone. */}
        {bands.map((b, i) => {
          const x0 = x(Math.max(0, b.fromStep));
          const x1 = x(Math.min(n - 1, b.toStep));
          const color = b.tone === 'orchestrated' ? 'var(--orchestrated)' : 'var(--autonomous)';
          // Approximate label width at 9px bold with wide tracking, then flip
          // the anchor rather than letting the caption run off the plot.
          return (
            <g key={`${b.label}-${i}`}>
              <rect
                x={x0}
                y={M.top}
                width={Math.max(1.5, x1 - x0)}
                height={plotH}
                fill={color}
                opacity={0.08}
              />
              <line x1={x0} x2={x0} y1={M.top} y2={M.top + plotH} stroke={color} strokeWidth={1} opacity={0.5} />
            </g>
          );
        })}

        {/* Gridlines — solid hairlines, one shade off the surface. */}
        {yTicks.map((v) => (
          <line
            key={v}
            x1={M.left}
            x2={M.left + plotW}
            y1={y(v)}
            y2={y(v)}
            stroke={Math.abs(v) < 1e-9 ? 'var(--axis)' : 'var(--grid)'}
            strokeWidth={1}
          />
        ))}

        {/* Stacked areas, each separated from the next by a 2px surface gap. */}
        {stackBounds &&
          areaSeries.map((s, i) => (
            <g key={s.key}>
              <path d={areaPath(stackBounds.lower[i], stackBounds.upper[i])} fill={`url(#${gradId}-${s.key})`} />
              <path
                d={linePath(stackBounds.upper[i])}
                fill="none"
                stroke="var(--surface-1)"
                strokeWidth={2}
                strokeLinejoin="round"
              />
            </g>
          ))}

        {/* Threshold rules. */}
        {thresholds.map((th) => (
          <g key={`${th.label}-${th.value}`}>
            <line
              x1={M.left}
              x2={M.left + plotW}
              y1={y(th.value)}
              y2={y(th.value)}
              stroke={STATUS_COLOR[th.tone]}
              strokeWidth={1.5}
              opacity={0.75}
            />
            <text
              x={M.left + plotW + 5}
              y={y(th.value) + 3.5}
              fill={STATUS_COLOR[th.tone]}
              fontSize={9.5}
              fontWeight={600}
            >
              {th.label}
            </text>
          </g>
        ))}

        {/* Lines. */}
        {lineSeries.map((s) => (
          <path
            key={s.key}
            d={linePath(s.values)}
            fill="none"
            stroke={s.reference ? 'var(--text-muted)' : s.color}
            strokeWidth={s.width ?? (s.reference ? 1.5 : 2)}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={s.reference ? 0.9 : 1}
          />
        ))}

        {/* Selective endpoint labels. */}
        {lineSeries
          .filter((s) => labelEndpoints.includes(s.key))
          .map((s) => {
            const v = s.values[n - 1];
            if (!Number.isFinite(v)) return null;
            return (
              <text
                key={`lbl-${s.key}`}
                x={M.left + plotW + 5}
                y={y(v) + 3.5}
                fill={s.reference ? 'var(--text-muted)' : s.color}
                fontSize={10}
                fontWeight={600}
              >
                {s.label}
              </text>
            );
          })}

        {/* Axes. */}
        <line x1={M.left} x2={M.left + plotW} y1={M.top + plotH} y2={M.top + plotH} stroke="var(--axis)" />
        {yTicks.map((v) => (
          <text
            key={`yl-${v}`}
            x={M.left - 7}
            y={y(v) + 3.5}
            fill="var(--text-muted)"
            fontSize={10}
            textAnchor="end"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {v.toFixed(Math.abs(v) < 10 ? (Math.abs(yMax - yMin) < 1 ? 2 : 1) : 0)}
          </text>
        ))}
        {xTicks.map((i) => (
          <text
            key={`xl-${i}`}
            x={x(i)}
            y={M.top + plotH + 15}
            fill="var(--text-muted)"
            fontSize={10}
            textAnchor="middle"
            style={{ fontVariantNumeric: 'tabular-nums' }}
          >
            {fmtHour(hours[i] ?? 0)}
          </text>
        ))}
        <text
          x={M.left}
          y={M.top - 4}
          fill="var(--text-muted)"
          fontSize={9.5}
          letterSpacing="0.05em"
        >
          {unit}
        </text>

        {/* Event captions sit above the data — under a stacked area fill they
            would be unreadable. */}
        {bands.map((b, i) => {
          const x0 = x(Math.max(0, b.fromStep));
          const color = b.tone === 'orchestrated' ? 'var(--orchestrated)' : 'var(--autonomous)';
          // Approximate the caption width, then flip the anchor rather than
          // letting it run off the plot.
          const labelW = b.label.length * 6.2;
          const flip = x0 + labelW > M.left + plotW;
          return (
            <text
              key={`band-label-${b.label}-${i}`}
              x={flip ? x0 - 4 : x0 + 4}
              textAnchor={flip ? 'end' : 'start'}
              /* Lanes keep captions of overlapping windows from colliding. */
              y={M.top + 10 + (i % 3) * 11}
              fill={color}
              fontSize={9}
              fontWeight={700}
              letterSpacing="0.06em"
              stroke="var(--surface-1)"
              strokeWidth={2.5}
              paintOrder="stroke"
            >
              {b.label.toUpperCase()}
            </text>
          );
        })}

        {/* Cursor / crosshair. */}
        {activeStep !== null && (
          <>
            <line
              x1={x(activeStep)}
              x2={x(activeStep)}
              y1={M.top}
              y2={M.top + plotH}
              stroke="var(--text-secondary)"
              strokeWidth={1}
              opacity={0.7}
            />
            {lineSeries.map((s) => {
              const v = s.values[activeStep];
              if (!Number.isFinite(v)) return null;
              return (
                <circle
                  key={`pt-${s.key}`}
                  cx={x(activeStep)}
                  cy={y(v)}
                  r={4}
                  fill={s.reference ? 'var(--text-muted)' : s.color}
                  stroke="var(--surface-1)"
                  strokeWidth={2}
                />
              );
            })}
          </>
        )}
      </svg>

      {activeStep !== null && (
        <div
          className="tooltip"
          style={{
            left: tipFlip ? undefined : `calc(${tipLeftPct}% + 14px)`,
            right: tipFlip ? `calc(${100 - tipLeftPct}% + 14px)` : undefined,
            top: 8,
          }}
        >
          <div className="tooltip-title">{fmtHour(hours[activeStep] ?? 0)}</div>
          {[...areaSeries, ...lineSeries].map((s) => {
            const v = s.values[activeStep];
            if (!Number.isFinite(v)) return null;
            return (
              <div className="tooltip-row" key={`tt-${s.key}`}>
                <span className="tooltip-key">
                  <span
                    className="legend-swatch"
                    style={{ background: s.reference ? 'var(--text-muted)' : s.color }}
                  />
                  {s.label}
                </span>
                <span className="tooltip-val">
                  {v.toFixed(decimals)} {unit}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {series.length >= 2 && (
        <div className="legend">
          {series.map((s) => (
            <button
              key={s.key}
              className="legend-item"
              data-muted={hidden.has(s.key)}
              onClick={() => toggle(s.key)}
              aria-pressed={!hidden.has(s.key)}
              title={hidden.has(s.key) ? `Show ${s.label}` : `Hide ${s.label}`}
            >
              <span
                className={s.kind === 'line' || !stacked ? 'legend-swatch legend-swatch--line' : 'legend-swatch'}
                style={{ background: s.reference ? 'var(--text-muted)' : s.color }}
              />
              {s.label}
            </button>
          ))}
          <button className="legend-item" onClick={() => setShowTable((v) => !v)} style={{ marginLeft: 'auto' }}>
            {showTable ? 'Hide table' : 'Table view'}
          </button>
        </div>
      )}
      {series.length < 2 && (
        <div className="legend">
          <button className="legend-item" onClick={() => setShowTable((v) => !v)}>
            {showTable ? 'Hide table' : 'Table view'}
          </button>
        </div>
      )}

      {showTable && (
        <div className="table-scroll" style={{ maxHeight: 260, overflowY: 'auto' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Time</th>
                {series.map((s) => (
                  <th key={s.key} className="num">
                    {s.label} ({unit})
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from({ length: n }, (_, i) => i)
                .filter((i) => i % 2 === 0)
                .map((i) => (
                  <tr key={i}>
                    <td>{fmtHour(hours[i] ?? 0)}</td>
                    {series.map((s) => (
                      <td key={s.key} className="num">
                        {Number.isFinite(s.values[i]) ? s.values[i].toFixed(decimals) : '—'}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
