import { GATE_LEVEL_DB, levelFraction } from "@/lib/audio/level-meter";

interface LevelMeterProps {
  /** Quantized level step in dBFS, from the frame pipeline. */
  readonly levelDb: number;
}

const GATE_POSITION = `${levelFraction(GATE_LEVEL_DB) * 100}%`;

/**
 * Microphone level bar (ds.md 4.7): 48 x 4 px, gate mark at RMS_GATE_ON.
 * Decorative; the status text carries the meaning.
 */
export function LevelMeter({ levelDb }: LevelMeterProps) {
  const fillClass = levelDb >= GATE_LEVEL_DB ? "bg-zinc-50" : "bg-zinc-400";

  return (
    <span
      aria-hidden="true"
      className="relative block h-2 w-12 shrink-0"
      data-level-db={levelDb}
    >
      <span className="absolute inset-x-0 top-0.5 h-1 overflow-hidden rounded-full bg-zinc-800">
        <span
          className={`block h-full ${fillClass}`}
          style={{ width: `${levelFraction(levelDb) * 100}%` }}
        />
      </span>
      <span
        className="absolute top-0 h-2 w-px -translate-x-1/2 bg-zinc-50"
        style={{ left: GATE_POSITION }}
      />
    </span>
  );
}
