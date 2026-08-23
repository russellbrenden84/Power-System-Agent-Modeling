/**
 * Scenario builder rail.
 *
 * The mechanism controls are split into two visually distinct groups —
 * orchestrated (someone dispatched it) and non-orchestrated (it happened on its
 * own). That split is the organising idea of the whole tool, so it is carried by
 * grouping, a rule and a label, never by colour alone.
 */

import { ADOPTION_HORIZONS, PRESETS, type HorizonKey } from '../sim/presets.ts';
import type { ScenarioConfig } from '../sim/scenarioConfig.ts';
import type {
  BatteryMode,
  DayType,
  EvChargeMode,
  RateDesign,
  Season,
  SkyCondition,
} from '../sim/types.ts';
import type { InverterControlMode } from '../sim/scenarioConfig.ts';
import type { InverterProfile } from '../sim/types.ts';
import { NumberField, Panel, Select, Slider, Toggle } from './controls.tsx';

interface Props {
  cfg: ScenarioConfig;
  onChange: (patch: Partial<ScenarioConfig>) => void;
  onPreset: (key: string) => void;
  activePreset: string | null;
}

const pctFmt = (v: number) => `${(v * 100).toFixed(0)} %`;

export function ScenarioBuilder({ cfg, onChange, onPreset, activePreset }: Props) {
  const ov = cfg.assumptionOverrides;

  const setOverride = (patch: Record<string, number>) =>
    onChange({ assumptionOverrides: { ...ov, ...patch } });

  const currentHorizon: HorizonKey | null = (() => {
    for (const [k, v] of Object.entries(ADOPTION_HORIZONS)) {
      if (ov.evAdoption === v.evAdoption && ov.pvAdoption === v.pvAdoption && ov.batteryAdoption === v.batteryAdoption) {
        return k as HorizonKey;
      }
    }
    return null;
  })();

  return (
    <div className="rail">
      <Panel title="Preset scenarios">
        <div className="chips">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              className="chip"
              aria-pressed={activePreset === p.key}
              onClick={() => onPreset(p.key)}
              title={p.blurb}
            >
              {p.name}
            </button>
          ))}
        </div>
        {activePreset && (
          <div className="field-note" style={{ marginTop: 4 }}>
            <strong style={{ color: 'var(--text-secondary)' }}>Watch for:</strong>{' '}
            {PRESETS.find((p) => p.key === activePreset)?.watchFor}
          </div>
        )}
      </Panel>

      <Panel title="Population & DER adoption">
        <NumberField
          label="Agent count"
          value={cfg.agentCount}
          min={200}
          max={5000}
          step={100}
          unit="customers"
          onChange={(v) => onChange({ agentCount: Math.round(Math.max(200, Math.min(5000, v))) })}
        />
        <NumberField
          label="Feeders"
          value={cfg.feederCount}
          min={1}
          max={8}
          onChange={(v) => onChange({ feederCount: Math.round(Math.max(1, Math.min(8, v))) })}
        />
        <Slider
          label="Residential share"
          value={cfg.classMix.res}
          min={0.4}
          max={1}
          step={0.01}
          format={pctFmt}
          note="Remainder is split between small commercial and C&I in a 5:1 ratio."
          onChange={(v) => {
            const rest = 1 - v;
            onChange({ classMix: { res: v, smallCom: rest * 0.833, ci: rest * 0.167 } });
          }}
        />

        <div className="field">
          <label className="field-label">
            <span>Planning horizon</span>
          </label>
          <div className="chips">
            {(Object.keys(ADOPTION_HORIZONS) as HorizonKey[]).map((k) => (
              <button
                key={k}
                className="chip"
                aria-pressed={currentHorizon === k}
                onClick={() => {
                  const h = ADOPTION_HORIZONS[k];
                  setOverride({
                    evAdoption: h.evAdoption,
                    pvAdoption: h.pvAdoption,
                    batteryAdoption: h.batteryAdoption,
                  });
                }}
              >
                {ADOPTION_HORIZONS[k].label}
              </button>
            ))}
          </div>
          <div className="field-note">
            Sets EV, rooftop solar and battery adoption together. Individual rates can still be
            tuned below.
          </div>
        </div>

        <Slider
          label="EV adoption"
          value={ov.evAdoption ?? 0.08}
          min={0}
          max={1}
          step={0.01}
          format={pctFmt}
          onChange={(v) => setOverride({ evAdoption: v })}
        />
        <Slider
          label="Rooftop solar adoption"
          value={ov.pvAdoption ?? 0.14}
          min={0}
          max={1}
          step={0.01}
          format={pctFmt}
          onChange={(v) => setOverride({ pvAdoption: v })}
        />
        <Slider
          label="Battery adoption"
          value={ov.batteryAdoption ?? 0.04}
          min={0}
          max={0.6}
          step={0.01}
          format={pctFmt}
          note="Battery ownership is conditioned on solar — solar owners are far more likely to add storage."
          onChange={(v) => setOverride({ batteryAdoption: v })}
        />
      </Panel>

      <Panel title="Weather & horizon">
        <Select<Season>
          label="Season / day"
          value={cfg.season}
          options={[
            { value: 'summerPeak', label: 'Summer design day — 41 °C' },
            { value: 'summerMild', label: 'Mild summer — 30 °C' },
            { value: 'shoulder', label: 'Shoulder season — 23 °C' },
            { value: 'winterPeak', label: 'Winter design day — −6 °C' },
          ]}
          onChange={(v) => onChange({ season: v })}
        />
        <Select<DayType>
          label="Day type"
          value={cfg.dayType}
          options={[
            { value: 'weekday', label: 'Weekday' },
            { value: 'weekend', label: 'Weekend' },
          ]}
          onChange={(v) => onChange({ dayType: v })}
        />
        <Select<SkyCondition>
          label="Sky condition"
          value={cfg.sky}
          options={[
            { value: 'clear', label: 'Clear' },
            { value: 'partly', label: 'Partly cloudy — variable' },
            { value: 'overcast', label: 'Overcast' },
          ]}
          note="Partly cloudy drives the solar variability that makes voltage regulation hard."
          onChange={(v) => onChange({ sky: v })}
        />
        <Select<string>
          label="Horizon"
          value={String(cfg.horizonDays)}
          options={[
            { value: '1', label: '24 hours' },
            { value: '2', label: '48 hours' },
            { value: '3', label: '72 hours' },
          ]}
          onChange={(v) => onChange({ horizonDays: Number(v) })}
        />
        <NumberField
          label="Random seed"
          value={cfg.seed}
          onChange={(v) => onChange({ seed: Math.round(v) })}
        />
      </Panel>

      <Panel title="Response mechanisms">
        <div className="mech-group">
          <div className="mech-group-label">Orchestrated</div>
          <div className="mech-group-blurb">
            Someone dispatched it — a rate, an event, an aggregator.
          </div>

          <Toggle
            label="Price signals"
            sub="Elastic response plus schedule shifting"
            checked={cfg.priceResponseEnabled}
            onChange={(v) => onChange({ priceResponseEnabled: v })}
          />
          {cfg.priceResponseEnabled && (
            <div className="sub-controls">
              <Select<RateDesign>
                label="Rate design"
                value={cfg.rate.design}
                options={[
                  { value: 'flat', label: 'Flat rate' },
                  { value: 'tou', label: 'Time-of-use' },
                  { value: 'touCpp', label: 'TOU + critical peak pricing' },
                  { value: 'rtp', label: 'Real-time pricing' },
                ]}
                onChange={(v) => onChange({ rate: { ...cfg.rate, design: v } })}
              />
              {cfg.rate.design !== 'flat' && cfg.rate.design !== 'rtp' && (
                <>
                  <Slider
                    label="On-peak window start"
                    value={cfg.rate.onPeakStart}
                    min={12}
                    max={20}
                    step={0.5}
                    unit=":00"
                    onChange={(v) => onChange({ rate: { ...cfg.rate, onPeakStart: v } })}
                  />
                  <Slider
                    label="On-peak window end"
                    value={cfg.rate.onPeakEnd}
                    min={17}
                    max={23}
                    step={0.5}
                    unit=":00"
                    onChange={(v) =>
                      onChange({ rate: { ...cfg.rate, onPeakEnd: v, offPeakStart: v } })
                    }
                  />
                  <Slider
                    label="On-peak price"
                    value={cfg.rate.onPeakCents}
                    min={10}
                    max={100}
                    step={1}
                    unit="¢/kWh"
                    onChange={(v) => onChange({ rate: { ...cfg.rate, onPeakCents: v } })}
                  />
                  <Slider
                    label="Off-peak price"
                    value={cfg.rate.offPeakCents}
                    min={2}
                    max={30}
                    step={1}
                    unit="¢/kWh"
                    onChange={(v) => onChange({ rate: { ...cfg.rate, offPeakCents: v } })}
                  />
                </>
              )}
              {cfg.rate.design === 'touCpp' && (
                <>
                  <Slider
                    label="CPP price"
                    value={cfg.rate.cppCents}
                    min={40}
                    max={200}
                    step={5}
                    unit="¢/kWh"
                    onChange={(v) => onChange({ rate: { ...cfg.rate, cppCents: v } })}
                  />
                  <Slider
                    label="CPP event start"
                    value={cfg.rate.cppEvent.startHour}
                    min={10}
                    max={21}
                    step={0.5}
                    unit=":00"
                    onChange={(v) =>
                      onChange({ rate: { ...cfg.rate, cppEvent: { ...cfg.rate.cppEvent, startHour: v } } })
                    }
                  />
                  <Slider
                    label="CPP event duration"
                    value={cfg.rate.cppEvent.durationHours}
                    min={1}
                    max={8}
                    step={0.5}
                    unit="h"
                    onChange={(v) =>
                      onChange({
                        rate: { ...cfg.rate, cppEvent: { ...cfg.rate.cppEvent, durationHours: v } },
                      })
                    }
                  />
                </>
              )}
            </div>
          )}

          <Toggle
            label="Direct load control event"
            sub="Utility-dispatched, with enrollment and overrides"
            checked={cfg.dr.enabled}
            onChange={(v) => onChange({ dr: { ...cfg.dr, enabled: v } })}
          />
          {cfg.dr.enabled && (
            <div className="sub-controls">
              <Slider
                label="Event start"
                value={cfg.dr.event.startHour}
                min={6}
                max={22}
                step={0.5}
                unit=":00"
                onChange={(v) => onChange({ dr: { ...cfg.dr, event: { ...cfg.dr.event, startHour: v } } })}
              />
              <Slider
                label="Event duration"
                value={cfg.dr.event.durationHours}
                min={0.5}
                max={8}
                step={0.5}
                unit="h"
                onChange={(v) =>
                  onChange({ dr: { ...cfg.dr, event: { ...cfg.dr.event, durationHours: v } } })
                }
              />
              <Slider
                label="Enrollment"
                value={ov.drEnrollment ?? 0.35}
                min={0}
                max={1}
                step={0.01}
                format={pctFmt}
                onChange={(v) => setOverride({ drEnrollment: v })}
              />
              <Slider
                label="Override probability"
                value={ov.drOverrideProb ?? 0.18}
                min={0}
                max={0.9}
                step={0.01}
                format={pctFmt}
                note="Applied per event, on top of enrollment. Enrolled is not the same as responding."
                onChange={(v) => setOverride({ drOverrideProb: v })}
              />
              <Slider
                label="Setpoint offset"
                value={ov.drSetpointOffsetC ?? 2}
                min={0.5}
                max={5}
                step={0.5}
                unit="°C"
                onChange={(v) => setOverride({ drSetpointOffsetC: v })}
              />
              <Toggle
                label="Control water heaters"
                checked={cfg.dr.controlsWaterHeater}
                onChange={(v) => onChange({ dr: { ...cfg.dr, controlsWaterHeater: v } })}
              />
              <Toggle
                label="Control pool pumps"
                checked={cfg.dr.controlsPoolPump}
                onChange={(v) => onChange({ dr: { ...cfg.dr, controlsPoolPump: v } })}
              />
            </div>
          )}

          <Toggle
            label="VPP / aggregator dispatch"
            sub="Coordinated battery and EV fleet control"
            checked={cfg.vpp.enabled}
            onChange={(v) =>
              onChange({
                vpp: { ...cfg.vpp, enabled: v },
                batteryMode: v ? 'vppDispatch' : cfg.batteryMode,
              })
            }
          />
          {cfg.vpp.enabled && (
            <div className="sub-controls">
              <Slider
                label="Dispatch target"
                value={cfg.vpp.targetMw}
                min={0.25}
                max={12}
                step={0.25}
                unit="MW"
                onChange={(v) => onChange({ vpp: { ...cfg.vpp, targetMw: v } })}
              />
              <Slider
                label="Dispatch start"
                value={cfg.vpp.event.startHour}
                min={6}
                max={22}
                step={0.5}
                unit=":00"
                onChange={(v) =>
                  onChange({ vpp: { ...cfg.vpp, event: { ...cfg.vpp.event, startHour: v } } })
                }
              />
              <Slider
                label="Dispatch duration"
                value={cfg.vpp.event.durationHours}
                min={0.5}
                max={10}
                step={0.5}
                unit="h"
                onChange={(v) =>
                  onChange({ vpp: { ...cfg.vpp, event: { ...cfg.vpp.event, durationHours: v } } })
                }
              />
              <Slider
                label="Enrollment (of DER owners)"
                value={ov.vppEnrollment ?? 0.6}
                min={0}
                max={1}
                step={0.01}
                format={pctFmt}
                onChange={(v) => setOverride({ vppEnrollment: v })}
              />
              <Slider
                label="Dispatch compliance"
                value={ov.vppCompliance ?? 0.75}
                min={0}
                max={1}
                step={0.01}
                format={pctFmt}
                onChange={(v) => setOverride({ vppCompliance: v })}
              />
              <Slider
                label="Telemetry lag"
                value={ov.vppTelemetryLagMin ?? 15}
                min={0}
                max={60}
                step={5}
                unit="min"
                note="Lag makes the aggregator chase the peak rather than shave it."
                onChange={(v) => setOverride({ vppTelemetryLagMin: v })}
              />
            </div>
          )}

          <Select<EvChargeMode>
            label="EV charging control"
            value={cfg.evChargeMode}
            options={[
              { value: 'unmanaged', label: 'Unmanaged — charge on arrival' },
              { value: 'touTimer', label: 'Customer timer at off-peak boundary' },
              { value: 'managed', label: 'Managed — aggregator scheduled' },
              { value: 'v2g', label: 'Managed + vehicle-to-grid export' },
            ]}
            onChange={(v) => onChange({ evChargeMode: v })}
          />
          {(cfg.evChargeMode === 'managed' || cfg.evChargeMode === 'v2g') && (
            <div className="sub-controls">
              <Slider
                label="Start-time randomisation"
                value={ov.evManagedSpreadHours ?? 3}
                min={0}
                max={8}
                step={0.25}
                unit="h"
                note="Set to zero to see price-optimal smart charging build its own synchronised peak."
                onChange={(v) => setOverride({ evManagedSpreadHours: v })}
              />
            </div>
          )}

          <Select<BatteryMode>
            label="Battery dispatch logic"
            value={cfg.batteryMode}
            options={[
              { value: 'backupOnly', label: 'Backup only — idle' },
              { value: 'selfConsumption', label: 'Self-consumption' },
              { value: 'touArbitrage', label: 'TOU arbitrage' },
              { value: 'vppDispatch', label: 'VPP dispatch' },
            ]}
            onChange={(v) => onChange({ batteryMode: v })}
          />
        </div>

        <div className="mech-group mech-group--autonomous" style={{ marginTop: 18 }}>
          <div className="mech-group-label">Non-orchestrated</div>
          <div className="mech-group-blurb">
            Nobody dispatched it. Devices act on local conditions and customers act on shared
            signals — and both produce synchronised, emergent behaviour.
          </div>

          <Toggle
            label="Autonomous inverter functions"
            sub="Volt-var, volt-watt, frequency-watt"
            checked={cfg.autonomousInverterEnabled}
            onChange={(v) => onChange({ autonomousInverterEnabled: v })}
          />
          {cfg.autonomousInverterEnabled && (
            <div className="sub-controls">
              <Select<InverterControlMode>
                label="Inverter control mode"
                value={cfg.inverter.controlMode}
                options={[
                  { value: 'unity', label: 'Unity power factor — no support' },
                  { value: 'fixedPf', label: 'Fixed power factor (0.95)' },
                  { value: 'voltVar', label: 'Volt-var' },
                  { value: 'voltVarVoltWatt', label: 'Volt-var + volt-watt' },
                ]}
                onChange={(v) => onChange({ inverter: { ...cfg.inverter, controlMode: v } })}
              />
              <Toggle
                label="Frequency-watt droop"
                checked={cfg.inverter.freqWattEnabled}
                onChange={(v) => onChange({ inverter: { ...cfg.inverter, freqWattEnabled: v } })}
              />
            </div>
          )}

          <Select<InverterProfile>
            label="Interconnection standard"
            value={cfg.inverter.profile}
            options={[
              { value: 'ieee1547_2018', label: 'IEEE 1547-2018 — ride-through' },
              { value: 'legacy2003', label: 'IEEE 1547-2003 — legacy trip' },
            ]}
            note="Governs how the fleet behaves during a disturbance. This single choice is the difference between solar helping and solar making it worse."
            onChange={(v) => onChange({ inverter: { ...cfg.inverter, profile: v } })}
          />

          <Toggle
            label="Voltage / frequency excursion"
            sub="An external disturbance that tests ride-through"
            checked={cfg.inverter.excursionEnabled}
            onChange={(v) => onChange({ inverter: { ...cfg.inverter, excursionEnabled: v } })}
          />
          {cfg.inverter.excursionEnabled && (
            <div className="sub-controls">
              <Slider
                label="Excursion time"
                value={cfg.inverter.excursion.startHour}
                min={6}
                max={20}
                step={0.25}
                unit=":00"
                onChange={(v) =>
                  onChange({
                    inverter: { ...cfg.inverter, excursion: { ...cfg.inverter.excursion, startHour: v } },
                  })
                }
              />
              <Slider
                label="Retained voltage"
                value={cfg.inverter.excursionDepthPu}
                min={0.4}
                max={0.95}
                step={0.01}
                unit="pu"
                onChange={(v) => onChange({ inverter: { ...cfg.inverter, excursionDepthPu: v } })}
              />
              <Slider
                label="Excursion duration"
                value={cfg.inverter.excursionDurationSec}
                min={0.1}
                max={30}
                step={0.1}
                unit="s"
                note="Below 2 s even legacy inverters ride through; above it they disconnect."
                onChange={(v) => onChange({ inverter: { ...cfg.inverter, excursionDurationSec: v } })}
              />
              <Slider
                label="System frequency during event"
                value={cfg.inverter.excursionFreqHz}
                min={58}
                max={62}
                step={0.05}
                unit="Hz"
                onChange={(v) => onChange({ inverter: { ...cfg.inverter, excursionFreqHz: v } })}
              />
              <Slider
                label="Reconnect delay"
                value={ov.reconnectDelayMin ?? 5}
                min={0}
                max={60}
                step={1}
                unit="min"
                onChange={(v) => setOverride({ reconnectDelayMin: v })}
              />
            </div>
          )}

          <Toggle
            label="Customer charge timers"
            sub="Unmanaged EVs synchronise on the off-peak boundary"
            checked={cfg.uncoordinated.evTimerResponse}
            onChange={(v) =>
              onChange({ uncoordinated: { ...cfg.uncoordinated, evTimerResponse: v } })
            }
          />
          <Toggle
            label="App-based price alert herding"
            sub="Everyone gets the same push notification at the same moment"
            checked={cfg.uncoordinated.priceAlertHerding}
            onChange={(v) =>
              onChange({ uncoordinated: { ...cfg.uncoordinated, priceAlertHerding: v } })
            }
          />
          {cfg.uncoordinated.priceAlertHerding && (
            <div className="sub-controls">
              <Slider
                label="Alert subscribers"
                value={ov.priceAlertShare ?? 0.3}
                min={0}
                max={1}
                step={0.01}
                format={pctFmt}
                onChange={(v) => setOverride({ priceAlertShare: v })}
              />
              <Slider
                label="Pre-cooling lead time"
                value={ov.precoolLeadHours ?? 2}
                min={0}
                max={5}
                step={0.25}
                unit="h"
                onChange={(v) => setOverride({ precoolLeadHours: v })}
              />
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Feeder & headroom" defaultOpen={false}>
        <Slider
          label="Feeder rating"
          value={ov.feederRatingMva ?? 10}
          min={2}
          max={30}
          step={0.5}
          unit="MVA"
          onChange={(v) => setOverride({ feederRatingMva: v })}
        />
        <Slider
          label="Non-modelled feeder load"
          value={ov.feederBaselineLoadingPct ?? 12}
          min={0}
          max={50}
          step={1}
          unit="% of rating"
          note="Load outside the agent population — street lighting, unmodelled accounts."
          onChange={(v) => setOverride({ feederBaselineLoadingPct: v })}
        />
        <Slider
          label="Ramp flag threshold"
          value={ov.rampLimitPctPer15Min ?? 8}
          min={1}
          max={25}
          step={0.5}
          unit="% / 15 min"
          onChange={(v) => setOverride({ rampLimitPctPer15Min: v })}
        />
      </Panel>
    </div>
  );
}
