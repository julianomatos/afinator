/**
 * Per-string tuning progress (spec.md RF10). Pure: time comes in as `nowMs`.
 *
 * A string is marked after TUNED_CONFIRM_MS of continuous "in-tune" on it
 * and unmarked after TUNED_CONFIRM_MS of continuous "out-of-tune" on it.
 * "On it": in Manual, the locked string; in Auto, the highlighted string,
 * and for marking also its note must be the nearest detected note.
 */
import { TUNED_CONFIRM_MS } from "@/lib/audio/constants";
import { STRINGS } from "@/lib/audio/pitch";
import type { TunerMode, TuningState } from "@/lib/audio/tuning-state";

export interface TuningProgress {
  /** One entry per string of the tuning, in selector order. */
  readonly tuned: readonly boolean[];
  readonly tunedCount: number;
}

export interface ProgressFrame {
  readonly tuning: TuningState;
  readonly mode: TunerMode;
  readonly nowMs: number;
}

type StreakKind = "mark" | "unmark";

interface Streak {
  readonly stringIndex: number;
  readonly kind: StreakKind;
  readonly sinceMs: number;
}

function createProgress(tuned: readonly boolean[]): TuningProgress {
  return Object.freeze({
    tuned: Object.freeze([...tuned]),
    tunedCount: tuned.filter(Boolean).length,
  });
}

export class TuningProgressTracker {
  private readonly stringCount: number;
  private current: TuningProgress;
  private streak: Streak | null = null;

  constructor(stringCount: number = STRINGS.length) {
    if (!Number.isInteger(stringCount) || stringCount <= 0) {
      throw new RangeError("stringCount must be a positive integer");
    }
    this.stringCount = stringCount;
    this.current = createProgress(new Array<boolean>(stringCount).fill(false));
  }

  /** Current progress; the same object until a mark changes. */
  get progress(): TuningProgress {
    return this.current;
  }

  /** Clears every mark ("Recomeçar" and the context changes of spec.md 10.2). */
  reset(): TuningProgress {
    this.streak = null;
    if (this.current.tunedCount > 0) {
      this.current = createProgress(new Array<boolean>(this.stringCount).fill(false));
    }
    return this.current;
  }

  /** Breaks the running streak without touching the marks (e.g. on pause). */
  interrupt(): void {
    this.streak = null;
  }

  update(frame: ProgressFrame): TuningProgress {
    if (!Number.isFinite(frame.nowMs)) {
      throw new RangeError("nowMs must be a finite number");
    }
    const candidate = this.candidate(frame);
    if (candidate === null) {
      this.streak = null;
      return this.current;
    }

    const streak = this.streak;
    if (
      streak === null ||
      streak.stringIndex !== candidate.stringIndex ||
      streak.kind !== candidate.kind ||
      frame.nowMs < streak.sinceMs
    ) {
      this.streak = { ...candidate, sinceMs: frame.nowMs };
      return this.current;
    }

    if (frame.nowMs - streak.sinceMs >= TUNED_CONFIRM_MS) {
      const tuned = [...this.current.tuned];
      tuned[candidate.stringIndex] = candidate.kind === "mark";
      this.current = createProgress(tuned);
      this.streak = null;
    }
    return this.current;
  }

  private candidate(frame: ProgressFrame): Omit<Streak, "sinceMs"> | null {
    const { tuning, mode } = frame;
    if (tuning.status !== "in-tune" && tuning.status !== "out-of-tune") {
      return null;
    }
    const stringIndex =
      mode.kind === "manual" ? mode.stringIndex : tuning.highlightedStringIndex;
    if (stringIndex === null || stringIndex < 0 || stringIndex >= this.stringCount) {
      return null;
    }
    const isTuned = this.current.tuned[stringIndex] === true;

    if (tuning.status === "in-tune") {
      if (isTuned) {
        return null;
      }
      if (mode.kind === "auto" && tuning.note?.midi !== STRINGS[stringIndex]?.midi) {
        return null;
      }
      return { stringIndex, kind: "mark" };
    }
    return isTuned ? { stringIndex, kind: "unmark" } : null;
  }
}
