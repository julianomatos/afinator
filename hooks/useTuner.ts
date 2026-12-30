"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  AUTO_RESUME_TIMEOUT_MS,
  DEBUG_TIMING_REFRESH_MS,
  LEVEL_METER_MIN_DB,
} from "@/lib/audio/constants";
import { TunerFramePipeline } from "@/lib/audio/frame-pipeline";
import { TuningProgressTracker, type TuningProgress } from "@/lib/audio/tuning-progress";
import {
  FrameTimingStats,
  type FrameTimingSnapshot,
} from "@/lib/audio/frame-timing";
import { isWorkletFrame } from "@/lib/audio/messages";
import { STRINGS } from "@/lib/audio/pitch";
import type { TunerMode, TuningState } from "@/lib/audio/tuning-state";
import {
  isPitchDetectionSuspended,
  sharedAudioContextManager,
  type AudioContextLease,
} from "@/hooks/audio-context";

export type TunerErrorReason =
  | "permission-denied"
  | "no-device"
  | "unsupported"
  | "insecure-context";

export type TunerStatus =
  | { kind: "idle" }
  | { kind: "requesting" }
  | { kind: "listening" }
  | {
      kind: "paused";
      reason:
        | "user"
        | "hidden"
        | "inactivity"
        | "resume-required"
        | "interrupted";
    }
  | { kind: "error"; reason: TunerErrorReason };

export interface UseTunerResult {
  readonly status: TunerStatus;
  readonly tuning: TuningState;
  /** Quantized input level in dBFS (spec.md RF13); LEVEL_METER_MIN_DB when not listening. */
  readonly levelDb: number;
  /** Strings marked as tuned in this page session (spec.md RF10); survives pauses. */
  readonly progress: TuningProgress;
  /** Clears every mark ("Recomeçar"). */
  readonly resetProgress: () => void;
  /** Per-frame analysis timing; null unless `measureTiming` is on. */
  readonly timing: FrameTimingSnapshot | null;
  readonly start: (stringIndex?: number) => Promise<void>;
  readonly pause: (
    reason?: "user" | "hidden" | "inactivity" | "interrupted",
  ) => void;
}

const MICROPHONE_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: 1,
  },
};

const NO_PROGRESS: TuningProgress = new TuningProgressTracker().progress;

const NO_TUNING_SIGNAL: TuningState = {
  status: "no-signal",
  frequency: null,
  note: null,
  cents: null,
  direction: null,
  confidence: null,
  highlightedStringIndex: null,
};

export interface UseTunerOptions {
  /** Measures analysis time per frame (criterion A9). Off: no extra work per frame. */
  readonly measureTiming?: boolean;
  /** Setting `autoAdvance` (spec.md RF11). */
  readonly autoAdvance?: boolean;
  /** Called when the Manual lock advances automatically; the owner must set this mode. */
  readonly onAutoAdvance?: (stringIndex: number) => void;
}

