import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import {
  getStringSelectionMode,
  StringSelector,
} from "@/components/StringSelector";
import type { TuningState } from "@/lib/audio/tuning-state";

const NO_SIGNAL: TuningState = {
  status: "no-signal",
  frequency: null,
  note: null,
  cents: null,
  direction: null,
  confidence: null,
  highlightedStringIndex: null,
};

describe("StringSelector", () => {
  test("renders all standard strings with accessible labels and touch targets", () => {
    const markup = renderToStaticMarkup(
      <StringSelector
        mode={{ kind: "auto" }}
        onModeChange={() => {}}
        tuning={{ ...NO_SIGNAL, highlightedStringIndex: 2, status: "near" }}
      />,
    );

    expect(markup).toContain('aria-label="Corda 6, E2"');
    expect(markup).toContain('aria-label="Corda 4, D3, corda detectada"');
    expect(markup).toContain("grid-cols-6");
    expect(markup.match(/aria-pressed="false"/g)).toHaveLength(6);
  });

  test("selects a string in manual mode and returns to auto when selected again", () => {
    const manualMode = getStringSelectionMode({ kind: "auto" }, 3);
    const autoMode = getStringSelectionMode(manualMode, 3);
    const otherStringMode = getStringSelectionMode(manualMode, 4);

    expect(manualMode).toEqual({ kind: "manual", stringIndex: 3 });
    expect(autoMode).toEqual({ kind: "auto" });
    expect(otherStringMode).toEqual({ kind: "manual", stringIndex: 4 });
  });

  test("follows the chosen notation in the labels and the visible names", () => {
    const markup = renderToStaticMarkup(
      <StringSelector
        mode={{ kind: "manual", stringIndex: 0 }}
        notation="solfege"
        onModeChange={() => {}}
        tuning={NO_SIGNAL}
      />,
    );

    expect(markup).toContain('aria-label="Corda 6, Mi2, selecionada"');
    expect(markup).toContain('aria-label="Corda 5, Lá2"');
    expect(markup).toContain('aria-label="Corda 2, Si3"');
    for (const name of ["Mi", "Lá", "Ré", "Sol", "Si"]) {
      expect(markup).toContain(`>${name}<`);
    }
    expect(markup).not.toContain(">E<");
  });

  test("shows a ✓ badge and the ', afinada' suffix on tuned strings", () => {
    const markup = renderToStaticMarkup(
      <StringSelector
        mode={{ kind: "manual", stringIndex: 1 }}
        onModeChange={() => {}}
        tuned={[true, true, false, false, false, false]}
        tuning={NO_SIGNAL}
      />,
    );

    expect(markup).toContain('aria-label="Corda 6, E2, afinada"');
    expect(markup).toContain('aria-label="Corda 5, A2, selecionada, afinada"');
    expect(markup).toContain('aria-label="Corda 4, D3"');
    expect(markup.match(/data-tuned="true"/g)).toHaveLength(2);
  });
});
