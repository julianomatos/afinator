"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import { extendPitchDetectionSuspension } from "@/hooks/audio-context";
import { HAPTIC_DETECTION_TAIL_MS, HAPTIC_PULSE_MS } from "@/lib/audio/constants";
import { newlyTunedStrings, type TuningProgress } from "@/lib/audio/tuning-progress";

export interface UseHapticsResult {
  /** `navigator.vibrate` exists. Always false on the server and during hydration. */
  readonly supported: boolean;
}

/** Vibration support never changes during the page's life: nothing to subscribe to. */
function subscribeToStaticValue(): () => void {
  return () => {};
}

function canVibrate(): boolean {
  return typeof navigator !== "undefined" && typeof navigator.vibrate === "function";
}

/**
 * One vibration pulse each time a string gets its ✓ (spec.md RF14), while
 * `enabled`. Detection is suspended during the pulse and its tail, through
 * the same mechanism as the reference tone. Without support nothing happens.
 */
export function useHaptics(progress: TuningProgress, enabled: boolean): UseHapticsResult {
  // Server snapshot is false, so hydration matches; the client reads the real value after.
  const supported = useSyncExternalStore(subscribeToStaticValue, canVibrate, () => false);
  const previousTunedRef = useRef(progress.tuned);

  useEffect(() => {
    const marked = newlyTunedStrings(previousTunedRef.current, progress.tuned);
    previousTunedRef.current = progress.tuned;
    if (!enabled || marked.length === 0 || !canVibrate()) {
      return;
    }
    extendPitchDetectionSuspension(
      performance.now() + HAPTIC_PULSE_MS + HAPTIC_DETECTION_TAIL_MS,
    );
    try {
      navigator.vibrate(HAPTIC_PULSE_MS);
    } catch (error: unknown) {
      console.warn("Não foi possível vibrar.", error);
    }
  }, [enabled, progress.tuned]);

  return { supported };
}
