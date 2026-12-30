import { describe, expect, test } from "vitest";

import {
  ADVANCE_DELAY_MS,
  ADVANCE_SETTLE_MS,
  IDLE_TIMEOUT_MS,
  LEVEL_METER_MIN_DB,
  RMS_GATE_OFF,
  RMS_GATE_ON,
} from "@/lib/audio/constants";
import { TunerFramePipeline } from "@/lib/audio/frame-pipeline";
import { centsBetween, STRINGS } from "@/lib/audio/pitch";
import { generateSineWave, generateWhiteNoise } from "@/lib/audio/test-utils/signals";
import { RmsGate, type TunerMode } from "@/lib/audio/tuning-state";

const FRAME_LENGTH = 4096;
const FRAME_MS = 43;
const AUTO: TunerMode = { kind: "auto" };
const E2_LOCKED: TunerMode = { kind: "manual", stringIndex: 0 };

function stringFrequency(stringIndex: number): number {
  const string = STRINGS[stringIndex];
  if (string === undefined) {
    throw new RangeError("unknown string");
  }
  return string.frequency;
}

/** Sine frame whose RMS equals `rmsLevel` (sine RMS = amplitude / sqrt 2). */
function sineFrame(frequencyHz: number, sampleRate: number, rmsLevel = 0.1) {
  return generateSineWave({
    frequencyHz,
    sampleRate,
    length: FRAME_LENGTH,
    amplitude: rmsLevel * Math.SQRT2,
  });
}

const SILENCE = new Float32Array(FRAME_LENGTH);

