/**
 * Per-string tuning progress (spec.md RF10). Pure: time comes in as `nowMs`.
 *
 * A string is marked after TUNED_CONFIRM_MS of continuous "in-tune" on it
 * and unmarked after TUNED_CONFIRM_MS of continuous "out-of-tune" on it.
 * "On it": in Manual, the locked string; in Auto, the highlighted string,
 * and for marking also its note must be the nearest detected note.
 *
 * Automatic advance (spec.md RF11, Manual only, when `autoAdvance`): after
 * the locked string gets its ✓ and ADVANCE_DELAY_MS pass, the lock moves to
 * the next string without ✓ in selector order (wrapping around). For
 * ADVANCE_SETTLE_MS after that, readings must be ignored (see `isSettling`).
 */
import {
  ADVANCE_DELAY_MS,
  ADVANCE_SETTLE_MS,
  TUNED_CONFIRM_MS,
} from "@/lib/audio/constants";
import { STRINGS } from "@/lib/audio/pitch";
import type { TunerMode, TuningState } from "@/lib/audio/tuning-state";

export interface TuningProgress {
  /** One entry per string of the tuning, in selector order. */
  readonly tuned: readonly boolean[];
  readonly tunedCount: number;
  /**
   * String the lock just advanced to, announced as "Próxima: corda N" from the
   * advance until the first accepted reading on it after the settle window.
   */
  readonly nextStringIndex: number | null;
}

export interface ProgressFrame {
  readonly tuning: TuningState;
  readonly mode: TunerMode;
  readonly nowMs: number;
  /** Setting `autoAdvance`; defaults to off. */
  readonly autoAdvance?: boolean;
  /** The frame's reading was accepted (not ignored by gate, lock or suspension). */
  readonly accepted?: boolean;
}

export interface ProgressUpdate {
  readonly progress: TuningProgress;
  /** Set on the one frame where the lock advances: the new locked string. */
  readonly advanceTo: number | null;
}

interface PendingAdvance {
  readonly fromStringIndex: number;
  readonly atMs: number;
}

type StreakKind = "mark" | "unmark";

interface Streak {
  readonly stringIndex: number;
  readonly kind: StreakKind;
  readonly sinceMs: number;
}

function createProgress(
  tuned: readonly boolean[],
  nextStringIndex: number | null = null,
): TuningProgress {
  return Object.freeze({
    tuned: Object.freeze([...tuned]),
    tunedCount: tuned.filter(Boolean).length,
    nextStringIndex,
  });
}

/** Strings that are tuned in `next` but were not in `previous` (one pulse each, RF14). */
export function newlyTunedStrings(
  previous: readonly boolean[],
  next: readonly boolean[],
): number[] {
  const marked: number[] = [];
  next.forEach((isTuned, stringIndex) => {
    if (isTuned && previous[stringIndex] !== true) {
      marked.push(stringIndex);
    }
  });
  return marked;
}

/** Next string without ✓ after `fromStringIndex`, wrapping around; null if all are tuned. */
export function findNextUntunedString(
  tuned: readonly boolean[],
  fromStringIndex: number,
): number | null {
  for (let offset = 1; offset <= tuned.length; offset += 1) {
    const stringIndex = (fromStringIndex + offset) % tuned.length;
    if (tuned[stringIndex] !== true) {
      return stringIndex;
    }
  }
  return null;
}

export class TuningProgressTracker {
  private readonly stringCount: number;
  private current: TuningProgress;
  private streak: Streak | null = null;
  private pendingAdvance: PendingAdvance | null = null;
  private settleUntilMs: number | null = null;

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
    this.interrupt();
    if (this.current.tunedCount > 0) {
      this.current = createProgress(new Array<boolean>(this.stringCount).fill(false));
    }
    return this.current;
  }

  /**
   * Stops what is in flight (running count, pending advance, settle window,
   * announcement) and keeps the marks. Used on pause.
   */
  interrupt(): void {
    this.streak = null;
    this.pendingAdvance = null;
    this.settleUntilMs = null;
    this.setNextStringIndex(null);
  }

  /** True while readings must be ignored after an automatic advance. */
  isSettling(nowMs: number): boolean {
    return this.settleUntilMs !== null && nowMs < this.settleUntilMs;
  }

  update(frame: ProgressFrame): ProgressUpdate {
    if (!Number.isFinite(frame.nowMs)) {
      throw new RangeError("nowMs must be a finite number");
    }
    if (this.isSettling(frame.nowMs)) {
      // The previous string still rings: nothing counts until the window ends.
      this.streak = null;
      return { progress: this.current, advanceTo: null };
    }
    this.settleUntilMs = null;
    this.updateAnnouncement(frame);
    this.updateMarks(frame);
    const advanceTo = this.updateAdvance(frame);
    return { progress: this.current, advanceTo };
  }

  private updateMarks(frame: ProgressFrame): void {
    const candidate = this.candidate(frame);
    if (candidate === null) {
      this.streak = null;
      return;
    }

    const streak = this.streak;
    if (
      streak === null ||
      streak.stringIndex !== candidate.stringIndex ||
      streak.kind !== candidate.kind ||
      frame.nowMs < streak.sinceMs
    ) {
      this.streak = { ...candidate, sinceMs: frame.nowMs };
      return;
    }
    if (frame.nowMs - streak.sinceMs < TUNED_CONFIRM_MS) {
      return;
    }

    const tuned = [...this.current.tuned];
    tuned[candidate.stringIndex] = candidate.kind === "mark";
    this.current = createProgress(tuned, this.current.nextStringIndex);
    this.streak = null;
    if (
      candidate.kind === "mark" &&
      frame.autoAdvance === true &&
      frame.mode.kind === "manual" &&
      frame.mode.stringIndex === candidate.stringIndex
    ) {
      this.pendingAdvance = {
        fromStringIndex: candidate.stringIndex,
        atMs: frame.nowMs + ADVANCE_DELAY_MS,
      };
    }
  }

  private updateAdvance(frame: ProgressFrame): number | null {
    const pending = this.pendingAdvance;
    if (pending === null) {
      return null;
    }
    const stillOnString =
      frame.autoAdvance === true &&
      frame.mode.kind === "manual" &&
      frame.mode.stringIndex === pending.fromStringIndex &&
      this.current.tuned[pending.fromStringIndex] === true;
    if (!stillOnString) {
      this.pendingAdvance = null;
      return null;
    }
    if (frame.nowMs < pending.atMs) {
      return null;
    }

    this.pendingAdvance = null;
    const next = findNextUntunedString(this.current.tuned, pending.fromStringIndex);
    if (next === null) {
      return null;
    }
    this.settleUntilMs = frame.nowMs + ADVANCE_SETTLE_MS;
    this.streak = null;
    this.setNextStringIndex(next);
    return next;
  }

  /** Ends "Próxima: corda N" on the first accepted reading on it, or when the lock moves away. */
  private updateAnnouncement(frame: ProgressFrame): void {
    const announced = this.current.nextStringIndex;
    if (announced === null) {
      return;
    }
    const onAnnounced = frame.mode.kind === "manual" && frame.mode.stringIndex === announced;
    if (!onAnnounced || frame.accepted === true) {
      this.setNextStringIndex(null);
    }
  }

  private setNextStringIndex(nextStringIndex: number | null): void {
    if (this.current.nextStringIndex !== nextStringIndex) {
      this.current = createProgress(this.current.tuned, nextStringIndex);
    }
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
