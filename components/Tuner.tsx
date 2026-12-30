"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import { ActionBar } from "@/components/ActionBar";
import { DebugTimingPanel } from "@/components/DebugTimingPanel";
import { LevelMeter } from "@/components/LevelMeter";
import { ProgressRow } from "@/components/ProgressRow";
import { SettingsSheet, type SettingsPatch } from "@/components/SettingsSheet";
import { StringSelector } from "@/components/StringSelector";
import { TunerMeter } from "@/components/TunerMeter";
import { useHaptics } from "@/hooks/useHaptics";
import { useReferenceTone } from "@/hooks/useReferenceTone";
import { useTuner } from "@/hooks/useTuner";
import { useWakeLock } from "@/hooks/useWakeLock";
import { STRINGS } from "@/lib/audio/pitch";
import type { TunerMode } from "@/lib/audio/tuning-state";
import {
  DEFAULT_SETTINGS,
  type Settings,
  isSameMode,
  readSettings,
  writeSettings,
} from "@/lib/settings";
import { getTunerStatusMessage } from "@/components/tuner-utils";
import { formatNoteName, pitchClassOf } from "@/lib/note-names";
import { getStringSelectionMode } from "@/components/StringSelector";

interface SettingsSnapshot {
  readonly settings: Settings;
  /** False until storage has been read in an effect (never during rendering). */
  readonly loaded: boolean;
}

interface SettingsStore {
  readonly getSnapshot: () => SettingsSnapshot;
  readonly getServerSnapshot: () => SettingsSnapshot;
  readonly subscribe: (listener: () => void) => () => void;
  readonly setMode: (mode: TunerMode) => void;
  readonly update: (patch: SettingsPatch) => void;
  readonly hydrate: (settings: Settings) => void;
}

const INITIAL_SETTINGS_SNAPSHOT: SettingsSnapshot = {
  settings: DEFAULT_SETTINGS,
  loaded: false,
};

function createSettingsStore(): SettingsStore {
  let snapshot = INITIAL_SETTINGS_SNAPSHOT;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => INITIAL_SETTINGS_SNAPSHOT,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setMode: (mode) => {
      if (isSameMode(snapshot.settings.lastMode, mode)) {
        return;
      }
      snapshot = { ...snapshot, settings: { ...snapshot.settings, lastMode: mode } };
      notify();
    },
    update: (patch) => {
      const settings: Settings = { ...snapshot.settings, ...patch };
      const keys: ReadonlyArray<keyof SettingsPatch> = ["notation", "haptics", "autoAdvance"];
      if (keys.every((key) => settings[key] === snapshot.settings[key])) {
        return;
      }
      snapshot = { ...snapshot, settings };
      notify();
    },
    hydrate: (settings) => {
      // Strict Mode runs the read effect twice: the second read keeps the snapshot.
      if (snapshot.loaded) {
        return;
      }
      snapshot = { settings, loaded: true };
      notify();
    },
  };
}

/** The debug flag never changes during the page's life, so there is nothing to subscribe to. */
function subscribeToStaticValue(): () => void {
  return () => {};
}

/** Diagnostic panel for criterion A9: open the app with `?debug` in the URL. */
function readDebugFlag(): boolean {
  return new URLSearchParams(window.location.search).has("debug");
}

