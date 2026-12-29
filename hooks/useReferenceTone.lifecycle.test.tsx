// @vitest-environment jsdom
import { StrictMode, type ReactNode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  isPitchDetectionSuspended,
  suspendPitchDetectionUntil,
} from "@/hooks/audio-context";
import {
  connectedNodes,
  FakeAudioContext,
  FakeOscillatorNode,
  installFakeWebAudio,
  liveTracks,
  type FakeEnvironment,
  type FakeGainNode,
} from "@/hooks/test-utils/fake-web-audio";
import { useReferenceTone } from "@/hooks/useReferenceTone";
import { useTuner } from "@/hooks/useTuner";
import {
  REFERENCE_TONE_ATTACK_MS,
  REFERENCE_TONE_DETECTION_TAIL_MS,
  REFERENCE_TONE_DURATION_MS,
  REFERENCE_TONE_GAIN,
  REFERENCE_TONE_RELEASE_MS,
} from "@/lib/audio/constants";
import { STRINGS } from "@/lib/audio/pitch";

const NOW_MS = 10_000;
const ATTACK_S = REFERENCE_TONE_ATTACK_MS / 1000;
const DURATION_S = REFERENCE_TONE_DURATION_MS / 1000;
const RELEASE_S = REFERENCE_TONE_RELEASE_MS / 1000;