/** Connects microphone capture and the worklet to the pure DSP pipeline. */
export function useTuner(
  mode: TunerMode,
  { measureTiming = false, autoAdvance = false, onAutoAdvance }: UseTunerOptions = {},
): UseTunerResult {
  const [status, setStatus] = useState<TunerStatus>({ kind: "idle" });
  const [tuning, setTuning] = useState<TuningState>(NO_TUNING_SIGNAL);
  const [levelDb, setLevelDb] = useState(LEVEL_METER_MIN_DB);
  const [progress, setProgress] = useState<TuningProgress>(NO_PROGRESS);
  const [timing, setTiming] = useState<FrameTimingSnapshot | null>(null);
  const measureTimingRef = useRef(measureTiming);
  const autoAdvanceRef = useRef(autoAdvance);
  const onAutoAdvanceRef = useRef(onAutoAdvance);
  const timingStatsRef = useRef<FrameTimingStats | null>(null);
  const timingPublishedAtRef = useRef(Number.NEGATIVE_INFINITY);
  const statusRef = useRef<TunerStatus>({ kind: "idle" });
  const modeRef = useRef(mode);
  const sessionIdRef = useRef(0);
  const startingRef = useRef(false);
  const contextLeaseRef = useRef<AudioContextLease | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const workletRef = useRef<AudioWorkletNode | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const contextStateChangeRef = useRef<(() => void) | null>(null);
  const pipelineRef = useRef<TunerFramePipeline | null>(null);

  if (pipelineRef.current === null) {
    pipelineRef.current = new TunerFramePipeline();
  }

  const updateStatus = useCallback((nextStatus: TunerStatus) => {
    statusRef.current = nextStatus;
    setStatus(nextStatus);
  }, []);

  const releaseAudioResources = useCallback((clearTuning: boolean) => {
    const worklet = workletRef.current;
    workletRef.current = null;
    if (worklet !== null) {
      worklet.port.onmessage = null;
      worklet.port.close();
      worklet.disconnect();
    }

    const source = sourceRef.current;
    sourceRef.current = null;
    source?.disconnect();

    const silentGain = silentGainRef.current;
    silentGainRef.current = null;
    silentGain?.disconnect();

    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());

    const contextLease = contextLeaseRef.current;
    contextLeaseRef.current = null;
    const stateChangeHandler = contextStateChangeRef.current;
    contextStateChangeRef.current = null;
    if (contextLease !== null) {
      const context = contextLease.context;
      if (stateChangeHandler !== null) {
        context.removeEventListener("statechange", stateChangeHandler);
      }
      contextLease.release();
    }

    pipelineRef.current?.reset();
    setLevelDb(LEVEL_METER_MIN_DB);
    if (clearTuning) {
      setTuning(NO_TUNING_SIGNAL);
    }
  }, []);

  const failSession = useCallback(
    (
      sessionId: number,
      reason: TunerErrorReason,
      error: unknown,
    ): void => {
      if (sessionIdRef.current !== sessionId) {
        return;
      }
      sessionIdRef.current += 1;
      startingRef.current = false;
      if (reason === "unsupported") {
        console.error("Unable to start tuner audio capture.", error);
      }
      releaseAudioResources(true);
      updateStatus({ kind: "error", reason });
    },
    [releaseAudioResources, updateStatus],
  );

  const pause = useCallback(
    (
      reason:
        | "user"
        | "hidden"
        | "inactivity"
        | "interrupted" = "user",
    ) => {
      const currentKind = statusRef.current.kind;
      if (currentKind !== "listening" && currentKind !== "requesting") {
        return;
      }

      sessionIdRef.current += 1;
      startingRef.current = false;
      releaseAudioResources(true);
      updateStatus({ kind: "paused", reason });
    },
    [releaseAudioResources, updateStatus],
  );

  const start = useCallback(async (stringIndex?: number) => {
    if (startingRef.current || statusRef.current.kind === "listening") {
      return;
    }
    if (stringIndex !== undefined) {
      const selectedString = STRINGS[stringIndex];
      if (selectedString === undefined) {
        throw new RangeError("stringIndex is outside standard tuning");
      }
      modeRef.current = { kind: "manual", stringIndex };
    } else if (statusRef.current.kind === "idle") {
      modeRef.current = { kind: "auto" };
    }
    const automaticResume =
      statusRef.current.kind === "paused" &&
      statusRef.current.reason === "hidden" &&
      stringIndex === undefined;
    if (typeof window === "undefined" || typeof navigator === "undefined") {
      updateStatus({ kind: "error", reason: "unsupported" });
      return;
    }
    if (!window.isSecureContext) {
      updateStatus({ kind: "error", reason: "insecure-context" });
      return;
    }
    if (
      typeof window.AudioContext !== "function" ||
      typeof AudioWorkletNode === "undefined" ||
      typeof navigator.mediaDevices?.getUserMedia !== "function"
    ) {
      updateStatus({ kind: "error", reason: "unsupported" });
      return;
    }

    startingRef.current = true;
    const sessionId = sessionIdRef.current + 1;
    sessionIdRef.current = sessionId;
    updateStatus({ kind: "requesting" });
    releaseAudioResources(true);

    let stage: "audio-context" | "worklet" | "microphone" = "audio-context";
    try {
      const contextLease = sharedAudioContextManager.acquire();
      contextLeaseRef.current = contextLease;
      const context = contextLease.context;

      const onContextStateChange = () => {
        const contextState: string = context.state;
        if (
          contextState === "interrupted" &&
          sessionIdRef.current === sessionId
        ) {
          pause("interrupted");
        }
      };
      contextStateChangeRef.current = onContextStateChange;
      context.addEventListener("statechange", onContextStateChange);

      if (automaticResume) {
        const resumed = await resumeAudioContextWithTimeout(
          context,
          AUTO_RESUME_TIMEOUT_MS,
        );
        if (sessionIdRef.current !== sessionId) {
          return;
        }
        if (!resumed) {
          sessionIdRef.current += 1;
          startingRef.current = false;
          releaseAudioResources(true);
          updateStatus({ kind: "paused", reason: "resume-required" });
          return;
        }
      } else {
        await context.resume();
      }
      if (sessionIdRef.current !== sessionId) {
        return;
      }

      if (typeof context.audioWorklet?.addModule !== "function") {
        throw new Error("AudioWorklet is unavailable");
      }
      stage = "worklet";
      await context.audioWorklet.addModule("/worklets/pitch-processor.js");
      if (sessionIdRef.current !== sessionId) {
        return;
      }

      stage = "microphone";
      const stream =
        await navigator.mediaDevices.getUserMedia(MICROPHONE_CONSTRAINTS);
      if (sessionIdRef.current !== sessionId) {
        stopMediaStream(stream);
        return;
      }
      streamRef.current = stream;
      stage = "worklet";

      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack === undefined) {
        failSession(
          sessionId,
          "no-device",
          new Error("Microphone stream did not contain an audio track"),
        );
        return;
      }
      warnIfAudioConstraintsWereIgnored(audioTrack);

      const source = context.createMediaStreamSource(stream);
      sourceRef.current = source;
      const worklet = new AudioWorkletNode(context, "pitch-processor");
      workletRef.current = worklet;
      const silentGain = context.createGain();
      silentGainRef.current = silentGain;
      silentGain.gain.value = 0;

      worklet.port.onmessage = (event: MessageEvent<unknown>) => {
        if (sessionIdRef.current !== sessionId) {
          return;
        }
        if (!isWorkletFrame(event.data)) {
          failSession(
            sessionId,
            "unsupported",
            new Error("AudioWorklet sent an invalid frame"),
          );
          return;
        }

        const pipeline = pipelineRef.current;
        if (pipeline === null) {
          return;
        }
        try {
          const nowMs = performance.now();
          const result = pipeline.process({
            samples: event.data.samples,
            sampleRate: event.data.sampleRate,
            nowMs,
            mode: modeRef.current,
            detectionSuspended: isPitchDetectionSuspended(nowMs),
            autoAdvance: autoAdvanceRef.current,
          });
          if (result.advanceTo !== null) {
            // Frames arrive before React re-renders with the new mode.
            modeRef.current = { kind: "manual", stringIndex: result.advanceTo };
            onAutoAdvanceRef.current?.(result.advanceTo);
          }
          if (measureTimingRef.current) {
            const finishedAtMs = performance.now();
            timingStatsRef.current ??= new FrameTimingStats();
            timingStatsRef.current.record({
              durationMs: finishedAtMs - nowMs,
              nowMs,
              sampleRate: event.data.sampleRate,
              gateOpen: result.gateOpen,
              accepted: result.hasValidReading,
            });
            if (
              finishedAtMs - timingPublishedAtRef.current >=
              DEBUG_TIMING_REFRESH_MS
            ) {
              timingPublishedAtRef.current = finishedAtMs;
              setTiming(timingStatsRef.current.snapshot());
            }
          }
          // Same reference when unchanged (e.g. silence), so React skips the render.
          setTuning(result.tuning);
          // A number: an unchanged step is skipped by React like the same reference.
          setLevelDb(result.levelDb);
          setProgress(result.progress);
          if (result.shouldPause) {
            pause("inactivity");
          }
        } catch (error: unknown) {
          failSession(sessionId, "unsupported", error);
        }
      };

      source.connect(worklet);
      worklet.connect(silentGain);
      silentGain.connect(context.destination);
      pipelineRef.current?.start(performance.now());
      updateStatus({ kind: "listening" });
    } catch (error: unknown) {
      if (sessionIdRef.current !== sessionId) {
        return;
      }
      if (automaticResume && stage === "audio-context") {
        sessionIdRef.current += 1;
        startingRef.current = false;
        releaseAudioResources(true);
        updateStatus({ kind: "paused", reason: "resume-required" });
        return;
      }
      const mediaReason =
        stage === "microphone" ? getMediaErrorReason(error) : null;
      failSession(sessionId, mediaReason ?? "unsupported", error);
    } finally {
      if (sessionIdRef.current === sessionId) {
        startingRef.current = false;
      }
    }
  }, [failSession, pause, releaseAudioResources, updateStatus]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    measureTimingRef.current = measureTiming;
  }, [measureTiming]);

  useEffect(() => {
    autoAdvanceRef.current = autoAdvance;
    onAutoAdvanceRef.current = onAutoAdvance;
  }, [autoAdvance, onAutoAdvance]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        pause("hidden");
      } else if (
        statusRef.current.kind === "paused" &&
        statusRef.current.reason === "hidden"
      ) {
        void start().catch((error: unknown) => {
          console.error("Não foi possível retomar o afinador.", error);
        });
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      sessionIdRef.current += 1;
      startingRef.current = false;
      releaseAudioResources(false);
    };
  }, [pause, releaseAudioResources, start]);

  const resetProgress = useCallback(() => {
    const pipeline = pipelineRef.current;
    if (pipeline !== null) {
      setProgress(pipeline.resetProgress());
    }
  }, []);

  return { status, tuning, levelDb, progress, resetProgress, timing, start, pause };
}

