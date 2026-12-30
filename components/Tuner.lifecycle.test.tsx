// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Tuner } from "@/components/Tuner";
import {
  DEFAULT_SETTINGS,
  LEGACY_MODE_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  serializeSettings,
} from "@/lib/settings";

function renderTuner() {
  return render(
    <StrictMode>
      <Tuner />
    </StrictMode>,
  );
}

function storedSettings(): unknown {
  const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

function stringButton(stringNumber: number): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^Corda ${stringNumber},`) });
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Tuner settings persistence (T19)", () => {
  test("migrates afinador:last-mode into afinador:settings", () => {
    window.localStorage.setItem(LEGACY_MODE_STORAGE_KEY, "manual:2");

    renderTuner();

    expect(stringButton(4).getAttribute("aria-pressed")).toBe("true");
    expect(window.localStorage.getItem(LEGACY_MODE_STORAGE_KEY)).toBeNull();
    expect(storedSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      lastMode: { kind: "manual", stringIndex: 2 },
    });
  });

  test("keeps the other stored fields and saves every mode change", () => {
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      serializeSettings({ ...DEFAULT_SETTINGS, notation: "solfege", a4Hz: 442 }),
    );
    renderTuner();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    });

    expect(storedSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      notation: "solfege",
      a4Hz: 442,
      lastMode: { kind: "manual", stringIndex: 0 },
    });
  });

  test("a reload restores the saved settings", () => {
    const first = renderTuner();
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Manual" }));
    });
    first.unmount();

    renderTuner();

    expect(stringButton(6).getAttribute("aria-pressed")).toBe("true");
  });

  test("broken storage falls back to defaults without failing", () => {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, "{oops");

    renderTuner();

    expect(storedSettings()).toEqual(DEFAULT_SETTINGS);
    expect(screen.getByRole("button", { name: "Automático" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
  });

  test("hydrates without mismatch when stored settings differ from the defaults", async () => {
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      serializeSettings({ ...DEFAULT_SETTINGS, lastMode: { kind: "manual", stringIndex: 5 } }),
    );
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Tuner />);
    document.body.append(container);
    expect(getItem).not.toHaveBeenCalled();

    const recoverableErrors: unknown[] = [];
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = await act(async () =>
      hydrateRoot(container, <Tuner />, {
        onRecoverableError: (error) => recoverableErrors.push(error),
      }),
    );

    expect(recoverableErrors).toEqual([]);
    expect(consoleError).not.toHaveBeenCalled();
    expect(stringButton(1).getAttribute("aria-pressed")).toBe("true");

    act(() => root.unmount());
    container.remove();
    getItem.mockRestore();
    consoleError.mockRestore();
  });
});
