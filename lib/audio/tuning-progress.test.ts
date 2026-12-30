import { describe, expect, test } from "vitest";

import { TUNED_CONFIRM_MS } from "@/lib/audio/constants";
import { noteFromFreq, STRINGS } from "@/lib/audio/pitch";
import { TuningProgressTracker } from "@/lib/audio/tuning-progress";
import type { TunerMode, TuningState, TuningStatus } from "@/lib/audio/tuning-state";

const FRAME_MS = 43;
const AUTO: TunerMode = { kind: "auto" };

function stringFrequency(stringIndex: number): number {
  const string = STRINGS[stringIndex];
  if (string === undefined) {
    throw new RangeError("unknown string");
  }
  return string.frequency;
}

/** UI state on a string, `cents` away from it. */
function reading(stringIndex: number, status: TuningStatus, cents = 0): TuningState {
  if (status === "no-signal") {
    return {
      status,
      frequency: null,
      note: null,
      cents: null,
      direction: null,
      confidence: null,
      highlightedStringIndex: null,
    };
  }
  const frequency = stringFrequency(stringIndex) * 2 ** (cents / 1200);
  return {
    status,
    frequency,
    note: noteFromFreq(frequency),
    cents,
    direction: cents < 0 ? "flat" : cents > 0 ? "sharp" : null,
    confidence: 1,
    highlightedStringIndex: stringIndex,
  };
}

/** Feeds the same state every FRAME_MS from `fromMs` for `durationMs` (inclusive). */
function feed(
  tracker: TuningProgressTracker,
  tuning: TuningState,
  fromMs: number,
  durationMs: number,
  mode: TunerMode = AUTO,
): number {
  let nowMs = fromMs;
  for (; nowMs <= fromMs + durationMs; nowMs += FRAME_MS) {
    tracker.update({ tuning, mode, nowMs });
  }
  return nowMs;
}

describe("A14 — marking a string", () => {
  test("TUNED_CONFIRM_MS is 500 ms (spec.md 10.6)", () => {
    expect(TUNED_CONFIRM_MS).toBe(500);
  });

  test("marks only after TUNED_CONFIRM_MS of continuous in-tune", () => {
    const tracker = new TuningProgressTracker();
    const inTune = reading(0, "in-tune", 2);

    tracker.update({ tuning: inTune, mode: AUTO, nowMs: 0 });
    tracker.update({ tuning: inTune, mode: AUTO, nowMs: TUNED_CONFIRM_MS - 1 });
    expect(tracker.progress.tuned[0]).toBe(false);

    tracker.update({ tuning: inTune, mode: AUTO, nowMs: TUNED_CONFIRM_MS });
    expect(tracker.progress.tuned).toEqual([true, false, false, false, false, false]);
    expect(tracker.progress.tunedCount).toBe(1);
  });

  test("an interruption restarts the count", () => {
    const tracker = new TuningProgressTracker();
    const inTune = reading(1, "in-tune");

    tracker.update({ tuning: inTune, mode: AUTO, nowMs: 0 });
    tracker.update({ tuning: reading(1, "near", 8), mode: AUTO, nowMs: 300 });
    tracker.update({ tuning: inTune, mode: AUTO, nowMs: 350 });
    tracker.update({ tuning: inTune, mode: AUTO, nowMs: 800 });
    expect(tracker.progress.tuned[1]).toBe(false);

    tracker.update({ tuning: inTune, mode: AUTO, nowMs: 350 + TUNED_CONFIRM_MS });
    expect(tracker.progress.tuned[1]).toBe(true);
  });

  test("no-signal breaks the streak", () => {
    const tracker = new TuningProgressTracker();
    tracker.update({ tuning: reading(2, "in-tune"), mode: AUTO, nowMs: 0 });
    tracker.update({ tuning: reading(2, "no-signal"), mode: AUTO, nowMs: 250 });
    tracker.update({ tuning: reading(2, "in-tune"), mode: AUTO, nowMs: 600 });
    expect(tracker.progress.tunedCount).toBe(0);
  });

  test("Manual marks the locked string", () => {
    const tracker = new TuningProgressTracker();
    const mode: TunerMode = { kind: "manual", stringIndex: 3 };
    feed(tracker, reading(3, "in-tune", -3), 0, TUNED_CONFIRM_MS + FRAME_MS, mode);
    expect(tracker.progress.tuned).toEqual([false, false, false, true, false, false]);
  });

  test("Auto does not mark when the nearest note is not the string's note", () => {
    const tracker = new TuningProgressTracker();
    const otherNote: TuningState = {
      ...reading(0, "in-tune"),
      note: noteFromFreq(stringFrequency(0) * 2 ** (100 / 1200)),
    };
    feed(tracker, otherNote, 0, 2 * TUNED_CONFIRM_MS);
    expect(tracker.progress.tunedCount).toBe(0);
  });

  test("changing the attributed string restarts the count", () => {
    const tracker = new TuningProgressTracker();
    tracker.update({ tuning: reading(0, "in-tune"), mode: AUTO, nowMs: 0 });
    tracker.update({ tuning: reading(1, "in-tune"), mode: AUTO, nowMs: 300 });
    tracker.update({ tuning: reading(1, "in-tune"), mode: AUTO, nowMs: 600 });
    expect(tracker.progress.tunedCount).toBe(0);
  });

  test("keeps the same object while nothing changes", () => {
    const tracker = new TuningProgressTracker();
    const initial = tracker.progress;
    feed(tracker, reading(0, "near", 10), 0, 2000);
    expect(tracker.progress).toBe(initial);
  });
});

