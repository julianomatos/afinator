/**
 * Note names for display (spec.md RF12, ds.md section 3). Pure: detected
 * notes are always spelled with sharps; `♯`/`♭` are the real symbols, never
 * `#`/`b`.
 */
import type { Notation } from "@/lib/settings";

const LETTER_NAMES: readonly string[] = [
  "C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B",
];

const SOLFEGE_NAMES: readonly string[] = [
  "Dó", "Dó♯", "Ré", "Ré♯", "Mi", "Fá", "Fá♯", "Sol", "Sol♯", "Lá", "Lá♯", "Si",
];

/** Pitch class (0 = C … 11 = B) of a MIDI note number. */
export function pitchClassOf(midi: number): number {
  if (!Number.isInteger(midi)) {
    throw new RangeError("midi must be an integer");
  }
  return ((midi % 12) + 12) % 12;
}

/** Scientific-pitch octave of a MIDI note number (MIDI 60 = C4). */
export function octaveOf(midi: number): number {
  if (!Number.isInteger(midi)) {
    throw new RangeError("midi must be an integer");
  }
  return Math.floor(midi / 12) - 1;
}

/** Display name of a pitch class (0..11) in the given notation, e.g. "Sol♯". */
export function formatNoteName(pitchClass: number, notation: Notation): string {
  const name = (notation === "solfege" ? SOLFEGE_NAMES : LETTER_NAMES)[pitchClass];
  if (!Number.isInteger(pitchClass) || name === undefined) {
    throw new RangeError("pitchClass must be an integer from 0 to 11");
  }
  return name;
}

/** Name for screen readers: accidentals spelled out ("Sol sustenido", "F sustenido"). */
export function formatSpokenNoteName(pitchClass: number, notation: Notation): string {
  return formatNoteName(pitchClass, notation).replace("♯", " sustenido").replace("♭", " bemol");
}

/**
 * Note and octave for screen readers, as in ds.md section 6: "E2", "Mi2",
 * "Fá sustenido 2" (a space only after a spelled-out accidental).
 */
export function formatSpokenNote(pitchClass: number, octave: number, notation: Notation): string {
  const name = formatSpokenNoteName(pitchClass, notation);
  return name.includes(" ") ? `${name} ${octave}` : `${name}${octave}`;
}
