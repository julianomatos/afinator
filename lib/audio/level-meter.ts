/**
 * Microphone level for the level bar (spec.md RF13): RMS -> dBFS -> step.
 * Pure. Only the quantized step reaches UI state, so a steady input keeps
 * the same value and React skips the render.
 */
import {
  LEVEL_METER_MIN_DB,
  LEVEL_METER_STEP_DB,
  RMS_GATE_ON,
} from "@/lib/audio/constants";

/** Tolerance for floating-point error at step boundaries, in dB. */
const BOUNDARY_EPSILON_DB = 1e-9;

/** RMS (relative to a full-scale amplitude of 1) in dBFS; silence is -Infinity. */
export function rmsToDbfs(rms: number): number {
  if (!(rms > 0)) {
    return Number.NEGATIVE_INFINITY;
  }
  return 20 * Math.log10(rms);
}

/**
 * Rounds down to a multiple of LEVEL_METER_STEP_DB within
 * [LEVEL_METER_MIN_DB, 0]: a step is reached only when the level gets to it.
 */
export function quantizeLevelDb(db: number): number {
  if (!(db > LEVEL_METER_MIN_DB)) {
    return LEVEL_METER_MIN_DB;
  }
  if (db >= 0) {
    return 0;
  }
  const steps = Math.floor(
    (db - LEVEL_METER_MIN_DB) / LEVEL_METER_STEP_DB + BOUNDARY_EPSILON_DB,
  );
  return LEVEL_METER_MIN_DB + steps * LEVEL_METER_STEP_DB;
}

/** Quantized level step of a frame's RMS, in dBFS. */
export function levelStepFromRms(rms: number): number {
  return quantizeLevelDb(rmsToDbfs(rms));
}

/** Position of a level on the bar: 0 at LEVEL_METER_MIN_DB, 1 at 0 dBFS. */
export function levelFraction(db: number): number {
  const fraction = (db - LEVEL_METER_MIN_DB) / -LEVEL_METER_MIN_DB;
  return Math.min(1, Math.max(0, Number.isNaN(fraction) ? 0 : fraction));
}

/** Gate-open threshold (RMS_GATE_ON) in dBFS, for the mark on the bar. */
export const GATE_LEVEL_DB = rmsToDbfs(RMS_GATE_ON);
