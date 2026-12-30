import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { DebugTimingPanel } from "@/components/DebugTimingPanel";
import type { FrameTimingSnapshot } from "@/lib/audio/frame-timing";

const SNAPSHOT: FrameTimingSnapshot = {
  frames: 230,
  meanMs: 1.234,
  p95Ms: 2.5,
  maxMs: 6.1,
  overBudget: 2,
  lastAttackToReadingMs: 86.4,
  sampleRate: 48000,
};

describe("DebugTimingPanel", () => {
  test("asks to start the microphone before any frame", () => {
    expect(renderToStaticMarkup(<DebugTimingPanel timing={null} />)).toContain(
      "Ligue o microfone para medir.",
    );
  });

  test("shows the A9 figures and flags frames over budget", () => {
    const markup = renderToStaticMarkup(<DebugTimingPanel timing={SNAPSHOT} />);

    expect(markup).toContain("1.23 ms");
    expect(markup).toContain("2.50 ms");
    expect(markup).toContain("6.10 ms");
    expect(markup).toContain("86 ms");
    expect(markup).toContain("48000 Hz");
    expect(markup.match(/text-red-400/g)).toHaveLength(2);
  });
});
