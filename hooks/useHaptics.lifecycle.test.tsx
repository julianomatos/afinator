// @vitest-environment jsdom
import { StrictMode, type ReactNode } from "react";
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { isPitchDetectionSuspended, suspendPitchDetectionUntil } from "@/hooks/audio-context";
import { useHaptics } from "@/hooks/useHaptics";
import { HAPTIC_DETECTION_TAIL_MS, HAPTIC_PULSE_MS } from "@/lib/audio/constants";
import type { TuningProgress } from "@/lib/audio/tuning-progress";

function StrictWrapper({ children }: { readonly children: ReactNode }) {
  return <StrictMode>{children}</StrictMode>;
}

function progress(...tuned: boolean[]): TuningProgress {
  return { tuned, tunedCount: tuned.filter(Boolean).length, nextStringIndex: null };
}

function installVibrate() {
  const vibrate = vi.fn((_pattern: number | number[]) => true);
  Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
  return vibrate;
}

function renderHaptics(initial: TuningProgress, enabled = true) {
  return renderHook(({ value, on }) => useHaptics(value, on), {
    initialProps: { value: initial, on: enabled },
    wrapper: StrictWrapper,
  });
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "vibrate");
  suspendPitchDetectionUntil(0);
});

describe("A18 — useHaptics", () => {
  test("one pulse per newly marked string, none on mount, unmark or reset", () => {
    const vibrate = installVibrate();
    const { result, rerender } = renderHaptics(progress(false, false, false));
    expect(result.current.supported).toBe(true);
    expect(vibrate).not.toHaveBeenCalled();

    rerender({ value: progress(true, false, false), on: true });
    rerender({ value: progress(true, false, false), on: true });
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith(HAPTIC_PULSE_MS);

    rerender({ value: progress(true, true, false), on: true });
    expect(vibrate).toHaveBeenCalledTimes(2);

    rerender({ value: progress(false, true, false), on: true });
    rerender({ value: progress(false, false, false), on: true });
    expect(vibrate).toHaveBeenCalledTimes(2);

    // Marking again after an unmark is a new marking.
    rerender({ value: progress(true, false, false), on: true });
    expect(vibrate).toHaveBeenCalledTimes(3);
  });

  test("suspends detection during the pulse and its tail", () => {
    installVibrate();
    vi.spyOn(performance, "now").mockReturnValue(10_000);
    const { rerender } = renderHaptics(progress(false, false));

    rerender({ value: progress(false, true), on: true });

    const end = 10_000 + HAPTIC_PULSE_MS + HAPTIC_DETECTION_TAIL_MS;
    expect(isPitchDetectionSuspended(end - 1)).toBe(true);
    expect(isPitchDetectionSuspended(end)).toBe(false);
  });

  test("disabled: no pulse and no suspension", () => {
    const vibrate = installVibrate();
    vi.spyOn(performance, "now").mockReturnValue(10_000);
    const { rerender } = renderHaptics(progress(false), false);

    rerender({ value: progress(true), on: false });

    expect(vibrate).not.toHaveBeenCalled();
    expect(isPitchDetectionSuspended(10_001)).toBe(false);
  });

  test("without navigator.vibrate: unsupported and nothing fails", () => {
    expect("vibrate" in navigator).toBe(false);
    const { result, rerender } = renderHaptics(progress(false));

    expect(() => rerender({ value: progress(true), on: true })).not.toThrow();
    expect(result.current.supported).toBe(false);
    expect(isPitchDetectionSuspended(performance.now())).toBe(false);
  });
});
