// @vitest-environment jsdom
import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  connectedNodes,
  FakeAudioContext,
  FakeAudioWorkletNode,
  FakeGainNode,
  FakeMediaStream,
  installFakeWebAudio,
  liveTracks,
  mediaError,
  type FakeEnvironment,
} from "@/hooks/test-utils/fake-web-audio";
import {
  useTuner,
  type TunerErrorReason,
  type UseTunerOptions,
} from "@/hooks/useTuner";
import {
  AUTO_RESUME_TIMEOUT_MS,
  IDLE_TIMEOUT_MS,
  LEVEL_METER_MIN_DB,
} from "@/lib/audio/constants";
import { STRINGS } from "@/lib/audio/pitch";
import { generateSineWave } from "@/lib/audio/test-utils/signals";
import type { TunerMode } from "@/lib/audio/tuning-state";

const AUTO: TunerMode = { kind: "auto" };
const MEDIA_ERROR_CASES: ReadonlyArray<readonly [string, TunerErrorReason]> = [
  ["NotAllowedError", "permission-denied"],
  ["NotFoundError", "no-device"],
];

function StrictWrapper({ children }: { readonly children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function renderTuner(mode: TunerMode = AUTO, options: UseTunerOptions = {}) {
  return renderHook(() => useTuner(mode, options), { wrapper: StrictWrapper });
}

function latestWorklet(): FakeAudioWorkletNode {
  const worklet = FakeAudioWorkletNode.instances.at(-1);
  if (worklet === undefined) {
    throw new Error("no worklet was created");
  }
  return worklet;
}

function emitFrame(samples: Float32Array, sampleRate = 48000): void {
  act(() => {
    latestWorklet().port.emit({ type: "frame", samples, sampleRate });
  });
}

function expectNothingLeaked(): void {
  expect(liveTracks()).toHaveLength(0);
  expect(FakeAudioContext.openInstances()).toHaveLength(0);
  expect(connectedNodes()).toHaveLength(0);
  for (const worklet of FakeAudioWorkletNode.instances) {
    expect(worklet.port.closed).toBe(true);
    expect(worklet.port.onmessage).toBeNull();
  }
}

let env: FakeEnvironment;

beforeEach(() => {
  env = installFakeWebAudio();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useTuner lifecycle (Strict Mode)", () => {
  test("does not touch the microphone or audio until start is called", () => {
    const { result } = renderTuner();

    expect(result.current.status).toEqual({ kind: "idle" });
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  test("starts with one context, raw-mic constraints and the full audio graph", async () => {
    const { result } = renderTuner();

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ kind: "listening" });
    expect(FakeAudioContext.openInstances()).toHaveLength(1);
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expect(env.getUserMedia).toHaveBeenCalledWith({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    const context = FakeAudioContext.instances[0];
    expect(context?.audioWorklet.addModule).toHaveBeenCalledWith(
      "/worklets/pitch-processor.js",
    );
    expect(latestWorklet().processorName).toBe("pitch-processor");
    expect(connectedNodes().map((node) => node.kind).sort()).toEqual([
      "gain",
      "source",
      "worklet",
    ]);
    const silentGain = FakeAudioContext.nodes.find(
      (node) => node instanceof FakeGainNode,
    );
    expect(silentGain instanceof FakeGainNode ? silentGain.gain.value : null).toBe(0);
  });

  test("ignores a second start while the first is still starting", async () => {
    const { result } = renderTuner();

    await act(async () => {
      const first = result.current.start();
      const second = result.current.start();
      await Promise.all([first, second]);
    });

    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.openInstances()).toHaveLength(1);
  });

  test("pause releases tracks, nodes, worklet port and the context", async () => {
    const { result } = renderTuner();
    await act(() => result.current.start());

    act(() => result.current.pause("user"));

    expect(result.current.status).toEqual({ kind: "paused", reason: "user" });
    expectNothingLeaked();
  });

  test("ten start/pause cycles leave nothing open", async () => {
    const { result } = renderTuner();

    for (let cycle = 0; cycle < 10; cycle += 1) {
      await act(() => result.current.start());
      expect(FakeAudioContext.openInstances()).toHaveLength(1);
      act(() => result.current.pause("user"));
    }

    expect(env.getUserMedia).toHaveBeenCalledTimes(10);
    expectNothingLeaked();
  });

  test("unmount while listening releases everything", async () => {
    const { result, unmount } = renderTuner();
    await act(() => result.current.start());

    unmount();

    expectNothingLeaked();
  });

  test("a stream granted after unmount is stopped immediately", async () => {
    let grant: (stream: FakeMediaStream) => void = () => {};
    env.getUserMedia.mockImplementationOnce(
      () => new Promise((resolve) => {
        grant = resolve;
      }),
    );
    const { result, unmount } = renderTuner();

    let starting: Promise<void> = Promise.resolve();
    act(() => {
      starting = result.current.start();
    });
    await vi.waitFor(() => expect(env.getUserMedia).toHaveBeenCalled());
    unmount();
    grant(new FakeMediaStream());
    await starting;

    expectNothingLeaked();
  });

  test("start(stringIndex) runs the session in manual mode on that string", async () => {
    const { result } = renderTuner();
    const a2 = STRINGS[1];
    if (a2 === undefined) {
      throw new Error("missing A2");
    }

    await act(() => result.current.start(1));
    emitFrame(
      generateSineWave({
        frequencyHz: a2.frequency,
        sampleRate: 48000,
        length: 4096,
        amplitude: 0.1,
      }),
    );

    expect(result.current.tuning.highlightedStringIndex).toBe(1);
    expect(result.current.tuning.note?.name).toBe("A");
    expect(Math.abs(result.current.tuning.cents ?? 99)).toBeLessThan(2);
  });
});

describe("useTuner level meter (T21)", () => {
  test("publishes the level step, skips renders while it repeats, and clears on pause", async () => {
    let renders = 0;
    const { result } = renderHook(
      () => {
        renders += 1;
        return useTuner(AUTO);
      },
      { wrapper: StrictWrapper },
    );
    await act(() => result.current.start());
    expect(result.current.levelDb).toBe(LEVEL_METER_MIN_DB);

    const silence = new Float32Array(4096);
    // React may render once more before it starts bailing out of equal
    // updates; after that, steady silence must not render at all.
    for (let frame = 0; frame < 3; frame += 1) {
      emitFrame(silence);
    }
    const rendersAfterWarmUp = renders;
    for (let frame = 0; frame < 30; frame += 1) {
      emitFrame(silence);
    }
    expect(renders).toBe(rendersAfterWarmUp);

    emitFrame(
      generateSineWave({
        frequencyHz: 110,
        sampleRate: 48000,
        length: 4096,
        amplitude: 0.1 * Math.SQRT2,
      }),
    );
    expect(result.current.levelDb).toBe(-20);

    act(() => result.current.pause("user"));
    expect(result.current.levelDb).toBe(LEVEL_METER_MIN_DB);
  });
});

describe("useTuner string progress (T22)", () => {
  test("marks a string held in tune, keeps it across a pause and clears it on resetProgress", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { result } = renderTuner();
    await act(() => result.current.start());
    const d3 = STRINGS[2];
    if (d3 === undefined) {
      throw new Error("missing D3");
    }
    const frame = generateSineWave({
      frequencyHz: d3.frequency,
      sampleRate: 48000,
      length: 4096,
      amplitude: 0.1,
    });

    for (let nowMs = 1_043; nowMs <= 2_500; nowMs += 43) {
      now.mockReturnValue(nowMs);
      emitFrame(frame);
    }
    expect(result.current.progress.tuned).toEqual([false, false, true, false, false, false]);

    act(() => result.current.pause("user"));
    expect(result.current.progress.tunedCount).toBe(1);

    act(() => result.current.resetProgress());
    expect(result.current.progress.tunedCount).toBe(0);
  });
});

describe("useTuner errors", () => {
  test.each(MEDIA_ERROR_CASES)("maps %s to %s and releases the context", async (name, reason) => {
    env.getUserMedia.mockRejectedValueOnce(mediaError(name));
    const { result } = renderTuner();

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ kind: "error", reason });
    expectNothingLeaked();
  });

  test("can retry after permission is denied", async () => {
    env.getUserMedia.mockRejectedValueOnce(mediaError("NotAllowedError"));
    const { result } = renderTuner();
    await act(() => result.current.start());

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ kind: "listening" });
    expect(FakeAudioContext.openInstances()).toHaveLength(1);
  });

  test("reports an insecure context without asking for the microphone", async () => {
    vi.stubGlobal("isSecureContext", false);
    const { result } = renderTuner();

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ kind: "error", reason: "insecure-context" });
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(FakeAudioContext.instances).toHaveLength(0);
  });

  test("reports unsupported browsers without AudioWorklet", async () => {
    vi.stubGlobal("AudioWorkletNode", undefined);
    const { result } = renderTuner();

    await act(() => result.current.start());

    expect(result.current.status).toEqual({ kind: "error", reason: "unsupported" });
    expect(env.getUserMedia).not.toHaveBeenCalled();
  });

  test("an invalid worklet message fails the session and releases it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { result } = renderTuner();
    await act(() => result.current.start());

    act(() => latestWorklet().port.emit({ type: "frame", samples: [] }));

    expect(result.current.status).toEqual({ kind: "error", reason: "unsupported" });
    expectNothingLeaked();
  });
});