function StrictWrapper({ children }: { readonly children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function renderTone() {
  return renderHook(() => useReferenceTone(), { wrapper: StrictWrapper });
}

function stringFrequency(stringIndex: number): number {
  const string = STRINGS[stringIndex];
  if (string === undefined) {
    throw new RangeError("unknown string");
  }
  return string.frequency;
}

function latestOscillator(): FakeOscillatorNode {
  const oscillator = FakeOscillatorNode.instances.at(-1);
  if (oscillator === undefined) {
    throw new Error("no oscillator was created");
  }
  return oscillator;
}

function toneGain(): FakeGainNode {
  const gain = FakeAudioContext.nodes.find(
    (node): node is FakeGainNode => node.kind === "gain",
  );
  if (gain === undefined) {
    throw new Error("no gain node was created");
  }
  return gain;
}

function expectToneReleased(): void {
  expect(FakeAudioContext.openInstances()).toHaveLength(0);
  expect(connectedNodes()).toHaveLength(0);
}

let env: FakeEnvironment;

beforeEach(() => {
  env = installFakeWebAudio();
  suspendPitchDetectionUntil(0);
  vi.spyOn(performance, "now").mockReturnValue(NOW_MS);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  // Unmount only schedules the fade-out; a real browser then fires `ended`.
  // Simulate it so no lease of the shared context leaks into the next test.
  for (const oscillator of FakeOscillatorNode.instances) {
    oscillator.end();
  }
  expect(FakeAudioContext.openInstances()).toHaveLength(0);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("useReferenceTone playback", () => {
  test("plays without the microphone through a single context", async () => {
    const { result } = renderTone();

    await act(() => result.current.play(stringFrequency(0)));

    expect(result.current.isPlaying).toBe(true);
    expect(env.getUserMedia).not.toHaveBeenCalled();
    expect(FakeAudioContext.openInstances()).toHaveLength(1);
    expect(latestOscillator().frequency.events).toEqual([
      { type: "set", value: stringFrequency(0), time: 0 },
    ]);
  });

  test("adds harmonics to low strings and keeps high strings pure", async () => {
    const { result } = renderTone();

    await act(() => result.current.play(stringFrequency(0)));
    expect(Array.from(latestOscillator().wave?.imag ?? [])).toEqual(
      [0, 1, 0.6, 0.35, 0.2].map(Math.fround),
    );
    await act(async () => {
      result.current.stop();
      latestOscillator().end();
    });

    await act(() => result.current.play(stringFrequency(3)));
    expect(Array.from(latestOscillator().wave?.imag ?? [])).toEqual([0, 1]);
  });

  test("ramps in and out instead of starting or stopping at full gain", async () => {
    const { result } = renderTone();

    await act(() => result.current.play(stringFrequency(1)));

    expect(toneGain().gain.events).toEqual([
      { type: "set", value: 0, time: 0 },
      { type: "linear", value: REFERENCE_TONE_GAIN, time: ATTACK_S },
      { type: "set", value: REFERENCE_TONE_GAIN, time: DURATION_S },
      { type: "linear", value: 0, time: DURATION_S + RELEASE_S },
    ]);
    const oscillator = latestOscillator();
    expect(oscillator.startedAt).toBe(0);
    expect(oscillator.stopAt).toBeCloseTo(DURATION_S + RELEASE_S, 9);
  });

  test("suspends detection during the tone and for the tail after it", async () => {
    const { result } = renderTone();

    await act(() => result.current.play(stringFrequency(0)));

    const toneEndMs = NOW_MS + REFERENCE_TONE_DURATION_MS + REFERENCE_TONE_RELEASE_MS;
    expect(isPitchDetectionSuspended(NOW_MS)).toBe(true);
    expect(
      isPitchDetectionSuspended(toneEndMs + REFERENCE_TONE_DETECTION_TAIL_MS - 1),
    ).toBe(true);
    expect(
      isPitchDetectionSuspended(toneEndMs + REFERENCE_TONE_DETECTION_TAIL_MS),
    ).toBe(false);
  });

  test("rejects invalid frequencies without opening a context", async () => {
    const { result } = renderTone();

    await expect(result.current.play(0)).rejects.toThrow(RangeError);
    expect(FakeAudioContext.instances).toHaveLength(0);
  });
});

describe("useReferenceTone stopping and release", () => {
  test("releases nodes and the context when the tone ends on its own", async () => {
    const { result } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));

    vi.mocked(performance.now).mockReturnValue(NOW_MS + 4_080);
    act(() => latestOscillator().end());

    expect(result.current.isPlaying).toBe(false);
    expectToneReleased();
    expect(isPitchDetectionSuspended(NOW_MS + 4_080 + REFERENCE_TONE_DETECTION_TAIL_MS - 1)).toBe(true);
    expect(isPitchDetectionSuspended(NOW_MS + 4_080 + REFERENCE_TONE_DETECTION_TAIL_MS)).toBe(false);
  });

  test("stopping early fades out over the release time, then releases", async () => {
    const { result } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));
    const context = FakeAudioContext.instances[0];
    if (context === undefined) {
      throw new Error("missing context");
    }
    context.currentTime = 1.5;

    act(() => result.current.stop());

    const events = toneGain().gain.events.slice(4);
    expect(events[0]).toEqual({ type: "cancel", time: 1.5 });
    expect(events[1]).toMatchObject({ type: "target", value: 0, time: 1.5 });
    expect(latestOscillator().stopAt).toBeCloseTo(1.5 + RELEASE_S, 9);
    expect(result.current.isPlaying).toBe(true);

    act(() => latestOscillator().end());
    expect(result.current.isPlaying).toBe(false);
    expectToneReleased();
  });

  test("playing again while a tone plays acts as stop", async () => {
    const { result } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));

    await act(() => result.current.play(stringFrequency(1)));

    expect(FakeOscillatorNode.instances).toHaveLength(1);
    expect(toneGain().gain.events.at(-1)).toMatchObject({ type: "target", value: 0 });
  });

  test("hiding the page stops the tone", async () => {
    const { result } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));

    act(() => env.setVisibility("hidden"));
    act(() => latestOscillator().end());

    expect(result.current.isPlaying).toBe(false);
    expectToneReleased();
  });

  test("an interrupted context releases the tone immediately", async () => {
    const { result } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));

    act(() => FakeAudioContext.instances[0]?.setState("interrupted"));

    expect(result.current.isPlaying).toBe(false);
    expect(connectedNodes()).toHaveLength(0);
  });

  test("unmounting fades the tone out and releases the context", async () => {
    const { result, unmount } = renderTone();
    await act(() => result.current.play(stringFrequency(0)));

    unmount();
    expect(toneGain().gain.events.at(-1)).toMatchObject({ type: "target", value: 0 });
    latestOscillator().end();

    expectToneReleased();
  });
});

describe("reference tone and microphone share one context", () => {
  test("pausing the microphone keeps the tone; the context closes after both", async () => {
    const { result } = renderHook(
      () => ({ tuner: useTuner({ kind: "auto" }), tone: useReferenceTone() }),
      { wrapper: StrictWrapper },
    );

    await act(() => result.current.tuner.start());
    await act(() => result.current.tone.play(stringFrequency(0)));
    expect(FakeAudioContext.instances).toHaveLength(1);

    act(() => result.current.tuner.pause("user"));
    expect(liveTracks()).toHaveLength(0);
    expect(result.current.tone.isPlaying).toBe(true);
    expect(FakeAudioContext.openInstances()).toHaveLength(1);

    act(() => latestOscillator().end());
    expectToneReleased();
  });
});
