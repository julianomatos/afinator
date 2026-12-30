import { describe, expect, test } from "vitest";

import { FRAME_ANALYSIS_BUDGET_MS } from "@/lib/audio/constants";
import { FrameTimingStats, type FrameTimingSample } from "@/lib/audio/frame-timing";

function sample(overrides: Partial<FrameTimingSample> = {}): FrameTimingSample {
  return {
    durationMs: 1,
    nowMs: 0,
    sampleRate: 48000,
    gateOpen: false,
    accepted: false,
    ...overrides,
  };
}

describe("FrameTimingStats", () => {
  test("starts empty", () => {
    expect(new FrameTimingStats().snapshot()).toEqual({
      frames: 0,
      meanMs: 0,
      p95Ms: 0,
      maxMs: 0,
      overBudget: 0,
      lastAttackToReadingMs: null,
      sampleRate: null,
    });
  });

  test("summarizes mean and p95 over the window, max and budget over the session", () => {
    const stats = new FrameTimingStats(20);
    for (let index = 1; index <= 20; index += 1) {
      stats.record(sample({ durationMs: index }));
    }

    const snapshot = stats.snapshot();
    expect(snapshot.frames).toBe(20);
    expect(snapshot.meanMs).toBeCloseTo(10.5, 9);
    expect(snapshot.p95Ms).toBe(19);
    expect(snapshot.maxMs).toBe(20);
    expect(snapshot.overBudget).toBe(20 - FRAME_ANALYSIS_BUDGET_MS);
    expect(snapshot.sampleRate).toBe(48000);
  });

  test("drops old frames from the window but keeps the session max", () => {
    const stats = new FrameTimingStats(3);
    stats.record(sample({ durationMs: 9 }));
    for (let index = 0; index < 3; index += 1) {
      stats.record(sample({ durationMs: 1 }));
    }

    const snapshot = stats.snapshot();
    expect(snapshot.meanMs).toBe(1);
    expect(snapshot.p95Ms).toBe(1);
    expect(snapshot.maxMs).toBe(9);
    expect(snapshot.frames).toBe(4);
  });

  test("measures from the gate-opening frame to the first accepted reading", () => {
    const stats = new FrameTimingStats();
    stats.record(sample({ nowMs: 0 }));
    stats.record(sample({ nowMs: 43, gateOpen: true }));
    stats.record(sample({ nowMs: 86, gateOpen: true }));
    stats.record(sample({ nowMs: 129, gateOpen: true, accepted: true }));
    stats.record(sample({ nowMs: 172, gateOpen: true, accepted: true }));

    expect(stats.snapshot().lastAttackToReadingMs).toBe(86);
  });

  test("an attack that closes the gate without a reading does not count", () => {
    const stats = new FrameTimingStats();
    stats.record(sample({ nowMs: 0, gateOpen: true }));
    stats.record(sample({ nowMs: 43, gateOpen: false }));
    stats.record(sample({ nowMs: 86, gateOpen: true, accepted: true }));

    expect(stats.snapshot().lastAttackToReadingMs).toBe(0);
  });

  test("reset clears everything", () => {
    const stats = new FrameTimingStats();
    stats.record(sample({ durationMs: 7, gateOpen: true, accepted: true }));
    stats.reset();

    expect(stats.snapshot().frames).toBe(0);
    expect(stats.snapshot().maxMs).toBe(0);
    expect(stats.snapshot().lastAttackToReadingMs).toBeNull();
  });

  test("rejects invalid durations and window sizes", () => {
    expect(() => new FrameTimingStats(0)).toThrow(RangeError);
    expect(() => new FrameTimingStats().record(sample({ durationMs: -1 }))).toThrow(
      RangeError,
    );
  });
});