describe("A14 — unmarking a string", () => {
  function markedTracker(stringIndex = 0): { tracker: TuningProgressTracker; nowMs: number } {
    const tracker = new TuningProgressTracker();
    const nowMs = feed(tracker, reading(stringIndex, "in-tune"), 0, TUNED_CONFIRM_MS + FRAME_MS);
    expect(tracker.progress.tuned[stringIndex]).toBe(true);
    return { tracker, nowMs };
  }

  test("a sharp pick attack shorter than TUNED_CONFIRM_MS keeps the mark", () => {
    const { tracker, nowMs } = markedTracker();
    const afterAttack = feed(tracker, reading(0, "out-of-tune", 25), nowMs, TUNED_CONFIRM_MS - FRAME_MS - 1);
    feed(tracker, reading(0, "near", 8), afterAttack, 1000);
    expect(tracker.progress.tuned[0]).toBe(true);
  });

  test("near (within NEAR_TUNE_CENTS) never removes the mark", () => {
    const { tracker, nowMs } = markedTracker();
    feed(tracker, reading(0, "near", -12), nowMs, 5000);
    expect(tracker.progress.tuned[0]).toBe(true);
  });

  test("out-of-tune for TUNED_CONFIRM_MS removes the mark", () => {
    const { tracker, nowMs } = markedTracker();
    tracker.update({ tuning: reading(0, "out-of-tune", -30), mode: AUTO, nowMs });
    tracker.update({ tuning: reading(0, "out-of-tune", -30), mode: AUTO, nowMs: nowMs + TUNED_CONFIRM_MS });
    expect(tracker.progress.tuned[0]).toBe(false);
  });

  test("out-of-tune on another string does not touch the mark", () => {
    const { tracker, nowMs } = markedTracker(0);
    feed(tracker, reading(1, "out-of-tune", 40), nowMs, 2000);
    expect(tracker.progress.tuned[0]).toBe(true);
  });
});

describe("A14 — reset", () => {
  test("reset clears every mark and the running streak", () => {
    const tracker = new TuningProgressTracker();
    feed(tracker, reading(0, "in-tune"), 0, 600);
    feed(tracker, reading(5, "in-tune"), 700, 600);
    expect(tracker.progress.tunedCount).toBe(2);

    tracker.update({ tuning: reading(2, "in-tune"), mode: AUTO, nowMs: 2000 });
    const cleared = tracker.reset();
    tracker.update({ tuning: reading(2, "in-tune"), mode: AUTO, nowMs: 2000 + TUNED_CONFIRM_MS });

    expect(cleared.tunedCount).toBe(0);
    expect(tracker.progress.tuned).toEqual([false, false, false, false, false, false]);
  });

  test("interrupt keeps the marks but restarts the count", () => {
    const tracker = new TuningProgressTracker();
    feed(tracker, reading(0, "in-tune"), 0, 600);
    tracker.update({ tuning: reading(1, "in-tune"), mode: AUTO, nowMs: 1000 });
    tracker.interrupt();
    tracker.update({ tuning: reading(1, "in-tune"), mode: AUTO, nowMs: 1000 + TUNED_CONFIRM_MS });

    expect(tracker.progress.tuned).toEqual([true, false, false, false, false, false]);
  });
});
