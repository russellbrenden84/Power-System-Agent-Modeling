/** Small shared form and layout primitives. */

import { useState, type ReactNode } from 'react';

export function Panel({
  title,
  children,
  defaultOpen = true,
  badge,
}: {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean;
  badge?: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="panel">
      <button className="panel-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        <span className={`panel-chevron ${open ? 'panel-chevron--open' : ''}`} aria-hidden>
          ▸
        </span>
        <span className="panel-title">{title}</span>
        {badge}
      </button>
      {open && <div className="panel-body">{children}</div>}
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  unit,
  note,
  format,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  note?: string;
  format?: (v: number) => string;
  onChange: (v: number) => void;
}) {
  const shown = format ? format(value) : `${value}${unit ? ` ${unit}` : ''}`;
  return (
    <div className="field">
      <label className="field-label">
        <span>{label}</span>
        <span className="field-value">{shown}</span>
      </label>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
      />
      {note && <div className="field-note">{note}</div>}
    </div>
  );
}

export function Select<T extends string>({
  label,
  value,
  options,
  note,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  note?: string;
  onChange: (v: T) => void;
}) {
  return (
    <div className="field">
      <label className="field-label">
        <span>{label}</span>
      </label>
      <select value={value} onChange={(e) => onChange(e.target.value as T)} aria-label={label}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {note && <div className="field-note">{note}</div>}
    </div>
  );
}

export function Toggle({
  label,
  sub,
  checked,
  onChange,
}: {
  label: string;
  sub?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className="toggle-text">
        {label}
        {sub && <span className="toggle-sub">{sub}</span>}
      </span>
    </label>
  );
}

export function NumberField({
  label,
  value,
  min,
  max,
  step = 1,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="field">
      <label className="field-label">
        <span>{label}</span>
        {unit && <span className="field-value">{unit}</span>}
      </label>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        aria-label={label}
      />
    </div>
  );
}

export function Card({
  title,
  sub,
  actions,
  children,
  className = '',
}: {
  title?: string;
  sub?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`card ${className}`}>
      {(title || actions) && (
        <div className="card-head">
          <div>
            {title && <div className="card-title">{title}</div>}
            {sub && <div className="card-sub">{sub}</div>}
          </div>
          {actions && <div className="card-actions">{actions}</div>}
        </div>
      )}
      {children}
    </div>
  );
}