/** Maps browser media-capture exceptions to the public tuner error states. */
export function getMediaErrorReason(error: unknown): TunerErrorReason | null {
  if (
    typeof error !== "object" ||
    error === null ||
    !("name" in error) ||
    typeof error.name !== "string"
  ) {
    return null;
  }

  switch (error.name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
      return "permission-denied";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "no-device";
    case "NotSupportedError":
      return "unsupported";
    default:
      return null;
  }
}

function stopMediaStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) {
    track.stop();
  }
}

function resumeAudioContextWithTimeout(
  context: AudioContext,
  timeoutMs: number,
): Promise<boolean> {
  if (context.state === "running") {
    return Promise.resolve(true);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (resumed: boolean) => {
      if (settled) {
        return;
      }
      settled = true;
      window.clearTimeout(timeoutId);
      context.removeEventListener("statechange", handleStateChange);
      resolve(resumed);
    };
    const handleStateChange = () => {
      if (context.state === "running") {
        finish(true);
      }
    };
    const timeoutId = window.setTimeout(
      () => finish(context.state === "running"),
      timeoutMs,
    );
    context.addEventListener("statechange", handleStateChange);

    void context.resume().then(
      () => handleStateChange(),
      (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutId);
        context.removeEventListener("statechange", handleStateChange);
        reject(error);
      },
    );
    handleStateChange();
  });
}

function warnIfAudioConstraintsWereIgnored(track: MediaStreamTrack): void {
  if (process.env.NODE_ENV === "production") {
    return;
  }

  const settings = track.getSettings();
  const ignored: string[] = [];
  if (settings.echoCancellation !== false) {
    ignored.push("echoCancellation");
  }
  if (settings.noiseSuppression !== false) {
    ignored.push("noiseSuppression");
  }
  if (settings.autoGainControl !== false) {
    ignored.push("autoGainControl");
  }
  if (settings.channelCount !== 1) {
    ignored.push("channelCount");
  }
  if (ignored.length > 0) {
    console.warn(
      `The browser did not honor requested microphone settings: ${ignored.join(", ")}`,
    );
  }
}