export function Tuner() {
  const [settingsStore] = useState(createSettingsStore);
  const { settings, loaded: settingsLoaded } = useSyncExternalStore(
    settingsStore.subscribe,
    settingsStore.getSnapshot,
    settingsStore.getServerSnapshot,
  );
  const mode = settings.lastMode;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsOpenerRef = useRef<HTMLButtonElement>(null);
  const lowestStringRef = useRef<HTMLButtonElement>(null);
  const [referenceToneError, setReferenceToneError] = useState<string | null>(
    null,
  );
  const debugEnabled = useSyncExternalStore(
    subscribeToStaticValue,
    readDebugFlag,
    () => false,
  );
  const handleAutoAdvance = useCallback(
    (stringIndex: number) => settingsStore.setMode({ kind: "manual", stringIndex }),
    [settingsStore],
  );
  const { status, tuning, levelDb, progress, resetProgress, timing, start, pause } = useTuner(mode, {
    measureTiming: debugEnabled,
    autoAdvance: settings.autoAdvance,
    onAutoAdvance: handleAutoAdvance,
  });
  const { isPlaying, play, stop } = useReferenceTone();
  useWakeLock(status.kind === "listening");
  const { supported: hapticsSupported } = useHaptics(progress, settings.haptics);

  const targetString =
    mode.kind === "manual"
      ? STRINGS[mode.stringIndex]
      : tuning.highlightedStringIndex === null
        ? undefined
        : STRINGS[tuning.highlightedStringIndex];

  useEffect(() => {
    try {
      settingsStore.hydrate(readSettings(window.localStorage));
    } catch (error: unknown) {
      console.warn("Não foi possível restaurar os ajustes.", error);
      settingsStore.hydrate(DEFAULT_SETTINGS);
    }
  }, [settingsStore]);

  useEffect(() => {
    if (!settingsLoaded) {
      return;
    }
    try {
      writeSettings(window.localStorage, settings);
    } catch (error: unknown) {
      console.warn("Não foi possível salvar os ajustes.", error);
    }
  }, [settings, settingsLoaded]);

  const handleStart = useCallback((stringIndex?: number) => {
    if (
      status.kind === "requesting" ||
      status.kind === "listening" ||
      (status.kind === "error" &&
        (status.reason === "unsupported" ||
          status.reason === "insecure-context"))
    ) {
      return;
    }
    if (stringIndex !== undefined) {
      settingsStore.setMode({ kind: "manual", stringIndex });
    } else if (status.kind === "idle") {
      settingsStore.setMode({ kind: "auto" });
    }
    void start(stringIndex).catch((error: unknown) => {
      console.error("Não foi possível iniciar o afinador.", error);
    });
  }, [settingsStore, start, status]);

  const handleStringSelect = useCallback(
    (stringIndex: number) => {
      if (status.kind === "listening" || status.kind === "requesting") {
        settingsStore.setMode(
          getStringSelectionMode(mode, stringIndex),
        );
        return;
      }
      handleStart(stringIndex);
    },
    [handleStart, mode, settingsStore, status.kind],
  );

  const handleReferenceToneToggle = useCallback(() => {
    setReferenceToneError(null);
    if (isPlaying) {
      stop();
      return;
    }
    if (targetString === undefined) {
      return;
    }
    void play(targetString.frequency).catch((error: unknown) => {
      console.error("Não foi possível tocar a nota de referência.", error);
      setReferenceToneError("Não foi possível reproduzir a nota de referência.");
    });
  }, [isPlaying, play, stop, targetString]);

  const nextString =
    progress.nextStringIndex === null ? undefined : STRINGS[progress.nextStringIndex];
  const allTuned =
    progress.tuned.length > 0 && progress.tunedCount === progress.tuned.length;
  const statusMessage = getTunerStatusMessage(status, isPlaying, {
    nextString:
      nextString === undefined
        ? null
        : {
            stringNumber: nextString.stringNumber,
            noteName: formatNoteName(pitchClassOf(nextString.midi), settings.notation),
          },
    allTuned,
  });
  const statusColor =
    !isPlaying && status.kind === "listening" && nextString === undefined && allTuned
      ? "font-semibold text-emerald-500"
      : isPlaying || status.kind === "listening"
      ? "text-emerald-400"
      : status.kind === "error"
        ? "text-red-400"
        : "text-zinc-400";
  const startActionLabel =
    status.kind === "idle"
      ? "Toque para afinar"
      : status.kind === "paused"
        ? status.reason === "user"
          ? "Toque para afinar"
          : "Toque para retomar"
        : status.kind === "error" &&
            (status.reason === "permission-denied" ||
              status.reason === "no-device")
          ? "Tentar novamente"
          : null;

  return (
    <main className="flex min-h-dvh flex-col bg-[#09090B] px-4 py-4 text-zinc-50 [@media(max-height:719px)]:py-3">
      <header className="flex min-h-12 items-center justify-between gap-3">
        <h1 className="sr-only">Afinador de violão</h1>
        <div className="flex min-w-0 items-center gap-2">
          {status.kind === "listening" && <LevelMeter levelDb={levelDb} />}
          <p
            aria-live="polite"
            className={`min-w-0 truncate text-sm ${statusColor}`}
            role="status"
          >
            {statusMessage}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            ref={settingsOpenerRef}
            aria-expanded={settingsOpen}
            aria-haspopup="dialog"
            aria-label="Ajustes"
            className="flex h-12 w-12 shrink-0 touch-manipulation items-center justify-center rounded-full border border-zinc-800 bg-zinc-900 text-zinc-50 transition-colors hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 motion-reduce:transition-none"
            onClick={() => setSettingsOpen(true)}
            type="button"
          >
            <svg
              aria-hidden="true"
              className="h-5 w-5"
              fill="none"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.75"
              viewBox="0 0 24 24"
            >
              <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
              <circle cx="12" cy="12" r="3" />
            </svg>
          </button>
          {status.kind === "listening" && (
            <button
              aria-label="Pausar microfone"
              className="flex h-12 w-12 shrink-0 touch-manipulation items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-lg text-zinc-100 transition-colors hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 motion-reduce:transition-none"
              onClick={() => pause("user")}
              type="button"
            >
              <span aria-hidden="true">Ⅱ</span>
            </button>
          )}
        </div>
      </header>

      <div className="flex flex-1 flex-col justify-center gap-7 py-5 [@media(max-height:719px)]:gap-3 [@media(max-height:719px)]:py-2">
        <TunerMeter
          inactive={status.kind === "idle"}
          notation={settings.notation}
          state={tuning}
        />
        {startActionLabel !== null && (
          <button
            className="mx-auto min-h-16 w-full max-w-sm touch-manipulation select-none rounded-2xl bg-emerald-500 px-5 text-lg font-bold text-zinc-950 shadow-lg shadow-emerald-950/30 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none"
            disabled={
              status.kind === "error" &&
              (status.reason === "unsupported" ||
                status.reason === "insecure-context")
            }
            onClick={() => handleStart()}
            type="button"
          >
            {startActionLabel}
          </button>
        )}
        <div>
          <StringSelector
            mode={mode}
            notation={settings.notation}
            onModeChange={settingsStore.setMode}
            lowestStringRef={lowestStringRef}
            onStringSelect={handleStringSelect}
            tuned={progress.tuned}
            tuning={tuning}
          />
          <ProgressRow
            onRestart={() => {
              resetProgress();
              lowestStringRef.current?.focus();
            }}
            progress={progress}
          />
        </div>
      </div>

      <ActionBar
        highlightedStringIndex={tuning.highlightedStringIndex}
        isReferenceTonePlaying={isPlaying}
        mode={mode}
        onModeChange={settingsStore.setMode}
        onToggleReferenceTone={handleReferenceToneToggle}
      />

      {debugEnabled && <DebugTimingPanel timing={timing} />}

      <SettingsSheet
        hapticsSupported={hapticsSupported}
        onChange={settingsStore.update}
        onClose={() => {
          setSettingsOpen(false);
          settingsOpenerRef.current?.focus();
        }}
        open={settingsOpen}
        settings={settings}
      />

      {referenceToneError !== null && (
        <p className="pt-2 text-sm text-red-400" role="alert">
          {referenceToneError}
        </p>
      )}
    </main>
  );
}