describe("useTuner pause reasons", () => {
  test("pauses when hidden and resumes on its own when visible again", async () => {
    const { result } = renderTuner();
    await act(() => result.current.start());

    act(() => env.setVisibility("hidden"));
    expect(result.current.status).toEqual({ kind: "paused", reason: "hidden" });
    expectNothingLeaked();

    await act(async () => {
      env.setVisibility("visible");
    });
    await vi.waitFor(() =>
      expect(result.current.status).toEqual({ kind: "listening" }),
    );
    expect(FakeAudioContext.openInstances()).toHaveLength(1);
  });

  test("asks for a tap when the context does not resume in time", async () => {
    const { result } = renderTuner();
    await act(() => result.current.start());
    act(() => env.setVisibility("hidden"));

    vi.useFakeTimers();
    FakeAudioContext.resumeBehavior = "hang";
    act(() => env.setVisibility("visible"));
    await act(() => vi.advanceTimersByTimeAsync(AUTO_RESUME_TIMEOUT_MS));

    expect(result.current.status).toEqual({ kind: "paused", reason: "resume-required" });
    expect(env.getUserMedia).toHaveBeenCalledTimes(1);
    expectNothingLeaked();
  });

  test("pauses when the context is interrupted (iOS call, Siri)", async () => {
    const { result } = renderTuner();
    await act(() => result.current.start());

    act(() => FakeAudioContext.instances[0]?.setState("interrupted"));

    expect(result.current.status).toEqual({ kind: "paused", reason: "interrupted" });
    expectNothingLeaked();
  });

  test("pauses after the idle timeout without a valid reading", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { result } = renderTuner();
    await act(() => result.current.start());
    const silence = new Float32Array(4096);

    now.mockReturnValue(1_000 + IDLE_TIMEOUT_MS - 1);
    emitFrame(silence);
    expect(result.current.status).toEqual({ kind: "listening" });

    now.mockReturnValue(1_000 + IDLE_TIMEOUT_MS);
    emitFrame(silence);
    expect(result.current.status).toEqual({ kind: "paused", reason: "inactivity" });
    expectNothingLeaked();
  });
});

describe("useTuner timing measurement (A9)", () => {
  test("does not measure unless asked", async () => {
    const { result } = renderTuner();
    await act(() => result.current.start());

    emitFrame(new Float32Array(4096));

    expect(result.current.timing).toBeNull();
  });

  test("publishes frame timing and keeps it across a pause", async () => {
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    const { result } = renderTuner(AUTO, { measureTiming: true });
    await act(() => result.current.start());

    emitFrame(new Float32Array(4096));
    expect(result.current.timing?.frames).toBe(1);
    expect(result.current.timing?.sampleRate).toBe(48000);

    now.mockReturnValue(1_500);
    emitFrame(new Float32Array(4096));
    expect(result.current.timing?.frames).toBe(1);

    now.mockReturnValue(2_000);
    emitFrame(new Float32Array(4096));
    expect(result.current.timing?.frames).toBe(3);

    act(() => result.current.pause("user"));
    expect(result.current.timing?.frames).toBe(3);
  });
});
