/** Time scrubber with run / pause / reset playback of the shared cursor. */

import { useEffect, useRef } from 'react';
import type { RunResult } from '../sim/engine.ts';
import { stepToClock } from '../sim/metrics.ts';

interface Props {
  result: RunResult;
  cursor: number | null;
  onCursor: (s: number) => void;
  playing: boolean;
  onPlayingChange: (v: boolean) => void;
  speed: number;
  onSpeedChange: (v: number) => void;
}

export function Scrubber({
  result,
  cursor,
  onCursor,
  playing,
  onPlayingChange,
  speed,
  onSpeedChange,
}: Props) {
  const step = cursor ?? 0;
  const n = result.steps;
  const raf = useRef<number>(0);
  const last = useRef<number>(0);
  const acc = useRef<number>(0);
  const stepRef = useRef(step);
  stepRef.current = step;

  useEffect(() => {
    if (!playing) return;
    last.current = performance.now();
    acc.current = 0;
    const tick = (now: number) => {
      const dt = now - last.current;
      last.current = now;
      // `speed` is simulated intervals per second of wall clock.
      acc.current += (dt / 1000) * speed;
      if (acc.current >= 1) {
        const advance = Math.floor(acc.current);
        acc.current -= advance;
        const next = stepRef.current + advance;
        if (next >= n) {
          onCursor(n - 1);
          onPlayingChange(false);
          return;
        }
        onCursor(next);
      }
      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, speed, n, onCursor, onPlayingChange]);

  const netMw = result.systemNetMw[step] ?? 0;
  const loading = result.worstLoadingPct[step] ?? 0;
  const volts = result.minVoltagePu[step] ?? 0;
  const price = result.priceCents[step] ?? 0;
  const temp = result.tempC[step] ?? 0;

  return (
    <div className="scrubber">
      <button
        className="btn btn--primary"
        onClick={() => {
          if (!playing && step >= n - 1) onCursor(0);
          onPlayingChange(!playing);
        }}
        aria-label={playing ? 'Pause playback' : 'Run playback'}
      >
        {playing ? '❚❚ Pause' : '▶ Run'}
      </button>
      <button
        className="btn"
        onClick={() => {
          onPlayingChange(false);
          onCursor(0);
        }}
        aria-label="Reset to start"
      >
        ↺ Reset
      </button>

      <span className="scrubber-time">{stepToClock(step)}</span>

      <input
        className="scrubber-track"
        type="range"
        min={0}
        max={n - 1}
        step={1}
        value={step}
        onChange={(e) => {
          onPlayingChange(false);
          onCursor(Number(e.target.value));
        }}
        aria-label="Time scrubber"
      />

      <select
        value={speed}
        onChange={(e) => onSpeedChange(Number(e.target.value))}
        style={{ width: 82 }}
        aria-label="Playback speed"
      >
        <option value={4}>1×</option>
        <option value={12}>3×</option>
        <option value={32}>8×</option>
        <option value={96}>24×</option>
      </select>

      <div className="scrubber-readout">
        <span>
          Net <b>{netMw.toFixed(2)} MW</b>
        </span>
        <span>
          Worst feeder <b>{loading.toFixed(1)} %</b>
        </span>
        <span>
          Min V <b>{volts.toFixed(3)} pu</b>
        </span>
        <span>
          Price <b>{price.toFixed(0)} ¢</b>
        </span>
        <span>
          Ambient <b>{temp.toFixed(1)} °C</b>
        </span>
      </div>
    </div>
  );
}
