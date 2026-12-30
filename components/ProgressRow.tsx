import type { TuningProgress } from "@/lib/audio/tuning-progress";

interface ProgressRowProps {
  readonly progress: TuningProgress;
  readonly onRestart: () => void;
}

/**
 * "N de M afinadas" and "Recomeçar" under the string selector (ds.md 4.2).
 * Fixed 48 px height so the layout does not jump; not aria-live.
 */
export function ProgressRow({ progress, onRestart }: ProgressRowProps) {
  const total = progress.tuned.length;
  const allTuned = total > 0 && progress.tunedCount === total;

  return (
    <div className="flex h-12 items-center justify-between gap-3">
      <p
        className={`text-sm tabular-nums ${allTuned ? "font-semibold text-emerald-500" : "text-zinc-400"}`}
      >
        {allTuned && <span aria-hidden="true">✓ </span>}
        {progress.tunedCount} de {total} afinadas
      </p>
      <button
        className={`h-12 min-w-12 touch-manipulation select-none px-2 text-sm text-zinc-400 underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 ${
          progress.tunedCount === 0 ? "invisible" : ""
        }`}
        onClick={onRestart}
        type="button"
      >
        Recomeçar
      </button>
    </div>
  );
}
