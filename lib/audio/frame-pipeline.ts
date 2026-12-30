import { updateInactivity, type InactivityState } from "@/lib/audio/inactivity";
import {
  TuningStateMachine,
  type TunerMode,
  type TuningState,
} from "@/lib/audio/tuning-state";
import { levelStepFromRms } from "@/lib/audio/level-meter";
import { detectPitch, rms } from "@/lib/audio/yin";

export interface PipelineFrame {
  readonly samples: Float32Array;
  readonly sampleRate: number;
  readonly nowMs: number;
  readonly mode: TunerMode;
  /** True while the reference tone (or its tail) plays; the microphone hears it. */
  readonly detectionSuspended: boolean;
}

export interface PipelineResult {
  /** Same object reference as the previous result when nothing visible changed. */
  readonly tuning: TuningState;
  readonly hasValidReading: boolean;
  readonly shouldPause: boolean;
  /** Amplitude gate state after this frame (used by the debug latency measurement). */
  readonly gateOpen: boolean;
  /**
   * Input level step in dBFS (spec.md RF13), quantized so a steady input keeps
   * the same number. Suspended frames count as silence (LEVEL_METER_MIN_DB).
   */
  readonly levelDb: number;
}

/**
 * Per-frame pipeline from raw worklet samples to UI state:
 * RMS gate -> YIN -> tuning state machine -> inactivity timer.
 * The state machine owns the only RMS gate and the only manual-lock check.
 */
export class TunerFramePipeline {
  private readonly machine = new TuningStateMachine();
  private inactivity: InactivityState = { lastActivityAtMs: null };
  private lastTuning: TuningState | null = null;

  /** Resets all state and starts the inactivity timer at `nowMs`. */
  start(nowMs: number): void {
    this.reset();
    this.inactivity = { lastActivityAtMs: nowMs };
  }

  reset(): void {
    this.machine.reset();
    this.inactivity = { lastActivityAtMs: null };
    this.lastTuning = null;
  }

  process(frame: PipelineFrame): PipelineResult {
    // While suspended the frame counts as silence: the gate closes and the last
    // reading decays through the normal hold instead of tracking the tone.
    const frameRms = frame.detectionSuspended ? 0 : rms(frame.samples);
    const detection = this.machine.wouldGateOpen(frameRms)
      ? detectPitch(frame.samples, frame.sampleRate)
      : null;
    const nextTuning = this.machine.process({
      detection,
      rms: frameRms,
      nowMs: frame.nowMs,
      mode: frame.mode,
    });
    const hasValidReading = this.machine.lastFrameAccepted;

    const inactivity = updateInactivity(
      this.inactivity,
      frame.nowMs,
      hasValidReading,
      frame.detectionSuspended,
    );
    this.inactivity = inactivity.state;

    const tuning =
      this.lastTuning !== null && isSameTuningState(this.lastTuning, nextTuning)
        ? this.lastTuning
        : nextTuning;
    this.lastTuning = tuning;

    return {
      tuning,
      hasValidReading,
      shouldPause: inactivity.shouldPause,
      gateOpen: this.machine.gateOpen,
      levelDb: levelStepFromRms(frameRms),
    };
  }
}

/** Field-wise equality of two UI states; `note` derives from `frequency`. */
export function isSameTuningState(a: TuningState, b: TuningState): boolean {
  return (
    a.status === b.status &&
    a.frequency === b.frequency &&
    a.cents === b.cents &&
    a.direction === b.direction &&
    a.confidence === b.confidence &&
    a.highlightedStringIndex === b.highlightedStringIndex
  );
}
