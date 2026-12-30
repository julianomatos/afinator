import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";

import { LevelMeter } from "@/components/LevelMeter";

describe("LevelMeter", () => {
  test("is decorative and places the gate mark at a third of the bar", () => {
    const markup = renderToStaticMarkup(<LevelMeter levelDb={-60} />);

    expect(markup).toContain('aria-hidden="true"');
    expect(markup).not.toContain("aria-live");
    expect(markup).toContain("width:0%");
    expect(markup).toMatch(/left:33\.33/);
  });

  test("fills by level and turns bright from the gate up", () => {
    const below = renderToStaticMarkup(<LevelMeter levelDb={-45} />);
    const above = renderToStaticMarkup(<LevelMeter levelDb={-30} />);

    expect(below).toContain("width:25%");
    expect(below).toContain("bg-zinc-400");
    expect(above).toContain("width:50%");
    expect(above).toContain("bg-zinc-50");
  });
});
