import { describe, expect, test } from "vitest";

import { LEVEL_METER_MIN_DB, LEVEL_METER_STEP_DB } from "@/lib/audio/constants";
import {
  GATE_LEVEL_DB,
  levelFraction,
  levelStepFromRms,
  quantizeLevelDb,
  rmsToDbfs,
} from "@/lib/audio/level-meter";

const dbToRms = (db: number): number => 10 ** (db / 20);

describe("A17 — level quantization", () => {
  test("constants match spec.md 10.6", () => {
    expect([LEVEL_METER_MIN_DB, LEVEL_METER_STEP_DB]).toEqual([-60, 5]);
  });

  test.each([
    [-45, -45],
    [-45.001, -50],
    [-44.999, -45],
    [-5, -5],
    [-0.001, -5],
    [0, 0],
    [3, 0],
    [-59.999, -60],
    [-60, -60],
    [-80, -60],
    [Number.NEGATIVE_INFINITY, -60],
    [Number.NaN, -60],
  ])("%s dBFS -> %s", (db, step) => {
    expect(quantizeLevelDb(db)).toBe(step);
  });

  test("every step boundary computed from RMS lands on its own step", () => {
    for (let step = LEVEL_METER_MIN_DB; step <= 0; step += LEVEL_METER_STEP_DB) {
      expect(levelStepFromRms(dbToRms(step))).toBe(step);
      expect(levelStepFromRms(dbToRms(step - 0.01))).toBe(
        Math.max(LEVEL_METER_MIN_DB, step - LEVEL_METER_STEP_DB),
      );
    }
  });

  test("silence is the empty bar", () => {
    expect(rmsToDbfs(0)).toBe(Number.NEGATIVE_INFINITY);
    expect(levelStepFromRms(0)).toBe(LEVEL_METER_MIN_DB);
  });

  test("bar position and gate mark", () => {
    expect(levelFraction(-60)).toBe(0);
    expect(levelFraction(-30)).toBe(0.5);
    expect(levelFraction(0)).toBe(1);
    expect(levelFraction(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(GATE_LEVEL_DB).toBeCloseTo(-40, 9);
    expect(levelFraction(GATE_LEVEL_DB)).toBeCloseTo(1 / 3, 9);
  });
});
