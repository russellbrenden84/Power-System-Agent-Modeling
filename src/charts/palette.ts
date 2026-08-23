/**
 * Chart colour assignment.
 *
 * Slots are fixed and never cycled: a series keeps its hue when other series are
 * filtered out, and the stacking order is also the adjacency order the palette
 * was validated against (worst adjacent CVD ΔE 8.4 on the #151a21 surface).
 *
 * Scenario overlays are capped at three coloured series. That is not a UI
 * preference — with all pairs in play (overlaid lines cross, so every pair is
 * adjacent) a fourth hue fails both the CVD and the normal-vision separation
 * floors. The baseline is drawn in muted ink instead, as a reference rather than
 * a peer series.
 */

import type { EquipmentKind } from '../sim/types.ts';

export const SERIES_SLOTS = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
  'var(--series-6)',
  'var(--series-7)',
] as const;

/** Maximum number of coloured scenarios that can be overlaid at once. */
export const MAX_COMPARE_SERIES = 3;

export const EQUIPMENT_COLOR: Record<EquipmentKind, string> = {
  base: 'var(--series-1)',
  hvac: 'var(--series-2)',
  ev: 'var(--series-3)',
  waterHeater: 'var(--series-4)',
  poolPump: 'var(--series-5)',
  battery: 'var(--series-6)',
  pv: 'var(--series-7)',
};

export const EQUIPMENT_LABEL: Record<EquipmentKind, string> = {
  base: 'Base load',
  hvac: 'HVAC',
  ev: 'EV charging',
  waterHeater: 'Water heating',
  poolPump: 'Pool pumps',
  battery: 'Battery',
  pv: 'Solar PV',
};

export const STATUS_COLOR = {
  good: 'var(--good)',
  warning: 'var(--warning)',
  serious: 'var(--serious)',
  critical: 'var(--critical)',
  neutral: 'var(--text-muted)',
} as const;

export type StatusTone = keyof typeof STATUS_COLOR;
