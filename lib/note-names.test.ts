import { describe, expect, test } from "vitest";

import {
  formatNoteName,
  formatSpokenNote,
  formatSpokenNoteName,
  octaveOf,
  pitchClassOf,
} from "@/lib/note-names";

const EXPECTED: ReadonlyArray<readonly [number, string, string]> = [
  [0, "C", "Dó"],
  [1, "C♯", "Dó♯"],
  [2, "D", "Ré"],
  [3, "D♯", "Ré♯"],
  [4, "E", "Mi"],
  [5, "F", "Fá"],
  [6, "F♯", "Fá♯"],
  [7, "G", "Sol"],
  [8, "G♯", "Sol♯"],
  [9, "A", "Lá"],
  [10, "A♯", "Lá♯"],
  [11, "B", "Si"],
];

describe("A16 — formatNoteName", () => {
  test.each(EXPECTED)("pitch class %i is %s / %s", (pitchClass, letter, solfege) => {
    expect(formatNoteName(pitchClass, "letters")).toBe(letter);
    expect(formatNoteName(pitchClass, "solfege")).toBe(solfege);
  });

  test.each([-1, 12, 1.5, Number.NaN])("rejects pitch class %s", (pitchClass) => {
    expect(() => formatNoteName(pitchClass, "letters")).toThrow(RangeError);
  });

  test("spells accidentals out for screen readers", () => {
    expect(formatSpokenNoteName(8, "solfege")).toBe("Sol sustenido");
    expect(formatSpokenNoteName(6, "letters")).toBe("F sustenido");
    expect(formatSpokenNoteName(4, "letters")).toBe("E");
    expect(formatSpokenNote(4, 2, "letters")).toBe("E2");
    expect(formatSpokenNote(4, 2, "solfege")).toBe("Mi2");
    expect(formatSpokenNote(6, 2, "solfege")).toBe("Fá sustenido 2");
  });
});

describe("pitchClassOf / octaveOf", () => {
  test("map the standard guitar strings", () => {
    expect([40, 45, 50, 55, 59, 64].map(pitchClassOf)).toEqual([4, 9, 2, 7, 11, 4]);
    expect([40, 45, 50, 55, 59, 64].map(octaveOf)).toEqual([2, 2, 3, 3, 3, 4]);
    expect([pitchClassOf(69), octaveOf(69)]).toEqual([9, 4]);
  });
});
