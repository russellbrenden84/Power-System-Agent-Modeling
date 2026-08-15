/** Shared type vocabulary for the simulator. */

export type CustomerClass = 'res' | 'smallCom' | 'ci';

export type Season = 'summerPeak' | 'summerMild' | 'shoulder' | 'winterPeak';
export type DayType = 'weekday' | 'weekend';
export type SkyCondition = 'clear' | 'partly' | 'overcast';

export type RateDesign = 'flat' | 'tou' | 'touCpp' | 'rtp';

export type EvChargeMode = 'unmanaged' | 'touTimer' | 'managed' | 'v2g';
export type BatteryMode =
  | 'backupOnly'
  | 'selfConsumption'
  | 'touArbitrage'
  | 'vppDispatch';

/** Inverter interconnection standard — governs trip/ride-through behaviour. */
export type InverterProfile = 'legacy2003' | 'ieee1547_2018';

export type EquipmentKind =
  | 'base'
  | 'hvac'
  | 'ev'
  | 'waterHeater'
  | 'poolPump'
  | 'battery'
  | 'pv';

/** The seven series that make up the load stack, in fixed stacking order. */
export const STACK_ORDER: EquipmentKind[] = [
  'base',
  'hvac',
  'ev',
  'waterHeater',
  'poolPump',
  'battery',
  'pv',
];

export interface EventWindow {
  /** Hours from the start of the simulation horizon. */
  startHour: number;
  durationHours: number;
}

/** A single decision an inspected agent made, with the reason it made it. */
export interface DecisionNote {
  step: number;
  kind: EquipmentKind | 'customer';
  text: string;
}

export interface Violation {
  step: number;
  feederId: number;
  type: 'thermal' | 'overvoltage' | 'undervoltage' | 'ramp';
  severity: 'warning' | 'critical';
  value: number;
  limit: number;
}
