/**
 * The assumptions registry.
 *
 * Every number the simulation leans on lives here, is exposed in the in-app
 * Assumptions panel, and carries its own documentation string and plausible
 * range. Defaults are chosen to sit inside ranges a distribution planner would
 * recognise (EPRI / LBNL / NREL ResStock-class values, IEEE 1547 settings).
 */

export interface AssumptionMeta {
  key: string;
  group: AssumptionGroup;
  label: string;
  unit: string;
  min: number;
  max: number;
  step: number;
  /** Why this number is what it is, shown as help text in the UI. */
  note: string;
}

export type AssumptionGroup =
  | 'Customer & base load'
  | 'HVAC'
  | 'Electric vehicles'
  | 'Solar PV & inverters'
  | 'Battery storage'
  | 'Water heating & pools'
  | 'Behaviour & response'
  | 'Grid & feeder';

export interface Assumptions {
  // ---- Customer & base load -------------------------------------------------
  resNonHvacAnnualKwh: number;
  resDiversitySigma: number;
  smallComAvgKw: number;
  ciAvgKw: number;
  baseNoisePct: number;

  // ---- HVAC -----------------------------------------------------------------
  hvacSaturationRes: number;
  hvacThermalResistance: number; // degC per kW_thermal
  hvacThermalCapacitance: number; // kWh_thermal per degC
  hvacCop: number;
  hvacSetpointCoolC: number;
  hvacSetpointHeatC: number;
  hvacDeadbandC: number;
  hvacOversizeFactor: number;

  // ---- Electric vehicles ----------------------------------------------------
  evAdoption: number;
  evBatteryKwh: number;
  evEfficiencyKwhPerMile: number;
  evDailyMilesMedian: number;
  evArrivalHour: number;
  evArrivalSigma: number;
  evDepartureHour: number;
  evDepartureSigma: number;
  evL2PowerKw: number;
  evTargetSoc: number;
  evManagedSpreadHours: number;
  v2gShareOfManaged: number;
  v2gFloorSoc: number;

  // ---- Solar PV & inverters -------------------------------------------------
  pvAdoption: number;
  pvDcKw: number;
  pvDcAcRatio: number;
  pvTempCoeff: number;
  pvSystemLosses: number;
  vvV1: number;
  vvV2: number;
  vvV3: number;
  vvV4: number;
  vvQMaxPct: number;
  vwStartPu: number;
  vwEndPu: number;
  vwFloorPct: number;
  fwDeadbandHz: number;
  fwDroopPct: number;
  fixedPf: number;
  legacyUvTripPu: number;
  legacyOvTripPu: number;
  modernUvTripPu: number;
  modernOvTripPu: number;
  reconnectDelayMin: number;

  // ---- Battery storage ------------------------------------------------------
  batteryAdoption: number;
  batteryUsableKwh: number;
  batteryPowerKw: number;
  batteryRoundTripEff: number;
  batteryReserveSoc: number;

  // ---- Water heating & pools ------------------------------------------------
  waterHeaterSaturation: number;
  waterHeaterElementKw: number;
  waterHeaterTankLitres: number;
  waterHeaterSetpointC: number;
  waterHeaterDailyLitres: number;
  poolPumpSaturation: number;
  poolPumpKw: number;
  poolPumpRunHours: number;

  // ---- Behaviour & response -------------------------------------------------
  elasticityRes: number;
  elasticityCom: number;
  elasticityCi: number;
  shiftedEnergyShare: number;
  reboundDecayHours: number;
  drEnrollment: number;
  drOverrideProb: number;
  drSetpointOffsetC: number;
  vppEnrollment: number;
  vppCompliance: number;
  vppTelemetryLagMin: number;
  priceAlertShare: number;
  precoolLeadHours: number;
  responseDelayMaxMin: number;

  // ---- Grid & feeder --------------------------------------------------------
  customersPerFeeder: number;
  feederRatingMva: number;
  feederBaselineLoadingPct: number;
  substationVoltagePu: number;
  dvdpSensitivity: number;
  dvdqSensitivity: number;
  regulatorBandLowPu: number;
  regulatorBandHighPu: number;
  regulatorDelaySteps: number;
  rampLimitPctPer15Min: number;
  powerFactorLoad: number;
}

