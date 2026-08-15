/** Scenario definition — everything a run needs besides the assumptions table. */

import type {
  BatteryMode,
  DayType,
  EvChargeMode,
  EventWindow,
  InverterProfile,
  RateDesign,
  Season,
  SkyCondition,
} from './types.ts';
import type { Assumptions } from './assumptions.ts';

export type InverterControlMode = 'unity' | 'fixedPf' | 'voltVar' | 'voltVarVoltWatt';

export interface RateConfig {
  design: RateDesign;
  flatCents: number;
  offPeakCents: number;
  onPeakCents: number;
  shoulderCents: number;
  cppCents: number;
  /** Hour of day the on-peak period starts / ends. */
  onPeakStart: number;
  onPeakEnd: number;
  /** Hour of day the super-off-peak (EV) period starts — the timer-peak trigger. */
  offPeakStart: number;
  cppEvent: EventWindow;
}

export interface DrConfig {
  enabled: boolean;
  event: EventWindow;
  controlsHvac: boolean;
  controlsWaterHeater: boolean;
  controlsPoolPump: boolean;
}

export interface VppConfig {
  enabled: boolean;
  event: EventWindow;
  /** Target MW of net reduction the aggregator is asked to deliver, system-wide. */
  targetMw: number;
  /** When true, aggregator instead shaves each feeder to a loading target. */
  followFeederHeadroom: boolean;
  feederTargetPct: number;
  includeBatteries: boolean;
  includeEvs: boolean;
}

export interface InverterConfig {
  profile: InverterProfile;
  controlMode: InverterControlMode;
  freqWattEnabled: boolean;
  /** Optional voltage/frequency excursion that stresses ride-through settings. */
  excursionEnabled: boolean;
  excursion: EventWindow;
  /** Retained voltage during the excursion, per unit, at the feeder head. */
  excursionDepthPu: number;
  excursionFreqHz: number;
  excursionDurationSec: number;
}

export interface UncoordinatedConfig {
  /** Customers on a TOU rate set charging timers to the off-peak boundary. */
  evTimerResponse: boolean;
  /** App push notifications synchronise pre-event behaviour. */
  priceAlertHerding: boolean;
  /** Thermostat setpoints creep down together on hot days. */
  weatherDrivenCoincidence: boolean;
}

export interface ScenarioConfig {
  id: string;
  name: string;
  description: string;
  seed: number;

  // Population
  agentCount: number;
  classMix: { res: number; smallCom: number; ci: number };
  feederCount: number;

  // Environment
  season: Season;
  dayType: DayType;
  sky: SkyCondition;
  horizonDays: number;

  // Mechanisms (each independently toggleable)
  priceResponseEnabled: boolean;
  rate: RateConfig;
  dr: DrConfig;
  vpp: VppConfig;
  autonomousInverterEnabled: boolean;
  inverter: InverterConfig;
  uncoordinated: UncoordinatedConfig;

  // Equipment control posture
  evChargeMode: EvChargeMode;
  batteryMode: BatteryMode;

  /** Per-scenario overrides layered on top of the global assumptions table. */
  assumptionOverrides: Partial<Assumptions>;
}

export const DEFAULT_RATE: RateConfig = {
  design: 'flat',
  flatCents: 14,
  offPeakCents: 10,
  onPeakCents: 38,
  shoulderCents: 16,
  cppCents: 95,
  onPeakStart: 16,
  onPeakEnd: 21,
  offPeakStart: 21,
  cppEvent: { startHour: 16, durationHours: 4 },
};

export const DEFAULT_DR: DrConfig = {
  enabled: false,
  event: { startHour: 17, durationHours: 3 },
  controlsHvac: true,
  controlsWaterHeater: true,
  controlsPoolPump: true,
};

export const DEFAULT_VPP: VppConfig = {
  enabled: false,
  event: { startHour: 17, durationHours: 4 },
  targetMw: 2,
  followFeederHeadroom: false,
  feederTargetPct: 85,
  includeBatteries: true,
  includeEvs: true,
};

export const DEFAULT_INVERTER: InverterConfig = {
  profile: 'ieee1547_2018',
  controlMode: 'voltVar',
  freqWattEnabled: true,
  excursionEnabled: false,
  excursion: { startHour: 13, durationHours: 0.25 },
  excursionDepthPu: 0.82,
  excursionFreqHz: 60,
  excursionDurationSec: 3,
};

export const DEFAULT_UNCOORDINATED: UncoordinatedConfig = {
  evTimerResponse: true,
  priceAlertHerding: true,
  weatherDrivenCoincidence: true,
};

export function makeBaseScenario(overrides: Partial<ScenarioConfig> = {}): ScenarioConfig {
  return {
    id: 'scenario',
    name: 'Untitled scenario',
    description: '',
    seed: 20260815,
    agentCount: 2000,
    classMix: { res: 0.88, smallCom: 0.1, ci: 0.02 },
    feederCount: 2,
    season: 'summerPeak',
    dayType: 'weekday',
    sky: 'clear',
    horizonDays: 1,
    priceResponseEnabled: false,
    rate: { ...DEFAULT_RATE },
    dr: { ...DEFAULT_DR, event: { ...DEFAULT_DR.event } },
    vpp: { ...DEFAULT_VPP, event: { ...DEFAULT_VPP.event } },
    autonomousInverterEnabled: true,
    inverter: { ...DEFAULT_INVERTER, excursion: { ...DEFAULT_INVERTER.excursion } },
    uncoordinated: { ...DEFAULT_UNCOORDINATED },
    evChargeMode: 'unmanaged',
    batteryMode: 'selfConsumption',
    assumptionOverrides: {},
    ...overrides,
  };
}

/**
 * The counterfactual paired with every scenario run: identical population and
 * seed, but no orchestration and no autonomous inverter functions. Deltas are
 * always measured against this, so a reported "peak reduction" isolates the
 * effect of the mechanisms rather than mixing in population differences.
 */
export function toCounterfactual(s: ScenarioConfig): ScenarioConfig {
  return {
    ...s,
    id: s.id + '__cf',
    name: s.name + ' (counterfactual)',
    priceResponseEnabled: false,
    rate: { ...s.rate, design: 'flat' },
    dr: { ...s.dr, enabled: false },
    vpp: { ...s.vpp, enabled: false },
    autonomousInverterEnabled: false,
    inverter: {
      ...s.inverter,
      controlMode: 'unity',
      freqWattEnabled: false,
      excursionEnabled: s.inverter.excursionEnabled,
    },
    uncoordinated: {
      evTimerResponse: false,
      priceAlertHerding: false,
      weatherDrivenCoincidence: s.uncoordinated.weatherDrivenCoincidence,
    },
    evChargeMode: 'unmanaged',
    batteryMode: s.batteryMode === 'backupOnly' ? 'backupOnly' : 'selfConsumption',
  };
}