describe("TunerFramePipeline", () => {
  test.each([44100, 48000])(
    "detects every open string from raw samples at %i Hz",
    (sampleRate) => {
      for (const string of STRINGS) {
        const pipeline = new TunerFramePipeline();
        pipeline.start(0);
        const result = pipeline.process({
          samples: sineFrame(string.frequency, sampleRate),
          sampleRate,
          nowMs: FRAME_MS,
          mode: AUTO,
          detectionSuspended: false,
        });

        expect(result.hasValidReading).toBe(true);
        expect(result.tuning.highlightedStringIndex).toBe(string.stringIndex);
        expect(result.tuning.note?.name).toBe(string.name);
        expect(result.tuning.note?.octave).toBe(string.octave);
        const frequency = result.tuning.frequency;
        expect(frequency).not.toBeNull();
        if (frequency !== null) {
          expect(Math.abs(centsBetween(frequency, string.frequency))).toBeLessThan(1.5);
        }
      }
    },
  );

  test("reuses the same state object across silent frames", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const first = pipeline.process({
      samples: SILENCE,
      sampleRate: 48000,
      nowMs: FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });
    const second = pipeline.process({
      samples: SILENCE,
      sampleRate: 48000,
      nowMs: 2 * FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });

    expect(first.tuning.status).toBe("no-signal");
    expect(second.tuning).toBe(first.tuning);
  });

  test("A17: steady room noise keeps the same state and the same level step", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    // Different seeded noise each frame at ~-50 dBFS, below the gate (-40 dBFS).
    const results = Array.from({ length: 20 }, (_, index) =>
      pipeline.process({
        samples: generateWhiteNoise({ length: FRAME_LENGTH, amplitude: 0.0045, seed: index + 1 }),
        sampleRate: 48000,
        nowMs: (index + 1) * FRAME_MS,
        mode: AUTO,
        detectionSuspended: false,
      }),
    );

    const first = results[0];
    expect(first?.tuning.status).toBe("no-signal");
    for (const result of results) {
      expect(result.tuning).toBe(first?.tuning);
      expect(result.levelDb).toBe(first?.levelDb);
    }
    expect(first?.levelDb).toBe(-55);
  });

  test("reports the quantized input level, and silence while suspended", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const frame = sineFrame(stringFrequency(1), 48000, 0.1);
    const open = pipeline.process({
      samples: frame,
      sampleRate: 48000,
      nowMs: FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });
    const suspended = pipeline.process({
      samples: frame,
      sampleRate: 48000,
      nowMs: 2 * FRAME_MS,
      mode: AUTO,
      detectionSuspended: true,
    });

    expect(open.levelDb).toBe(-20);
    expect(suspended.levelDb).toBe(LEVEL_METER_MIN_DB);
  });

  test("keeps analysing a decaying string between the gate thresholds", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const frequency = stringFrequency(1);
    const between = (RMS_GATE_ON + RMS_GATE_OFF) / 2;

    const loud = pipeline.process({
      samples: sineFrame(frequency, 48000, RMS_GATE_ON * 2),
      sampleRate: 48000,
      nowMs: FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });
    const decaying = pipeline.process({
      samples: sineFrame(frequency, 48000, between),
      sampleRate: 48000,
      nowMs: 2 * FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });

    expect(loud.hasValidReading).toBe(true);
    expect(decaying.hasValidReading).toBe(true);
  });

  test("does not open the gate from silence at a level between the thresholds", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const result = pipeline.process({
      samples: sineFrame(stringFrequency(1), 48000, (RMS_GATE_ON + RMS_GATE_OFF) / 2),
      sampleRate: 48000,
      nowMs: FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });

    expect(result.hasValidReading).toBe(false);
    expect(result.tuning.status).toBe("no-signal");
  });

  test("ignores the reference tone and does not time out while it plays", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const tone = sineFrame(stringFrequency(0), 48000);

    const during = pipeline.process({
      samples: tone,
      sampleRate: 48000,
      nowMs: IDLE_TIMEOUT_MS + 1,
      mode: AUTO,
      detectionSuspended: true,
    });
    expect(during.hasValidReading).toBe(false);
    expect(during.tuning.status).toBe("no-signal");
    expect(during.shouldPause).toBe(false);

    const afterTail = pipeline.process({
      samples: SILENCE,
      sampleRate: 48000,
      nowMs: IDLE_TIMEOUT_MS + 2,
      mode: AUTO,
      detectionSuspended: false,
    });
    expect(afterTail.shouldPause).toBe(false);
  });

  test("closes the gate after the reference tone, so the tail cannot read the tone", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const frequency = stringFrequency(0);

    pipeline.process({
      samples: sineFrame(frequency, 48000),
      sampleRate: 48000,
      nowMs: FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });
    pipeline.process({
      samples: sineFrame(frequency, 48000),
      sampleRate: 48000,
      nowMs: 2 * FRAME_MS,
      mode: AUTO,
      detectionSuspended: true,
    });
    const quietAfter = pipeline.process({
      samples: sineFrame(frequency, 48000, (RMS_GATE_ON + RMS_GATE_OFF) / 2),
      sampleRate: 48000,
      nowMs: 3 * FRAME_MS,
      mode: AUTO,
      detectionSuspended: false,
    });

    expect(quietAfter.hasValidReading).toBe(false);
  });

  test("counts only readings inside the manual lock as activity", () => {
    const outsideLock = new TunerFramePipeline();
    outsideLock.start(0);
    const a2 = outsideLock.process({
      samples: sineFrame(stringFrequency(1), 48000),
      sampleRate: 48000,
      nowMs: IDLE_TIMEOUT_MS,
      mode: E2_LOCKED,
      detectionSuspended: false,
    });
    expect(a2.hasValidReading).toBe(false);
    expect(a2.shouldPause).toBe(true);

    const insideLock = new TunerFramePipeline();
    insideLock.start(0);
    const e2 = insideLock.process({
      samples: sineFrame(stringFrequency(0), 48000),
      sampleRate: 48000,
      nowMs: IDLE_TIMEOUT_MS,
      mode: E2_LOCKED,
      detectionSuspended: false,
    });
    expect(e2.hasValidReading).toBe(true);
    expect(e2.shouldPause).toBe(false);
  });

  test("pauses after the idle timeout of silence and reset clears the timer", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(1_000);
    const frame = (nowMs: number) =>
      pipeline.process({
        samples: SILENCE,
        sampleRate: 48000,
        nowMs,
        mode: AUTO,
        detectionSuspended: false,
      });

    expect(frame(1_000 + IDLE_TIMEOUT_MS - 1).shouldPause).toBe(false);
    expect(frame(1_000 + IDLE_TIMEOUT_MS).shouldPause).toBe(true);

    pipeline.reset();
    pipeline.start(500_000);
    expect(frame(500_001).shouldPause).toBe(false);
  });
});

