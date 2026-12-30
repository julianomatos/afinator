import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { Tuner } from "@/components/Tuner";
import { getTunerStatusMessage } from "@/components/tuner-utils";
import type { TunerStatus } from "@/hooks/useTuner";

const statusMessageCases: ReadonlyArray<readonly [TunerStatus, string]> = [
  [{ kind: "idle" }, "Toque para afinar"],
  [{ kind: "requesting" }, "Aguardando permissão do microfone…"],
  [{ kind: "listening" }, "Ouvindo"],
  [{ kind: "paused", reason: "user" }, "Pausado"],
  [{ kind: "paused", reason: "hidden" }, "Retomando…"],
  [{ kind: "paused", reason: "inactivity" }, "Pausado por inatividade"],
  [{ kind: "paused", reason: "resume-required" }, "Toque para retomar"],
  [{ kind: "paused", reason: "interrupted" }, "Pausado"],
  [
    { kind: "error", reason: "permission-denied" },
    "Sem acesso ao microfone. Libere nas configurações do navegador e tente de novo.",
  ],
  [{ kind: "error", reason: "no-device" }, "Nenhum microfone encontrado."],
  [
    { kind: "error", reason: "unsupported" },
    "Este navegador não suporta o afinador. Use Chrome, Safari ou Edge atualizados.",
  ],
  [
    { kind: "error", reason: "insecure-context" },
    "O afinador precisa de conexão segura (HTTPS).",
  ],
];

describe("getTunerStatusMessage", () => {
  test.each(statusMessageCases)("maps %s to a clear message", (status, message) => {
    expect(getTunerStatusMessage(status)).toBe(message);
  });

  test.each(statusMessageCases)(
    "shows the reference tone over %s while it plays",
    (status) => {
      expect(getTunerStatusMessage(status, true)).toBe("Tocando referência");
    },
  );
});

describe("getTunerStatusMessage v1.1 priority (ds.md 5)", () => {
  const next = { stringNumber: 5, noteName: "Lá" };

  test("announces the next string, then completion, while listening", () => {
    expect(getTunerStatusMessage({ kind: "listening" }, false, { nextString: next })).toBe(
      "Próxima: corda 5, Lá",
    );
    expect(getTunerStatusMessage({ kind: "listening" }, false, { allTuned: true })).toBe(
      "✓ Todas as cordas afinadas",
    );
    expect(
      getTunerStatusMessage({ kind: "listening" }, false, { nextString: next, allTuned: true }),
    ).toBe("Próxima: corda 5, Lá");
  });

  test("the tone and non-listening states win", () => {
    const details = { nextString: next, allTuned: true };
    expect(getTunerStatusMessage({ kind: "listening" }, true, details)).toBe("Tocando referência");
    expect(getTunerStatusMessage({ kind: "paused", reason: "user" }, false, details)).toBe("Pausado");
    expect(getTunerStatusMessage({ kind: "requesting" }, false, details)).toBe(
      "Aguardando permissão do microfone…",
    );
  });
});

describe("Tuner server render", () => {
  test("renders the idle screen without browser APIs during rendering", () => {
    const markup = renderToStaticMarkup(<Tuner />);

    expect(markup).toContain("Afinador de violão");
    expect(markup).toContain("Toque para afinar");
    expect(markup).not.toContain("Ligar microfone");
    expect(markup).not.toContain("Diagnóstico");
  });
});
