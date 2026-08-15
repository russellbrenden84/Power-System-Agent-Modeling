/**
 * Preset scenarios.
 *
 * Each preset is a starting point a planner would recognise, and several of them
 * exist specifically to expose an emergent effect rather than to show a
 * mechanism working as advertised.
 */

import { makeBaseScenario, type ScenarioConfig } from './scenarioConfig.ts';

export interface Preset {
  key: string;
  name: string;
  blurb: string;
  /** What the preset is designed to reveal. */
  watchFor: string;
  build: () => ScenarioConfig;
}

/** DER adoption sets for the planning-horizon slider. */
export const ADOPTION_HORIZONS = {
  today: { evAdoption: 0.08, pvAdoption: 0.14, batteryAdoption: 0.04, label: 'Today' },
  y2030: { evAdoption: 0.32, pvAdoption: 0.28, batteryAdoption: 0.12, label: '2030' },
  y2035: { evAdoption: 0.58, pvAdoption: 0.42, batteryAdoption: 0.24, label: '2035' },
} as const;

export type HorizonKey = keyof typeof ADOPTION_HORIZONS;

export const PRESETS: Preset[] = [
  {
    key: 'baselineToday',
    name: 'Baseline today',
    blurb:
      'Present-day DER adoption, flat rate, no programmes. The reference case every other scenario is measured against.',
    watchFor:
      'A single evening peak driven by air conditioning coincidence, and a load factor in the low 0.6s.',
    build: () =>
      makeBaseScenario({
        id: 'baselineToday',
        name: 'Baseline today',
        priceResponseEnabled: false,
        evChargeMode: 'unmanaged',
        assumptionOverrides: { ...ADOPTION_HORIZONS.today },
      }),
  },
  {
    key: 'highEvUnmanaged',
    name: 'High EV, unmanaged',
    blurb:
      '2035 EV adoption with no charging control at all. Every vehicle starts charging the moment it gets home.',
    watchFor:
      'EV load stacking directly on top of the air-conditioning peak, and the steepest evening ramp of any scenario.',
    build: () =>
      makeBaseScenario({
        id: 'highEvUnmanaged',
        name: 'High EV, unmanaged',
        priceResponseEnabled: false,
        evChargeMode: 'unmanaged',
        assumptionOverrides: { ...ADOPTION_HORIZONS.y2035 },
      }),
  },
  {
    key: 'touTimerPeak',
    name: 'TOU rate — timer peak',
    blurb:
      'Same 2035 EV fleet, now on a time-of-use rate. Customers set their chargers to start when off-peak begins at 21:00.',
    watchFor:
      'The evening peak falls and a new, sharper one appears at the off-peak boundary. This is the emergent failure mode of a well-intentioned rate design.',
    build: () =>
      makeBaseScenario({
        id: 'touTimerPeak',
        name: 'TOU rate — timer peak',
        priceResponseEnabled: true,
        evChargeMode: 'unmanaged',
        rate: {
          ...makeBaseScenario().rate,
          design: 'tou',
          onPeakStart: 16,
          onPeakEnd: 21,
          offPeakStart: 21,
        },
        uncoordinated: {
          evTimerResponse: true,
          priceAlertHerding: true,
          weatherDrivenCoincidence: true,
        },
        assumptionOverrides: { ...ADOPTION_HORIZONS.y2035, evManagedSpreadHours: 0 },
      }),
  },
  {
    key: 'highEvManaged',
    name: 'High EV, managed charging',
    blurb:
      'The same fleet under aggregator-scheduled charging, with start times randomised across the overnight window.',
    watchFor:
      'The evening peak is unchanged from baseline and the overnight valley fills smoothly — no secondary spike, because the randomisation window breaks the synchronisation.',
    build: () =>
      makeBaseScenario({
        id: 'highEvManaged',
        name: 'High EV, managed charging',
        priceResponseEnabled: true,
        evChargeMode: 'managed',
        rate: { ...makeBaseScenario().rate, design: 'tou' },
        assumptionOverrides: { ...ADOPTION_HORIZONS.y2035, evManagedSpreadHours: 4 },
      }),
  },
  {
    key: 'cppSnapback',
    name: 'CPP event with snapback',
    blurb:
      'A critical peak pricing event from 16:00 to 20:00 on a design day, combined with a direct load control event over the same window.',
    watchFor:
      'A deep, clean shed during the event — followed by a recovery peak that can exceed the load the event was called to avoid.',
    build: () =>
      makeBaseScenario({
        id: 'cppSnapback',
        name: 'CPP event with snapback',
        priceResponseEnabled: true,
        rate: {
          ...makeBaseScenario().rate,
          design: 'touCpp',
          cppEvent: { startHour: 16, durationHours: 4 },
        },
        dr: {
          enabled: true,
          event: { startHour: 16, durationHours: 4 },
          controlsHvac: true,
          controlsWaterHeater: true,
          controlsPoolPump: true,
        },
        evChargeMode: 'unmanaged',
        assumptionOverrides: {
          ...ADOPTION_HORIZONS.y2030,
          drEnrollment: 0.55,
          drSetpointOffsetC: 3,
          shiftedEnergyShare: 0.75,
          reboundDecayHours: 1.25,
        },
      }),
  },
  {
    key: 'legacyTrip',
    name: 'Voltage event — legacy inverter trip',
    blurb:
      'A transmission-side fault drags the feeder to 0.82 pu for three seconds at midday, with a fleet of IEEE 1547-2003 inverters on the circuit.',
    watchFor:
      'Distributed solar disconnects en masse, net load jumps by the lost generation, and the feeder is worse off after the disturbance than during it. Because the trip is a property of the installed fleet rather than a mechanism, the counterfactual trips too and the Δ reads zero — the comparison that matters is against the ride-through preset, in the Scenario comparison tab.',
    build: () =>
      makeBaseScenario({
        id: 'legacyTrip',
        name: 'Voltage event — legacy inverter trip',
        season: 'summerPeak',
        autonomousInverterEnabled: true,
        inverter: {
          profile: 'legacy2003',
          controlMode: 'unity',
          freqWattEnabled: false,
          excursionEnabled: true,
          excursion: { startHour: 13, durationHours: 0.25 },
          excursionDepthPu: 0.82,
          excursionFreqHz: 60,
          excursionDurationSec: 3,
        },
        evChargeMode: 'unmanaged',
        assumptionOverrides: { ...ADOPTION_HORIZONS.y2035, reconnectDelayMin: 15 },
      }),
  },
  {
    key: 'modernRideThrough',
    name: 'Voltage event — 1547-2018 ride-through',
    blurb:
      'The identical disturbance and the identical fleet, interconnected to IEEE 1547-2018 Category II ride-through requirements instead of the 2003 standard.',
    watchFor:
      'No trips, no step change in net load, and no lost generation. Overlay this against the legacy preset in the Scenario comparison tab — the gap between the two lines is the value of the interconnection standard, and nothing else differs.',
    build: () =>
      makeBaseScenario({
        id: 'modernRideThrough',
        name: 'Voltage event — 1547-2018 ride-through',
        season: 'summerPeak',
        autonomousInverterEnabled: true,
        inverter: {
          profile: 'ieee1547_2018',
          controlMode: 'voltVar',
          freqWattEnabled: true,
          excursionEnabled: true,
          excursion: { startHour: 13, durationHours: 0.25 },
          excursionDepthPu: 0.82,
          excursionFreqHz: 60,
          excursionDurationSec: 3,
        },
        evChargeMode: 'unmanaged',
        assumptionOverrides: { ...ADOPTION_HORIZONS.y2035, reconnectDelayMin: 15 },
      }),
  },
  {
    key: 'fullVpp',
    name: 'Full VPP orchestration',
    blurb:
      'Batteries and EVs under coordinated aggregator dispatch against a 2035 fleet, with volt-var support enabled on every inverter.',
    watchFor:
      'A genuine peak reduction, but well below the fleet nameplate — telemetry lag, partial compliance and backup reserve each take a slice.',
    build: () =>
      makeBaseScenario({
        id: 'fullVpp',
        name: 'Full VPP orchestration',
        priceResponseEnabled: true,
        rate: { ...makeBaseScenario().rate, design: 'tou' },
        evChargeMode: 'managed',
        batteryMode: 'vppDispatch',
        vpp: {
          enabled: true,
          event: { startHour: 16, durationHours: 5 },
          targetMw: 3,
          followFeederHeadroom: false,
          feederTargetPct: 85,
          includeBatteries: true,
          includeEvs: true,
        },
        autonomousInverterEnabled: true,
        inverter: {
          ...makeBaseScenario().inverter,
          profile: 'ieee1547_2018',
          controlMode: 'voltVar',
        },
        assumptionOverrides: {
          ...ADOPTION_HORIZONS.y2035,
          vppEnrollment: 0.7,
          vppCompliance: 0.75,
        },
      }),
  },
];

export function presetByKey(key: string): Preset | undefined {
  return PRESETS.find((p) => p.key === key);
}