describe("RmsGate.peek", () => {
  test("predicts update without changing the gate", () => {
    const gate = new RmsGate();
    const between = (RMS_GATE_ON + RMS_GATE_OFF) / 2;

    expect(gate.peek(between)).toBe(false);
    expect(gate.peek(RMS_GATE_ON * 2)).toBe(true);
    expect(gate.update(between)).toBe(false);

    expect(gate.update(RMS_GATE_ON * 2)).toBe(true);
    expect(gate.peek(between)).toBe(true);
    expect(gate.peek(RMS_GATE_OFF / 2)).toBe(false);
    expect(gate.update(between)).toBe(true);
  });
});

describe("TunerFramePipeline progress (T22)", () => {
  function playString(pipeline: TunerFramePipeline, stringIndex: number, fromMs: number, durationMs: number) {
    let result = null;
    for (let nowMs = fromMs; nowMs <= fromMs + durationMs; nowMs += FRAME_MS) {
      result = pipeline.process({
        samples: sineFrame(stringFrequency(stringIndex), 48000),
        sampleRate: 48000,
        nowMs,
        mode: AUTO,
        detectionSuspended: false,
      });
    }
    return result;
  }

  test("marks a string held in tune from raw samples, keeps it across a pause, clears on resetProgress", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    const result = playString(pipeline, 2, FRAME_MS, 1500);
    expect(result?.progress.tuned).toEqual([false, false, true, false, false, false]);

    pipeline.reset();
    pipeline.start(5000);
    expect(pipeline.progress.tuned[2]).toBe(true);

    expect(pipeline.resetProgress().tunedCount).toBe(0);
    expect(pipeline.progress.tunedCount).toBe(0);
  });
});

describe("TunerFramePipeline automatic advance (T23)", () => {
  test("A15: advances, ignores readings while settling, and freezes the inactivity timer", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    let mode: TunerMode = E2_LOCKED;
    let nowMs = FRAME_MS;
    let advanceTo: number | null = null;
    const e2 = sineFrame(stringFrequency(0), 48000);
    for (; advanceTo === null && nowMs < 5000; nowMs += FRAME_MS) {
      advanceTo = pipeline.process({ samples: e2, sampleRate: 48000, nowMs, mode, detectionSuspended: false, autoAdvance: true }).advanceTo;
    }
    const advancedAt = nowMs - FRAME_MS;
    expect(advanceTo).toBe(1);
    expect(advancedAt).toBeGreaterThanOrEqual(ADVANCE_DELAY_MS);
    mode = { kind: "manual", stringIndex: 1 };

    // The old string still rings (and A2 is played too): nothing is accepted.
    for (; nowMs < advancedAt + ADVANCE_SETTLE_MS; nowMs += FRAME_MS) {
      const settling = pipeline.process({ samples: sineFrame(stringFrequency(1), 48000), sampleRate: 48000, nowMs, mode, detectionSuspended: false, autoAdvance: true });
      expect(settling.hasValidReading).toBe(false);
      expect(settling.levelDb).toBe(LEVEL_METER_MIN_DB);
      expect(settling.progress.nextStringIndex).toBe(1);
    }

    // After the window, silence must still take a full IDLE_TIMEOUT_MS to pause.
    const settleEnd = advancedAt + ADVANCE_SETTLE_MS;
    const almost = pipeline.process({ samples: SILENCE, sampleRate: 48000, nowMs: settleEnd + IDLE_TIMEOUT_MS - 100, mode, detectionSuspended: false, autoAdvance: true });
    expect(almost.shouldPause).toBe(false);

    const accepted = pipeline.process({ samples: sineFrame(stringFrequency(1), 48000), sampleRate: 48000, nowMs: settleEnd + IDLE_TIMEOUT_MS - 50, mode, detectionSuspended: false, autoAdvance: true });
    expect(accepted.hasValidReading).toBe(true);
    expect(accepted.progress.nextStringIndex).toBeNull();
  });

  test("without autoAdvance the lock never moves", () => {
    const pipeline = new TunerFramePipeline();
    pipeline.start(0);
    for (let nowMs = FRAME_MS; nowMs < 4000; nowMs += FRAME_MS) {
      const result = pipeline.process({ samples: sineFrame(stringFrequency(0), 48000), sampleRate: 48000, nowMs, mode: E2_LOCKED, detectionSuspended: false });
      expect(result.advanceTo).toBeNull();
    }
    expect(pipeline.progress.tuned[0]).toBe(true);
  });
});
