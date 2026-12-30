import { describe, expect, test } from "vitest";

import { ADVANCE_DELAY_MS, ADVANCE_SETTLE_MS, TUNED_CONFIRM_MS } from "@/lib/audio/constants";
import { noteFromFreq, STRINGS } from "@/lib/audio/pitch";
import {
  findNextUntunedString,
  newlyTunedStrings,
  TuningProgressTracker,
} from "@/lib/audio/tuning-progress";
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

const manual = (stringIndex: number): TunerMode => ({ kind: "manual", stringIndex });

/** Marks `stringIndex` in Manual (lock on it); returns the time of the frame that marked it. */
function markLocked(
  tracker: TuningProgressTracker,
  stringIndex: number,
  fromMs: number,
  autoAdvance = true,
): number {
  for (let nowMs = fromMs; nowMs <= fromMs + 2 * TUNED_CONFIRM_MS; nowMs += FRAME_MS) {
    tracker.update({ tuning: reading(stringIndex, "in-tune"), mode: manual(stringIndex), nowMs, autoAdvance, accepted: true });
    if (tracker.progress.tuned[stringIndex] === true) {
      return nowMs;
    }
  }
  throw new Error("string was not marked");
}

describe("A15 — automatic advance", () => {
  test("constants match spec.md 10.6", () => {
    expect([ADVANCE_DELAY_MS, ADVANCE_SETTLE_MS]).toEqual([800, 1000]);
  });

  test("next untuned string skips marked ones and wraps around", () => {
    expect(findNextUntunedString([true, true, true, false, false, false], 0)).toBe(3);
    expect(findNextUntunedString([false, true, true, true, true, true], 5)).toBe(0);
    expect(findNextUntunedString([true, true, true, true, true, true], 2)).toBeNull();
  });

  test("with E2 locked and marked, moves after ADVANCE_DELAY_MS to the next string without ✓", () => {
    const tracker = new TuningProgressTracker();
    // A2 and D3 already tuned in Auto.
    feed(tracker, reading(1, "in-tune"), 0, 600);
    feed(tracker, reading(2, "in-tune"), 700, 600);

    const markedAt = markLocked(tracker, 0, 2000);
    const before = tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: markedAt + ADVANCE_DELAY_MS - 1, autoAdvance: true, accepted: true });
    const at = tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: markedAt + ADVANCE_DELAY_MS, autoAdvance: true, accepted: true });

    expect(before.advanceTo).toBeNull();
    expect(at.advanceTo).toBe(3);
    expect(at.progress.nextStringIndex).toBe(3);
  });

  test("readings during ADVANCE_SETTLE_MS are ignored, then counting resumes", () => {
    const tracker = new TuningProgressTracker();
    const markedAt = markLocked(tracker, 0, 0);
    const advancedAt = markedAt + ADVANCE_DELAY_MS;
    tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: advancedAt, autoAdvance: true });

    expect(tracker.isSettling(advancedAt)).toBe(true);
    expect(tracker.isSettling(advancedAt + ADVANCE_SETTLE_MS - 1)).toBe(true);
    expect(tracker.isSettling(advancedAt + ADVANCE_SETTLE_MS)).toBe(false);

    // In tune on A2 during the whole window: does not count towards the ✓.
    for (let nowMs = advancedAt; nowMs < advancedAt + ADVANCE_SETTLE_MS; nowMs += FRAME_MS) {
      tracker.update({ tuning: reading(1, "in-tune"), mode: manual(1), nowMs, autoAdvance: true, accepted: true });
    }
    const settleEnd = advancedAt + ADVANCE_SETTLE_MS;
    tracker.update({ tuning: reading(1, "in-tune"), mode: manual(1), nowMs: settleEnd + TUNED_CONFIRM_MS - 1, autoAdvance: true });
    expect(tracker.progress.tuned[1]).toBe(false);
  });

  test("'Próxima' lasts through the settle window and ends on the first accepted reading", () => {
    const tracker = new TuningProgressTracker();
    const advancedAt = markLocked(tracker, 0, 0) + ADVANCE_DELAY_MS;
    tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: advancedAt, autoAdvance: true });
    const settleEnd = advancedAt + ADVANCE_SETTLE_MS;

    tracker.update({ tuning: reading(1, "near", 10), mode: manual(1), nowMs: settleEnd - 1, autoAdvance: true, accepted: true });
    expect(tracker.progress.nextStringIndex).toBe(1);
    tracker.update({ tuning: reading(1, "no-signal"), mode: manual(1), nowMs: settleEnd, autoAdvance: true, accepted: false });
    expect(tracker.progress.nextStringIndex).toBe(1);
    tracker.update({ tuning: reading(1, "near", 10), mode: manual(1), nowMs: settleEnd + FRAME_MS, autoAdvance: true, accepted: true });
    expect(tracker.progress.nextStringIndex).toBeNull();
  });

  test("'Próxima' ends when the user moves the lock elsewhere", () => {
    const tracker = new TuningProgressTracker();
    const advancedAt = markLocked(tracker, 0, 0) + ADVANCE_DELAY_MS;
    tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: advancedAt, autoAdvance: true });
    tracker.update({ tuning: reading(4, "no-signal"), mode: AUTO, nowMs: advancedAt + ADVANCE_SETTLE_MS, autoAdvance: true });
    expect(tracker.progress.nextStringIndex).toBeNull();
  });

  test("with every string marked it does not advance", () => {
    const tracker = new TuningProgressTracker();
    for (const stringIndex of [0, 1, 2, 3, 4]) {
      feed(tracker, reading(stringIndex, "in-tune"), stringIndex * 1000, 600);
    }
    const markedAt = markLocked(tracker, 5, 10_000);
    const result = tracker.update({ tuning: reading(5, "in-tune"), mode: manual(5), nowMs: markedAt + 5 * ADVANCE_DELAY_MS, autoAdvance: true });

    expect(result.progress.tunedCount).toBe(6);
    expect(result.advanceTo).toBeNull();
    expect(tracker.isSettling(markedAt + 5 * ADVANCE_DELAY_MS)).toBe(false);
  });

  test("autoAdvance off never advances", () => {
    const tracker = new TuningProgressTracker();
    const markedAt = markLocked(tracker, 0, 0, false);
    for (let nowMs = markedAt; nowMs <= markedAt + 5000; nowMs += FRAME_MS) {
      expect(tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs, autoAdvance: false }).advanceTo).toBeNull();
    }
  });

  test("marking in Auto never advances", () => {
    const tracker = new TuningProgressTracker();
    let advanced = false;
    for (let nowMs = 0; nowMs <= 3000; nowMs += FRAME_MS) {
      advanced ||= tracker.update({ tuning: reading(0, "in-tune"), mode: AUTO, nowMs, autoAdvance: true }).advanceTo !== null;
    }
    expect(tracker.progress.tuned[0]).toBe(true);
    expect(advanced).toBe(false);
  });

  test("changing the lock during the delay cancels the advance", () => {
    const tracker = new TuningProgressTracker();
    const markedAt = markLocked(tracker, 0, 0);
    tracker.update({ tuning: reading(4, "no-signal"), mode: manual(4), nowMs: markedAt + 100, autoAdvance: true });
    const later = tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: markedAt + ADVANCE_DELAY_MS, autoAdvance: true });
    expect(later.advanceTo).toBeNull();
  });

  test("interrupt (pause) drops the pending advance, the window and the announcement", () => {
    const tracker = new TuningProgressTracker();
    const advancedAt = markLocked(tracker, 0, 0) + ADVANCE_DELAY_MS;
    tracker.update({ tuning: reading(0, "in-tune"), mode: manual(0), nowMs: advancedAt, autoAdvance: true });
    tracker.interrupt();
    expect(tracker.isSettling(advancedAt + 1)).toBe(false);
    expect(tracker.progress.nextStringIndex).toBeNull();
    expect(tracker.progress.tuned[0]).toBe(true);
  });
});

describe("newlyTunedStrings (RF14: one pulse per mark)", () => {
  test("lists only strings that just got their ✓", () => {
    expect(newlyTunedStrings([false, true, false], [true, true, false])).toEqual([0]);
    expect(newlyTunedStrings([true, true, false], [true, true, false])).toEqual([]);
    expect(newlyTunedStrings([true, false, false], [false, false, false])).toEqual([]);
  });
});
