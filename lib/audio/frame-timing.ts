import {
  FRAME_ANALYSIS_BUDGET_MS,
  FRAME_TIMING_WINDOW,
} from "@/lib/audio/constants";

export interface FrameTimingSnapshot {
  /** Frames measured since the last reset. */
  readonly frames: number;
  /** Mean analysis time over the recent window, in milliseconds. */
  readonly meanMs: number;
  /** 95th percentile over the recent window, in milliseconds. */
  readonly p95Ms: number;
  /** Worst analysis time since the last reset, in milliseconds. */
  readonly maxMs: number;
  /** Frames since the last reset that exceeded `FRAME_ANALYSIS_BUDGET_MS`. */
  readonly overBudget: number;
  /**
   * Time from the frame that opened the amplitude gate to the first accepted
   * reading, for the latest attack. Excludes the audio input path and the hop
   * in which the pluck landed, so the acoustic latency is this plus up to one hop.
   */
  readonly lastAttackToReadingMs: number | null;
  readonly sampleRate: number | null;
}

export interface FrameTimingSample {
  readonly durationMs: number;
  readonly nowMs: number;
  readonly sampleRate: number;
  readonly gateOpen: boolean;
  readonly accepted: boolean;
}

/** Accumulates per-frame analysis cost and attack latency for criterion A9. */
export class FrameTimingStats {
  private readonly window: number[] = [];
  private frames = 0;
  private maxMs = 0;
  private overBudget = 0;
  private sampleRate: number | null = null;
  private wasGateOpen = false;
  private gateOpenedAtMs: number | null = null;
  private lastAttackToReadingMs: number | null = null;

  constructor(private readonly windowSize: number = FRAME_TIMING_WINDOW) {
    if (!Number.isInteger(windowSize) || windowSize <= 0) {
      throw new RangeError("windowSize must be a positive integer");
    }
  }

  record(sample: FrameTimingSample): void {
    if (!Number.isFinite(sample.durationMs) || sample.durationMs < 0) {
      throw new RangeError("durationMs must be a finite non-negative number");
    }

    this.frames += 1;
    this.window.push(sample.durationMs);
    if (this.window.length > this.windowSize) {
      this.window.shift();
    }
    this.maxMs = Math.max(this.maxMs, sample.durationMs);
    if (sample.durationMs > FRAME_ANALYSIS_BUDGET_MS) {
      this.overBudget += 1;
    }
    this.sampleRate = sample.sampleRate;

    if (sample.gateOpen && !this.wasGateOpen) {
      this.gateOpenedAtMs = sample.nowMs;
    } else if (!sample.gateOpen) {
      this.gateOpenedAtMs = null;
    }
    if (sample.accepted && this.gateOpenedAtMs !== null) {
      this.lastAttackToReadingMs = sample.nowMs - this.gateOpenedAtMs;
      this.gateOpenedAtMs = null;
    }
    this.wasGateOpen = sample.gateOpen;
  }

  snapshot(): FrameTimingSnapshot {
    const sorted = [...this.window].sort((a, b) => a - b);
    const sum = sorted.reduce((total, value) => total + value, 0);
    const p95Index = Math.max(0, Math.ceil(sorted.length * 0.95) - 1);
    return {
      frames: this.frames,
      meanMs: sorted.length === 0 ? 0 : sum / sorted.length,
      p95Ms: sorted[p95Index] ?? 0,
      maxMs: this.maxMs,
      overBudget: this.overBudget,
      lastAttackToReadingMs: this.lastAttackToReadingMs,
      sampleRate: this.sampleRate,
    };
  }

  reset(): void {
    this.window.length = 0;
    this.frames = 0;
    this.maxMs = 0;
    this.overBudget = 0;
    this.sampleRate = null;
    this.wasGateOpen = false;
    this.gateOpenedAtMs = null;
    this.lastAttackToReadingMs = null;
  }
}