export const ASSUMPTION_META: AssumptionMeta[] = [
  // Customer & base load
  {
    key: 'resNonHvacAnnualKwh',
    group: 'Customer & base load',
    label: 'Residential non-HVAC annual use',
    unit: 'kWh/yr',
    min: 2000,
    max: 12000,
    step: 100,
    note: 'Lighting, plug load, refrigeration, cooking, laundry. HVAC, EV, water heating and pool pumps are modelled explicitly on top of this, so this figure is deliberately below a whole-home bill.',
  },
  {
    key: 'resDiversitySigma',
    group: 'Customer & base load',
    label: 'Residential usage spread (lognormal σ)',
    unit: 'σ of ln(kWh)',
    min: 0,
    max: 1,
    step: 0.02,
    note: 'Spread of annual consumption across homes. σ≈0.45 reproduces the roughly 3:1 ratio between the 90th and 10th percentile home seen in AMI data.',
  },
  {
    key: 'smallComAvgKw',
    group: 'Customer & base load',
    label: 'Small commercial average demand',
    unit: 'kW',
    min: 1,
    max: 40,
    step: 0.5,
    note: 'Average non-HVAC demand for a small commercial account (retail, office suite, restaurant).',
  },
  {
    key: 'ciAvgKw',
    group: 'Customer & base load',
    label: 'C&I average demand',
    unit: 'kW',
    min: 10,
    max: 500,
    step: 5,
    note: 'Average demand for a commercial & industrial account on a distribution feeder. Larger customers are usually served at sub-transmission and are out of scope here.',
  },
  {
    key: 'baseNoisePct',
    group: 'Customer & base load',
    label: 'Interval noise on base load',
    unit: '%',
    min: 0,
    max: 60,
    step: 1,
    note: 'Per-interval random variation about each agent’s own shape. Diversifies away at the feeder level, which is what produces a realistic coincidence factor.',
  },

  // HVAC
  {
    key: 'hvacSaturationRes',
    group: 'HVAC',
    label: 'Central electric HVAC saturation',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of residential agents with central electric cooling/heat pump. The remainder have no modelled HVAC agent.',
  },
  {
    key: 'hvacThermalResistance',
    group: 'HVAC',
    label: 'Envelope thermal resistance R',
    unit: '°C/kW',
    min: 0.8,
    max: 5,
    step: 0.1,
    note: 'Equivalent thermal parameter (ETP) 1R1C envelope. R=2.2 °C/kW means a 1 kW thermal load holds a 2.2 °C indoor-outdoor difference — a typical post-1990 detached home.',
  },
  {
    key: 'hvacThermalCapacitance',
    group: 'HVAC',
    label: 'Thermal capacitance C',
    unit: 'kWh/°C',
    min: 0.3,
    max: 5,
    step: 0.1,
    note: 'Air plus interior mass. With R=2.2 this gives a time constant τ=RC≈2.9 h, in the 2–4 h band reported for single-family homes. τ sets how long a thermostat can be set back before comfort is lost.',
  },
  {
    key: 'hvacCop',
    group: 'HVAC',
    label: 'HVAC coefficient of performance',
    unit: 'W_th/W_e',
    min: 1.5,
    max: 6,
    step: 0.1,
    note: 'Cooling COP at rated conditions (SEER 14 ≈ COP 3.4). Heating COP is derated with outdoor temperature inside the model.',
  },
  {
    key: 'hvacSetpointCoolC',
    group: 'HVAC',
    label: 'Cooling setpoint (mean)',
    unit: '°C',
    min: 19,
    max: 28,
    step: 0.5,
    note: 'Population mean cooling setpoint; each agent draws its own with ±1 °C spread. 23 °C ≈ 73 °F.',
  },
  {
    key: 'hvacSetpointHeatC',
    group: 'HVAC',
    label: 'Heating setpoint (mean)',
    unit: '°C',
    min: 15,
    max: 25,
    step: 0.5,
    note: 'Population mean heating setpoint. 20.5 °C ≈ 69 °F.',
  },
  {
    key: 'hvacDeadbandC',
    group: 'HVAC',
    label: 'Thermostat deadband',
    unit: '°C',
    min: 0.2,
    max: 2,
    step: 0.1,
    note: 'Half-width of the thermostat hysteresis band. Narrow deadbands cycle faster and re-synchronise more sharply after a demand response event.',
  },
  {
    key: 'hvacOversizeFactor',
    group: 'HVAC',
    label: 'Equipment oversize factor',
    unit: '×',
    min: 1,
    max: 2,
    step: 0.05,
    note: 'Capacity relative to design-day load. Oversizing shortens recovery time after a setback but raises the instantaneous snapback peak.',
  },

  // EVs
  {
    key: 'evAdoption',
    group: 'Electric vehicles',
    label: 'EV adoption (share of homes)',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of residential agents with at least one home-charged EV. Scenario sliders move this between present day, 2030 and 2035 planning cases.',
  },
  {
    key: 'evBatteryKwh',
    group: 'Electric vehicles',
    label: 'EV usable battery (mean)',
    unit: 'kWh',
    min: 20,
    max: 140,
    step: 1,
    note: 'Fleet-average usable pack size. Agents draw individually with ±18 kWh spread.',
  },
  {
    key: 'evEfficiencyKwhPerMile',
    group: 'Electric vehicles',
    label: 'EV efficiency',
    unit: 'kWh/mi',
    min: 0.2,
    max: 0.6,
    step: 0.01,
    note: 'Wall-to-wheel energy per mile including charging losses. 0.31 kWh/mi is a light-duty fleet average across sedans and crossovers.',
  },
  {
    key: 'evDailyMilesMedian',
    group: 'Electric vehicles',
    label: 'Daily driving (median)',
    unit: 'miles',
    min: 5,
    max: 80,
    step: 1,
    note: 'Median daily vehicle miles travelled; drawn lognormally so a minority of long-distance days drive the tail of the charging load.',
  },
  {
    key: 'evArrivalHour',
    group: 'Electric vehicles',
    label: 'Home arrival time (mean)',
    unit: 'hour',
    min: 12,
    max: 23,
    step: 0.25,
    note: 'Mean plug-in time for commuters. Together with the arrival spread this sets how sharply unmanaged charging piles onto the evening peak.',
  },
  {
    key: 'evArrivalSigma',
    group: 'Electric vehicles',
    label: 'Home arrival spread',
    unit: 'hours',
    min: 0.1,
    max: 4,
    step: 0.1,
    note: 'Standard deviation of arrival time. Small values concentrate unmanaged charging; this is the single biggest driver of EV coincidence.',
  },
  {
    key: 'evDepartureHour',
    group: 'Electric vehicles',
    label: 'Departure time (mean)',
    unit: 'hour',
    min: 3,
    max: 12,
    step: 0.25,
    note: 'Mean unplug time. Managed charging must deliver the required energy before this.',
  },
  {
    key: 'evDepartureSigma',
    group: 'Electric vehicles',
    label: 'Departure spread',
    unit: 'hours',
    min: 0.1,
    max: 4,
    step: 0.1,
    note: 'Standard deviation of departure time.',
  },
  {
    key: 'evL2PowerKw',
    group: 'Electric vehicles',
    label: 'Level 2 charger power (typical)',
    unit: 'kW',
    min: 3.3,
    max: 19.2,
    step: 0.1,
    note: 'Most residential L2 equipment is 7.2–11.5 kW (30–48 A at 240 V). A minority of agents are assigned 1.4 kW Level 1 or 11.5 kW instead.',
  },
  {
    key: 'evTargetSoc',
    group: 'Electric vehicles',
    label: 'Target state of charge',
    unit: 'fraction',
    min: 0.5,
    max: 1,
    step: 0.01,
    note: 'State of charge the driver expects by departure.',
  },
  {
    key: 'evManagedSpreadHours',
    group: 'Electric vehicles',
    label: 'Managed-charging randomisation window',
    unit: 'hours',
    min: 0,
    max: 8,
    step: 0.25,
    note: 'How widely an aggregator randomises start times inside the least-cost window. Setting this to zero reproduces the failure mode where price-optimal smart charging simply builds a new synchronised peak.',
  },
  {
    key: 'v2gShareOfManaged',
    group: 'Electric vehicles',
    label: 'V2G-capable share',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of managed vehicles able to export. Only active when the scenario selects a V2G charging mode.',
  },
  {
    key: 'v2gFloorSoc',
    group: 'Electric vehicles',
    label: 'V2G discharge floor',
    unit: 'fraction',
    min: 0.1,
    max: 0.8,
    step: 0.01,
    note: 'State of charge below which a V2G vehicle refuses to export, protecting the driver’s mobility need.',
  },

  // PV & inverters
  {
    key: 'pvAdoption',
    group: 'Solar PV & inverters',
    label: 'Rooftop PV adoption',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of residential agents with rooftop PV.',
  },
  {
    key: 'pvDcKw',
    group: 'Solar PV & inverters',
    label: 'PV array size (mean)',
    unit: 'kW-dc',
    min: 2,
    max: 20,
    step: 0.5,
    note: 'Mean residential array nameplate. Agents also draw an azimuth offset, which broadens the aggregate generation shape.',
  },
  {
    key: 'pvDcAcRatio',
    group: 'Solar PV & inverters',
    label: 'DC/AC ratio (ILR)',
    unit: '×',
    min: 1,
    max: 1.6,
    step: 0.05,
    note: 'Inverter loading ratio. Values above 1.15 clip the midday peak, which flattens the top of the solar shape.',
  },
  {
    key: 'pvTempCoeff',
    group: 'Solar PV & inverters',
    label: 'Power temperature coefficient',
    unit: '%/°C',
    min: -0.6,
    max: 0,
    step: 0.01,
    note: 'Module power loss per °C of cell temperature above 25 °C. This is why a hot day yields less solar than a mild sunny day.',
  },
  {
    key: 'pvSystemLosses',
    group: 'Solar PV & inverters',
    label: 'System losses (soiling, wiring, inverter)',
    unit: 'fraction',
    min: 0,
    max: 0.3,
    step: 0.01,
    note: 'Aggregate derate applied to DC output before inverter clipping.',
  },
  {
    key: 'vvV1',
    group: 'Solar PV & inverters',
    label: 'Volt-var V1',
    unit: 'pu',
    min: 0.85,
    max: 1,
    step: 0.005,
    note: 'Voltage below which the inverter injects maximum reactive power. IEEE 1547-2018 Category B default is 0.92 pu.',
  },
  {
    key: 'vvV2',
    group: 'Solar PV & inverters',
    label: 'Volt-var V2',
    unit: 'pu',
    min: 0.9,
    max: 1.02,
    step: 0.005,
    note: 'Lower edge of the reactive-power deadband. Category B default 0.98 pu.',
  },
  {
    key: 'vvV3',
    group: 'Solar PV & inverters',
    label: 'Volt-var V3',
    unit: 'pu',
    min: 0.98,
    max: 1.1,
    step: 0.005,
    note: 'Upper edge of the reactive-power deadband. Category B default 1.02 pu.',
  },
  {
    key: 'vvV4',
    group: 'Solar PV & inverters',
    label: 'Volt-var V4',
    unit: 'pu',
    min: 1,
    max: 1.15,
    step: 0.005,
    note: 'Voltage above which the inverter absorbs maximum reactive power. Category B default 1.08 pu.',
  },
  {
    key: 'vvQMaxPct',
    group: 'Solar PV & inverters',
    label: 'Volt-var maximum reactive power',
    unit: '% of rated VA',
    min: 0,
    max: 60,
    step: 1,
    note: 'Reactive capability at the curve endpoints. 44 % of nameplate is the IEEE 1547-2018 Category B requirement.',
  },
  {
    key: 'vwStartPu',
    group: 'Solar PV & inverters',
    label: 'Volt-watt curtailment start',
    unit: 'pu',
    min: 1,
    max: 1.1,
    step: 0.005,
    note: 'Voltage at which active-power curtailment begins. Default 1.06 pu.',
  },
  {
    key: 'vwEndPu',
    group: 'Solar PV & inverters',
    label: 'Volt-watt curtailment end',
    unit: 'pu',
    min: 1.02,
    max: 1.15,
    step: 0.005,
    note: 'Voltage at which curtailment reaches its floor. Default 1.10 pu.',
  },
  {
    key: 'vwFloorPct',
    group: 'Solar PV & inverters',
    label: 'Volt-watt output floor',
    unit: '% of available',
    min: 0,
    max: 50,
    step: 1,
    note: 'Minimum output the volt-watt function will curtail down to.',
  },
  {
    key: 'fwDeadbandHz',
    group: 'Solar PV & inverters',
    label: 'Frequency-watt deadband',
    unit: 'Hz',
    min: 0,
    max: 0.2,
    step: 0.001,
    note: 'Over-frequency deadband above nominal before active power is reduced. IEEE 1547-2018 default is 0.036 Hz.',
  },
  {
    key: 'fwDroopPct',
    group: 'Solar PV & inverters',
    label: 'Frequency-watt droop',
    unit: '%',
    min: 1,
    max: 10,
    step: 0.1,
    note: 'Droop constant for over-frequency power reduction. 5 % is the 1547-2018 default.',
  },
  {
    key: 'fixedPf',
    group: 'Solar PV & inverters',
    label: 'Fixed power factor setting',
    unit: 'pf',
    min: 0.8,
    max: 1,
    step: 0.01,
    note: 'Used only when the inverter control mode is fixed power factor. 0.95 absorbing is a common utility requirement on high-penetration feeders.',
  },
  {
    key: 'legacyUvTripPu',
    group: 'Solar PV & inverters',
    label: 'Legacy undervoltage trip',
    unit: 'pu',
    min: 0.7,
    max: 0.95,
    step: 0.005,
    note: 'IEEE 1547-2003 inverters trip essentially instantaneously below about 0.88 pu. This is the setting that turns a voltage sag into a mass loss of distributed generation.',
  },
  {
    key: 'legacyOvTripPu',
    group: 'Solar PV & inverters',
    label: 'Legacy overvoltage trip',
    unit: 'pu',
    min: 1.05,
    max: 1.25,
    step: 0.005,
    note: 'IEEE 1547-2003 overvoltage trip threshold.',
  },
  {
    key: 'modernUvTripPu',
    group: 'Solar PV & inverters',
    label: 'Modern undervoltage trip',
    unit: 'pu',
    min: 0.3,
    max: 0.8,
    step: 0.005,
    note: 'IEEE 1547-2018 Category II/III inverters must ride through down to about 0.65 pu for seconds at a time, tripping only on deeper or longer excursions.',
  },
  {
    key: 'modernOvTripPu',
    group: 'Solar PV & inverters',
    label: 'Modern overvoltage trip',
    unit: 'pu',
    min: 1.05,
    max: 1.3,
    step: 0.005,
    note: 'IEEE 1547-2018 overvoltage trip threshold.',
  },
  {
    key: 'reconnectDelayMin',
    group: 'Solar PV & inverters',
    label: 'Reconnect delay after trip',
    unit: 'minutes',
    min: 0,
    max: 60,
    step: 1,
    note: 'Mandatory observation period before a tripped inverter reconnects, followed by a ramp. Five minutes is the 1547 default and is why a momentary sag costs many minutes of generation.',
  },

  // Battery
  {
    key: 'batteryAdoption',
    group: 'Battery storage',
    label: 'Behind-the-meter battery adoption',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of residential agents with a behind-the-meter battery. Attachment to PV is modelled: battery owners are far more likely to also own solar.',
  },
  {
    key: 'batteryUsableKwh',
    group: 'Battery storage',
    label: 'Usable energy (mean)',
    unit: 'kWh',
    min: 5,
    max: 40,
    step: 0.5,
    note: 'Mean usable capacity of a residential pack.',
  },
  {
    key: 'batteryPowerKw',
    group: 'Battery storage',
    label: 'Continuous power rating (mean)',
    unit: 'kW',
    min: 2,
    max: 15,
    step: 0.1,
    note: 'Continuous inverter rating. Typical residential systems sit near a 2.5-hour energy-to-power ratio.',
  },
  {
    key: 'batteryRoundTripEff',
    group: 'Battery storage',
    label: 'Round-trip efficiency',
    unit: 'fraction',
    min: 0.7,
    max: 0.98,
    step: 0.01,
    note: 'AC-to-AC round-trip efficiency, split evenly between charge and discharge legs.',
  },
  {
    key: 'batteryReserveSoc',
    group: 'Battery storage',
    label: 'Backup reserve',
    unit: 'fraction',
    min: 0,
    max: 0.8,
    step: 0.01,
    note: 'State of charge withheld for outage backup. Reserve directly reduces the capacity a VPP can actually call on — a common gap between nameplate and dispatchable MW.',
  },

  // Water heating & pools
  {
    key: 'waterHeaterSaturation',
    group: 'Water heating & pools',
    label: 'Electric water heater saturation',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of residential agents with electric resistance storage water heating — the classic deferrable load.',
  },
  {
    key: 'waterHeaterElementKw',
    group: 'Water heating & pools',
    label: 'Element rating',
    unit: 'kW',
    min: 2,
    max: 6,
    step: 0.1,
    note: 'Upper element rating of a residential storage tank.',
  },
  {
    key: 'waterHeaterTankLitres',
    group: 'Water heating & pools',
    label: 'Tank volume',
    unit: 'litres',
    min: 100,
    max: 400,
    step: 10,
    note: 'Storage volume. Tank volume is the thermal buffer that determines how long the water heater can be shed without a cold-water complaint.',
  },
  {
    key: 'waterHeaterSetpointC',
    group: 'Water heating & pools',
    label: 'Tank setpoint',
    unit: '°C',
    min: 43,
    max: 60,
    step: 0.5,
    note: 'Thermostat setpoint. 51.7 °C is 125 °F.',
  },
  {
    key: 'waterHeaterDailyLitres',
    group: 'Water heating & pools',
    label: 'Daily hot water draw',
    unit: 'litres/day',
    min: 50,
    max: 500,
    step: 5,
    note: 'Household daily hot water use, distributed across a morning and evening draw profile.',
  },
  {
    key: 'poolPumpSaturation',
    group: 'Water heating & pools',
    label: 'Pool pump saturation',
    unit: 'fraction',
    min: 0,
    max: 0.6,
    step: 0.01,
    note: 'Share of residential agents with a pool pump. Highly climate-dependent — near zero in northern service territories.',
  },
  {
    key: 'poolPumpKw',
    group: 'Water heating & pools',
    label: 'Pool pump power',
    unit: 'kW',
    min: 0.3,
    max: 3,
    step: 0.1,
    note: 'Single-speed pump demand. Variable-speed pumps run lower but longer.',
  },
  {
    key: 'poolPumpRunHours',
    group: 'Water heating & pools',
    label: 'Pool pump daily runtime',
    unit: 'hours',
    min: 2,
    max: 14,
    step: 0.5,
    note: 'Daily filtration runtime. Fully shiftable, which makes pool pumps one of the cheapest sources of load flexibility.',
  },

  // Behaviour
  {
    key: 'elasticityRes',
    group: 'Behaviour & response',
    label: 'Residential price elasticity',
    unit: 'ε',
    min: -0.5,
    max: 0,
    step: 0.005,
    note: 'Short-run own-price elasticity of substitution for discretionary load. Residential values from dynamic pricing pilots cluster between −0.03 and −0.13; enabling technology pushes the magnitude up.',
  },
  {
    key: 'elasticityCom',
    group: 'Behaviour & response',
    label: 'Small commercial elasticity',
    unit: 'ε',
    min: -0.5,
    max: 0,
    step: 0.005,
    note: 'Small commercial customers respond less than residential because less of their load is discretionary during business hours.',
  },
  {
    key: 'elasticityCi',
    group: 'Behaviour & response',
    label: 'C&I elasticity',
    unit: 'ε',
    min: -0.5,
    max: 0,
    step: 0.005,
    note: 'Process-driven load responds weakly to price except where a specific curtailment contract exists.',
  },
  {
    key: 'shiftedEnergyShare',
    group: 'Behaviour & response',
    label: 'Share of avoided energy that is shifted',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.05,
    note: 'How much of the load a customer avoids during a high-price period comes back later rather than being conserved outright. This is the single most important parameter for whether a rate design creates a secondary peak.',
  },
  {
    key: 'reboundDecayHours',
    group: 'Behaviour & response',
    label: 'Rebound decay time',
    unit: 'hours',
    min: 0.5,
    max: 8,
    step: 0.25,
    note: 'Time constant over which shifted energy is repaid after the price or event window ends. Short decay times concentrate the snapback.',
  },
  {
    key: 'drEnrollment',
    group: 'Behaviour & response',
    label: 'DR programme enrollment',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of eligible customers enrolled in direct load control. Note that enrolled ≠ responding: override behaviour is applied on top of this.',
  },
  {
    key: 'drOverrideProb',
    group: 'Behaviour & response',
    label: 'Per-event override probability',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Probability an enrolled customer opts out of any given event. Override rates rise with event length, temperature and event fatigue over a season.',
  },
  {
    key: 'drSetpointOffsetC',
    group: 'Behaviour & response',
    label: 'DR thermostat setpoint offset',
    unit: '°C',
    min: 0,
    max: 6,
    step: 0.5,
    note: 'Setpoint adjustment commanded during an event. 2 °C ≈ 3.6 °F. Larger offsets yield more shed but drive both overrides and snapback.',
  },
  {
    key: 'vppEnrollment',
    group: 'Behaviour & response',
    label: 'VPP enrollment (of DER owners)',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of battery and managed-EV owners under aggregator control.',
  },
  {
    key: 'vppCompliance',
    group: 'Behaviour & response',
    label: 'VPP dispatch compliance',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Fraction of the commanded dispatch actually delivered, net of communications failures, devices already at their limits and customers who have opted out. Realised VPP performance is routinely well below nameplate.',
  },
  {
    key: 'vppTelemetryLagMin',
    group: 'Behaviour & response',
    label: 'VPP telemetry & control lag',
    unit: 'minutes',
    min: 0,
    max: 60,
    step: 5,
    note: 'Delay between the grid condition an aggregator observes and the dispatch it delivers. Lag makes a VPP chase the peak instead of shaving it.',
  },
  {
    key: 'priceAlertShare',
    group: 'Behaviour & response',
    label: 'App-based price alert subscribers',
    unit: 'fraction',
    min: 0,
    max: 1,
    step: 0.01,
    note: 'Share of customers receiving a push notification ahead of a critical peak event. Because everyone gets the same alert at the same moment, this is a source of *synchronised* behaviour — a herd effect rather than a diversified one.',
  },
  {
    key: 'precoolLeadHours',
    group: 'Behaviour & response',
    label: 'Pre-cooling lead time',
    unit: 'hours',
    min: 0,
    max: 6,
    step: 0.25,
    note: 'How far ahead of an announced event alerted customers pre-cool. Pre-cooling reduces event-hour load but adds a coincident pre-event bump.',
  },
  {
    key: 'responseDelayMaxMin',
    group: 'Behaviour & response',
    label: 'Maximum behavioural response delay',
    unit: 'minutes',
    min: 0,
    max: 120,
    step: 5,
    note: 'Upper bound on the per-agent delay between a signal and the customer acting on it. Delay diversity is what smooths an otherwise instantaneous step change.',
  },

  // Grid
  {
    key: 'customersPerFeeder',
    group: 'Grid & feeder',
    label: 'Customers per feeder',
    unit: 'count',
    min: 100,
    max: 3000,
    step: 50,
    note: 'Service points per distribution feeder. 800–1,500 is typical for a 12.47 kV suburban residential feeder.',
  },
  {
    key: 'feederRatingMva',
    group: 'Grid & feeder',
    label: 'Feeder thermal rating',
    unit: 'MVA',
    min: 2,
    max: 30,
    step: 0.5,
    note: 'Normal-condition thermal rating. A 12.47 kV feeder on 336 ACSR is roughly 10–12 MVA.',
  },
  {
    key: 'feederBaselineLoadingPct',
    group: 'Grid & feeder',
    label: 'Non-modelled feeder load',
    unit: '% of rating',
    min: 0,
    max: 60,
    step: 1,
    note: 'Load on the feeder that is not represented by the agent population — street lighting, unmodelled accounts, and the share of the feeder outside the study area. Added as a flat block so feeder loading percentages land in a realistic band.',
  },
  {
    key: 'substationVoltagePu',
    group: 'Grid & feeder',
    label: 'Substation bus voltage',
    unit: 'pu',
    min: 0.98,
    max: 1.06,
    step: 0.005,
    note: 'Regulated voltage at the substation low side before line drop. 1.035 pu ≈ 124 V on a 120 V base.',
  },
  {
    key: 'dvdpSensitivity',
    group: 'Grid & feeder',
    label: 'Voltage sensitivity to real power',
    unit: 'pu per pu of rating',
    min: 0.01,
    max: 0.15,
    step: 0.005,
    note: 'dV/dP at the representative end-of-feeder node. 0.045 means loading the feeder to its rating drops the far node about 4.5 %. This is a linearised stand-in for a power flow, not a replacement for one.',
  },
  {
    key: 'dvdqSensitivity',
    group: 'Grid & feeder',
    label: 'Voltage sensitivity to reactive power',
    unit: 'pu per pu of rating',
    min: 0.005,
    max: 0.12,
    step: 0.005,
    note: 'dV/dQ at the representative node. Lower than dV/dP because distribution circuits have X/R below 1, which is exactly why volt-var control is a limited lever on a heavily loaded feeder.',
  },
  {
    key: 'regulatorBandLowPu',
    group: 'Grid & feeder',
    label: 'Regulator bandwidth — low edge',
    unit: 'pu',
    min: 0.94,
    max: 1,
    step: 0.005,
    note: 'Lower edge of the voltage regulator target band at the controlled point.',
  },
  {
    key: 'regulatorBandHighPu',
    group: 'Grid & feeder',
    label: 'Regulator bandwidth — high edge',
    unit: 'pu',
    min: 1,
    max: 1.06,
    step: 0.005,
    note: 'Upper edge of the regulator target band.',
  },
  {
    key: 'regulatorDelaySteps',
    group: 'Grid & feeder',
    label: 'Regulator time delay',
    unit: 'intervals',
    min: 0,
    max: 8,
    step: 1,
    note: 'Intentional delay before a tap change, in 15-minute intervals. Mechanical regulators are deliberately slow, so inverters act first and the regulator cleans up afterwards.',
  },
  {
    key: 'rampLimitPctPer15Min',
    group: 'Grid & feeder',
    label: 'Ramp flag threshold',
    unit: '% of rating / 15 min',
    min: 1,
    max: 30,
    step: 0.5,
    note: 'Interval-to-interval change at which a ramp is flagged. Steep ramps stress voltage regulation equipment and substation transformers even when no thermal limit is breached.',
  },
  {
    key: 'powerFactorLoad',
    group: 'Grid & feeder',
    label: 'Load power factor',
    unit: 'pf',
    min: 0.85,
    max: 1,
    step: 0.005,
    note: 'Displacement power factor of aggregate customer load, used to derive reactive demand for the voltage calculation.',
  },
];

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  resNonHvacAnnualKwh: 4800,
  resDiversitySigma: 0.45,
  smallComAvgKw: 6,
  ciAvgKw: 85,
  baseNoisePct: 18,

  hvacSaturationRes: 0.86,
  hvacThermalResistance: 2.2,
  hvacThermalCapacitance: 1.3,
  hvacCop: 3.4,
  hvacSetpointCoolC: 23,
  hvacSetpointHeatC: 20.5,
  hvacDeadbandC: 0.55,
  hvacOversizeFactor: 1.3,

  evAdoption: 0.08,
  evBatteryKwh: 72,
  evEfficiencyKwhPerMile: 0.31,
  evDailyMilesMedian: 28,
  evArrivalHour: 17.7,
  evArrivalSigma: 1.6,
  evDepartureHour: 7.4,
  evDepartureSigma: 1.1,
  evL2PowerKw: 7.4,
  evTargetSoc: 0.9,
  evManagedSpreadHours: 3,
  v2gShareOfManaged: 0.25,
  v2gFloorSoc: 0.4,

  pvAdoption: 0.14,
  pvDcKw: 7.5,
  pvDcAcRatio: 1.15,
  pvTempCoeff: -0.35,
  pvSystemLosses: 0.14,
  vvV1: 0.92,
  vvV2: 0.98,
  vvV3: 1.02,
  vvV4: 1.08,
  vvQMaxPct: 44,
  vwStartPu: 1.06,
  vwEndPu: 1.1,
  vwFloorPct: 20,
  fwDeadbandHz: 0.036,
  fwDroopPct: 5,
  fixedPf: 0.95,
  legacyUvTripPu: 0.88,
  legacyOvTripPu: 1.1,
  modernUvTripPu: 0.65,
  modernOvTripPu: 1.12,
  reconnectDelayMin: 5,

  batteryAdoption: 0.04,
  batteryUsableKwh: 13.5,
  batteryPowerKw: 5,
  batteryRoundTripEff: 0.9,
  batteryReserveSoc: 0.2,

  waterHeaterSaturation: 0.42,
  waterHeaterElementKw: 4.5,
  waterHeaterTankLitres: 190,
  waterHeaterSetpointC: 51.7,
  waterHeaterDailyLitres: 200,
  poolPumpSaturation: 0.12,
  poolPumpKw: 1.1,
  poolPumpRunHours: 6,

  elasticityRes: -0.09,
  elasticityCom: -0.06,
  elasticityCi: -0.04,
  shiftedEnergyShare: 0.6,
  reboundDecayHours: 2,
  drEnrollment: 0.35,
  drOverrideProb: 0.18,
  drSetpointOffsetC: 2,
  vppEnrollment: 0.6,
  vppCompliance: 0.75,
  vppTelemetryLagMin: 15,
  priceAlertShare: 0.3,
  precoolLeadHours: 2,
  responseDelayMaxMin: 30,

  customersPerFeeder: 1000,
  feederRatingMva: 10,
  feederBaselineLoadingPct: 12,
  substationVoltagePu: 1.035,
  dvdpSensitivity: 0.045,
  dvdqSensitivity: 0.03,
  regulatorBandLowPu: 0.975,
  regulatorBandHighPu: 1.025,
  regulatorDelaySteps: 2,
  rampLimitPctPer15Min: 8,
  powerFactorLoad: 0.97,
};

export const ASSUMPTION_GROUPS: AssumptionGroup[] = [
  'Customer & base load',
  'HVAC',
  'Electric vehicles',
  'Solar PV & inverters',
  'Battery storage',
  'Water heating & pools',
  'Behaviour & response',
  'Grid & feeder',
];
