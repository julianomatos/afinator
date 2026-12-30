import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { ProgressRow } from "@/components/ProgressRow";
import type { TuningProgress } from "@/lib/audio/tuning-progress";

function progress(tuned: readonly boolean[]): TuningProgress {
  return { tuned, tunedCount: tuned.filter(Boolean).length, nextStringIndex: null };
}

describe("ProgressRow", () => {
  test("shows the count and hides Recomeçar with nothing tuned, keeping its space", () => {
    const markup = renderToStaticMarkup(
      <ProgressRow onRestart={() => {}} progress={progress([false, false, false, false, false, false])} />,
    );

    expect(markup).toContain("0 de 6 afinadas");
    expect(markup).toMatch(/class="[^"]*invisible[^"]*"[^>]*>Recomeçar/);
    expect(markup).toContain("h-12");
    expect(markup).not.toContain("aria-live");
  });

  test("shows Recomeçar from the first tuned string", () => {
    const markup = renderToStaticMarkup(
      <ProgressRow onRestart={() => {}} progress={progress([true, false, true, false, false, false])} />,
    );

    expect(markup).toContain("2 de 6 afinadas");
    expect(markup).not.toContain("invisible");
  });

  test("highlights the row with a ✓ when every string is tuned", () => {
    const markup = renderToStaticMarkup(
      <ProgressRow onRestart={() => {}} progress={progress([true, true, true, true, true, true])} />,
    );

    expect(markup).toContain("6 de 6 afinadas");
    expect(markup).toContain("✓");
    expect(markup).toContain("text-emerald-500");
  });
});
