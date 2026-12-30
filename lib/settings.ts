/**
 * Persisted user settings (spec.md 10.2): type, defaults, field-by-field
 * validation and (de)serialization. Pure: storage is injected, so nothing
 * here touches `window` and it can be tested in a node environment.
 */
import { A4_HZ, A4_MAX_HZ, A4_MIN_HZ, CAPO_MAX_FRET } from "@/lib/audio/constants";
import { STRINGS } from "@/lib/audio/pitch";
import type { TunerMode } from "@/lib/audio/tuning-state";

export type Notation = "letters" | "solfege";

/** Instruments known to this build. Cavaquinho joins in T29. */
export type InstrumentId = "guitar-6";

export interface Settings {
  readonly version: 1;
  readonly instrumentId: InstrumentId;
  /** Tuning preset of the instrument. */
  readonly tuningId: string;
  /** Integer 0..CAPO_MAX_FRET. */
  readonly capoFret: number;
  /** Integer A4_MIN_HZ..A4_MAX_HZ. */
  readonly a4Hz: number;
  readonly notation: Notation;
  readonly haptics: boolean;
  readonly autoAdvance: boolean;
  /** `stringIndex` is valid for the current tuning. */
  readonly lastMode: TunerMode;
}

export const SETTINGS_VERSION = 1;
export const SETTINGS_STORAGE_KEY = "afinador:settings";
/** MVP key that only stored the last mode ("auto" | "manual:N"); migrated once. */
export const LEGACY_MODE_STORAGE_KEY = "afinador:last-mode";

interface InstrumentDefinition {
  readonly defaultTuningId: string;
  /** Number of strings of each tuning preset, by id. */
  readonly tunings: Readonly<Record<string, number>>;
}

/** Presets known to this build. Alternative tunings join in T27. */
const INSTRUMENTS: Readonly<Record<InstrumentId, InstrumentDefinition>> = {
  "guitar-6": {
    defaultTuningId: "standard",
    tunings: { standard: STRINGS.length },
  },
};

export const DEFAULT_SETTINGS: Settings = Object.freeze({
  version: SETTINGS_VERSION,
  instrumentId: "guitar-6",
  tuningId: "standard",
  capoFret: 0,
  a4Hz: A4_HZ,
  notation: "letters",
  haptics: true,
  autoAdvance: true,
  lastMode: Object.freeze({ kind: "auto" }),
});

const AUTO_MODE: TunerMode = DEFAULT_SETTINGS.lastMode;

type UnknownRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInstrumentId(value: unknown): value is InstrumentId {
  return typeof value === "string" && Object.hasOwn(INSTRUMENTS, value);
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function isNotation(value: unknown): value is Notation {
  return value === "letters" || value === "solfege";
}

function getStringCount(instrumentId: InstrumentId, tuningId: string): number | null {
  const tunings = INSTRUMENTS[instrumentId].tunings;
  return Object.hasOwn(tunings, tuningId) ? (tunings[tuningId] ?? null) : null;
}

function parseMode(value: unknown, stringCount: number): TunerMode | null {
  if (!isRecord(value)) {
    return null;
  }
  if (value.kind === "auto") {
    return AUTO_MODE;
  }
  if (value.kind === "manual" && isIntegerInRange(value.stringIndex, 0, stringCount - 1)) {
    return { kind: "manual", stringIndex: value.stringIndex };
  }
  return null;
}

/**
 * Validates an already-decoded value field by field. Anything missing,
 * malformed or incoherent falls back to the default of that field only; a
 * record of another version is not interpreted and yields the defaults.
 */
export function parseSettings(value: unknown): Settings {
  if (!isRecord(value) || value.version !== SETTINGS_VERSION) {
    return DEFAULT_SETTINGS;
  }

  const instrumentId = isInstrumentId(value.instrumentId)
    ? value.instrumentId
    : DEFAULT_SETTINGS.instrumentId;
  const storedTuningId = typeof value.tuningId === "string" ? value.tuningId : null;
  const storedStringCount =
    storedTuningId === null ? null : getStringCount(instrumentId, storedTuningId);
  const tuningId =
    storedTuningId !== null && storedStringCount !== null
      ? storedTuningId
      : INSTRUMENTS[instrumentId].defaultTuningId;
  const stringCount = storedStringCount ?? getStringCount(instrumentId, tuningId) ?? 0;

  return {
    version: SETTINGS_VERSION,
    instrumentId,
    tuningId,
    capoFret: isIntegerInRange(value.capoFret, 0, CAPO_MAX_FRET)
      ? value.capoFret
      : DEFAULT_SETTINGS.capoFret,
    a4Hz: isIntegerInRange(value.a4Hz, A4_MIN_HZ, A4_MAX_HZ)
      ? value.a4Hz
      : DEFAULT_SETTINGS.a4Hz,
    notation: isNotation(value.notation) ? value.notation : DEFAULT_SETTINGS.notation,
    haptics: typeof value.haptics === "boolean" ? value.haptics : DEFAULT_SETTINGS.haptics,
    autoAdvance:
      typeof value.autoAdvance === "boolean"
        ? value.autoAdvance
        : DEFAULT_SETTINGS.autoAdvance,
    lastMode: parseMode(value.lastMode, stringCount) ?? DEFAULT_SETTINGS.lastMode,
  };
}

/** Parses the MVP value of `afinador:last-mode` ("auto" | "manual:0".."manual:5"). */
export function parseLegacyMode(value: string | null): TunerMode | null {
  if (value === "auto") {
    return AUTO_MODE;
  }
  const match = value === null ? null : /^manual:([0-9])$/.exec(value);
  const stringIndex = match?.[1] === undefined ? Number.NaN : Number(match[1]);
  return isIntegerInRange(stringIndex, 0, STRINGS.length - 1)
    ? { kind: "manual", stringIndex }
    : null;
}

/**
 * Decodes the stored settings. When the settings key is absent, the legacy
 * last-mode key (if valid) becomes `lastMode`; otherwise it is ignored.
 */
export function parseStoredSettings(
  storedSettings: string | null,
  storedLegacyMode: string | null,
): Settings {
  if (storedSettings === null) {
    const legacyMode = parseLegacyMode(storedLegacyMode);
    return legacyMode === null ? DEFAULT_SETTINGS : { ...DEFAULT_SETTINGS, lastMode: legacyMode };
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(storedSettings);
  } catch {
    return DEFAULT_SETTINGS;
  }
  return parseSettings(decoded);
}

export function serializeSettings(settings: Settings): string {
  return JSON.stringify(settings);
}

/** Minimal storage surface, so callers inject `window.localStorage` (or a fake). */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function readSettings(storage: SettingsStorage): Settings {
  return parseStoredSettings(
    storage.getItem(SETTINGS_STORAGE_KEY),
    storage.getItem(LEGACY_MODE_STORAGE_KEY),
  );
}

/** Writes the settings and drops the legacy key, completing the migration. */
export function writeSettings(storage: SettingsStorage, settings: Settings): void {
  storage.setItem(SETTINGS_STORAGE_KEY, serializeSettings(settings));
  storage.removeItem(LEGACY_MODE_STORAGE_KEY);
}

export function isSameMode(first: TunerMode, second: TunerMode): boolean {
  return (
    first.kind === second.kind &&
    (first.kind === "auto" ||
      (second.kind === "manual" && first.stringIndex === second.stringIndex))
  );
}
