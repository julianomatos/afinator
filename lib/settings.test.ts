import { describe, expect, test } from "vitest";

import { A4_MAX_HZ, A4_MIN_HZ, CAPO_MAX_FRET } from "@/lib/audio/constants";
import {
  DEFAULT_SETTINGS,
  LEGACY_MODE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  type Settings,
  type SettingsStorage,
  parseLegacyMode,
  parseSettings,
  parseStoredSettings,
  readSettings,
  serializeSettings,
  writeSettings,
} from "@/lib/settings";

const CUSTOM: Settings = {
  version: 1,
  instrumentId: "guitar-6",
  tuningId: "standard",
  capoFret: 3,
  a4Hz: 442,
  notation: "solfege",
  haptics: false,
  autoAdvance: false,
  lastMode: { kind: "manual", stringIndex: 4 },
};

class MemoryStorage implements SettingsStorage {
  readonly items = new Map<string, string>();
  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
}

describe("settings defaults (spec.md 10.2)", () => {
  test("default to guitar, standard tuning, no capo, 440 Hz, letters, haptics, auto-advance, Auto", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      version: 1,
      instrumentId: "guitar-6",
      tuningId: "standard",
      capoFret: 0,
      a4Hz: 440,
      notation: "letters",
      haptics: true,
      autoAdvance: true,
      lastMode: { kind: "auto" },
    });
  });
});

describe("A13 — parseSettings", () => {
  test("round-trips valid settings", () => {
    expect(parseStoredSettings(serializeSettings(CUSTOM), null)).toEqual(CUSTOM);
  });

  test.each([undefined, null, 42, "x", [], true])("non-object %j yields defaults", (value) => {
    expect(parseSettings(value)).toEqual(DEFAULT_SETTINGS);
  });

  test.each([0, 2, "1", undefined])("other version %j yields defaults", (version) => {
    expect(parseSettings({ ...CUSTOM, version })).toEqual(DEFAULT_SETTINGS);
  });

  test("missing fields fall back individually", () => {
    expect(parseSettings({ version: 1, a4Hz: 432, notation: "solfege" })).toEqual({
      ...DEFAULT_SETTINGS,
      a4Hz: 432,
      notation: "solfege",
    });
  });

  test.each<readonly [keyof Settings, unknown]>([
    ["instrumentId", "ukulele"],
    ["instrumentId", 1],
    ["tuningId", 7],
    ["capoFret", -1],
    ["capoFret", CAPO_MAX_FRET + 1],
    ["capoFret", 1.5],
    ["capoFret", "2"],
    ["a4Hz", A4_MIN_HZ - 1],
    ["a4Hz", A4_MAX_HZ + 1],
    ["a4Hz", 440.5],
    ["a4Hz", Number.NaN],
    ["notation", "abc"],
    ["haptics", "true"],
    ["autoAdvance", 1],
    ["lastMode", "auto"],
    ["lastMode", { kind: "other" }],
    ["lastMode", { kind: "manual" }],
    ["lastMode", { kind: "manual", stringIndex: 1.5 }],
  ])("invalid %s = %j falls back only for that field", (field, invalid) => {
    expect(parseSettings({ ...CUSTOM, [field]: invalid })).toEqual({
      ...CUSTOM,
      [field]: DEFAULT_SETTINGS[field],
    });
  });

  test("accepts the bounds of capo and A4", () => {
    const low = parseSettings({ ...CUSTOM, capoFret: 0, a4Hz: A4_MIN_HZ });
    const high = parseSettings({ ...CUSTOM, capoFret: CAPO_MAX_FRET, a4Hz: A4_MAX_HZ });
    expect([low.capoFret, low.a4Hz]).toEqual([0, A4_MIN_HZ]);
    expect([high.capoFret, high.a4Hz]).toEqual([CAPO_MAX_FRET, A4_MAX_HZ]);
  });

  test("incoherent tuning falls back to the instrument's default tuning", () => {
    expect(parseSettings({ ...CUSTOM, tuningId: "cavaquinho-standard" })).toEqual({
      ...CUSTOM,
      tuningId: "standard",
    });
  });

  test("a stringIndex outside the tuning falls back to Auto", () => {
    expect(
      parseSettings({ ...CUSTOM, lastMode: { kind: "manual", stringIndex: 6 } }).lastMode,
    ).toEqual({ kind: "auto" });
    expect(
      parseSettings({ ...CUSTOM, lastMode: { kind: "manual", stringIndex: -1 } }).lastMode,
    ).toEqual({ kind: "auto" });
  });

  test("malformed JSON yields defaults", () => {
    expect(parseStoredSettings("{not json", "manual:2")).toEqual(DEFAULT_SETTINGS);
  });
});

describe("A13 — legacy afinador:last-mode migration", () => {
  test("parses the MVP values", () => {
    expect(parseLegacyMode("auto")).toEqual({ kind: "auto" });
    expect(parseLegacyMode("manual:0")).toEqual({ kind: "manual", stringIndex: 0 });
    expect(parseLegacyMode("manual:5")).toEqual({ kind: "manual", stringIndex: 5 });
  });

  test.each([null, "", "manual:6", "manual:1.5", "manual:-1", "manual:", "other"])(
    "rejects %j",
    (value) => {
      expect(parseLegacyMode(value)).toBeNull();
    },
  );

  test("becomes lastMode when there are no settings yet", () => {
    expect(parseStoredSettings(null, "manual:2")).toEqual({
      ...DEFAULT_SETTINGS,
      lastMode: { kind: "manual", stringIndex: 2 },
    });
    expect(parseStoredSettings(null, "garbage")).toEqual(DEFAULT_SETTINGS);
  });

  test("is ignored once settings exist", () => {
    expect(parseStoredSettings(serializeSettings(CUSTOM), "auto")).toEqual(CUSTOM);
  });

  test("writing completes the migration and a reload restores the settings", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_MODE_STORAGE_KEY, "manual:3");

    const migrated = readSettings(storage);
    expect(migrated.lastMode).toEqual({ kind: "manual", stringIndex: 3 });

    writeSettings(storage, { ...migrated, notation: "solfege" });
    expect(storage.getItem(LEGACY_MODE_STORAGE_KEY)).toBeNull();
    expect(storage.getItem(SETTINGS_STORAGE_KEY)).not.toBeNull();
    expect(readSettings(storage)).toEqual({ ...migrated, notation: "solfege" });
  });
});
