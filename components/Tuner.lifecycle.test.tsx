// @vitest-environment jsdom
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { Tuner } from "@/components/Tuner";
import { suspendPitchDetectionUntil } from "@/hooks/audio-context";
import {
  FakeAudioWorkletNode,
  installFakeWebAudio,
} from "@/hooks/test-utils/fake-web-audio";
import { STRINGS } from "@/lib/audio/pitch";
import { generateSineWave } from "@/lib/audio/test-utils/signals";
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
  // jsdom has no modal dialog support: emulate open/close and the close event.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute("open")) {
      return;
    }
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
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

describe("Tuner settings sheet and notation (T20)", () => {
  function openSettings(): HTMLElement {
    const opener = screen.getByRole("button", { name: "Ajustes" });
    act(() => {
      fireEvent.click(opener);
    });
    return opener;
  }

  test("opens from the header, switches to Dó-Ré-Mi and persists it", () => {
    renderTuner();
    const opener = openSettings();

    expect(opener.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.textContent).toBe("Ajustes");
    act(() => {
      fireEvent.click(screen.getByRole("radio", { name: "Dó-Ré-Mi" }));
    });

    expect(stringButton(5).getAttribute("aria-label")).toBe("Corda 5, Lá2");
    expect(screen.getByRole("radio", { name: "Dó-Ré-Mi" })).toHaveProperty("checked", true);
    expect(storedSettings()).toEqual({ ...DEFAULT_SETTINGS, notation: "solfege" });
  });

  test("closing returns focus to the Ajustes button", () => {
    renderTuner();
    const opener = openSettings();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Fechar ajustes" }));
    });

    expect(opener.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(opener);
  });

  test("a click on the backdrop closes the sheet", () => {
    renderTuner();
    const opener = openSettings();
    const dialog = document.querySelector("dialog");
    expect(dialog?.hasAttribute("open")).toBe(true);

    act(() => {
      if (dialog !== null) {
        fireEvent.click(dialog);
      }
    });

    expect(dialog?.hasAttribute("open")).toBe(false);
    expect(opener.getAttribute("aria-expanded")).toBe("false");
  });

  test("restores the stored notation on reload", () => {
    window.localStorage.setItem(
      SETTINGS_STORAGE_KEY,
      serializeSettings({ ...DEFAULT_SETTINGS, notation: "solfege" }),
    );

    renderTuner();

    expect(stringButton(3).getAttribute("aria-label")).toBe("Corda 3, Sol3");
  });
});

describe("Tuner string progress (T22)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  test("a string held in tune gets its ✓, and Recomeçar clears it and focuses string 6", async () => {
    installFakeWebAudio();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    renderTuner();
    expect(screen.getByText("0 de 6 afinadas")).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Toque para afinar" }));
    });
    const worklet = FakeAudioWorkletNode.instances.at(-1);
    const a2 = STRINGS[1];
    if (worklet === undefined || a2 === undefined) {
      throw new Error("tuner did not start");
    }
    const samples = generateSineWave({
      frequencyHz: a2.frequency,
      sampleRate: 48000,
      length: 4096,
      amplitude: 0.1,
    });
    for (let nowMs = 1_043; nowMs <= 2_500; nowMs += 43) {
      now.mockReturnValue(nowMs);
      act(() => {
        worklet.port.emit({ type: "frame", samples, sampleRate: 48000 });
      });
    }

    expect(screen.getByText("1 de 6 afinadas")).toBeTruthy();
    expect(stringButton(5).getAttribute("aria-label")).toContain(", afinada");

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Recomeçar" }));
    });

    expect(screen.getByText("0 de 6 afinadas")).toBeTruthy();
    expect(stringButton(5).getAttribute("aria-label")).not.toContain("afinada");
    expect(document.activeElement).toBe(stringButton(6));
  });
});

describe("Tuner automatic advance (T23)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function statusText(): string {
    return screen.getByRole("status").textContent ?? "";
  }

  async function startOnString(stringNumber: number) {
    installFakeWebAudio();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    renderTuner();
    await act(async () => {
      fireEvent.click(stringButton(stringNumber));
    });
    const worklet = FakeAudioWorkletNode.instances.at(-1);
    if (worklet === undefined) {
      throw new Error("tuner did not start");
    }
    let nowMs = 1_000;
    const play = (stringIndex: number, durationMs: number) => {
      const string = STRINGS[stringIndex];
      if (string === undefined) {
        throw new Error("unknown string");
      }
      const samples = generateSineWave({
        frequencyHz: string.frequency,
        sampleRate: 48000,
        length: 4096,
        amplitude: 0.1,
      });
      const until = nowMs + durationMs;
      for (; nowMs < until; nowMs += 43) {
        now.mockReturnValue(nowMs);
        act(() => {
          worklet.port.emit({ type: "frame", samples, sampleRate: 48000 });
        });
      }
    };
    return { play };
  }

  test("moves the lock to the next string, announces it, then returns to 'Ouvindo'", async () => {
    const { play } = await startOnString(6);
    expect(stringButton(6).getAttribute("aria-pressed")).toBe("true");

    play(0, 1_500);

    expect(stringButton(6).getAttribute("aria-label")).toContain(", afinada");
    expect(stringButton(5).getAttribute("aria-pressed")).toBe("true");
    expect(statusText()).toBe("Próxima: corda 5, A");

    play(1, 1_200);
    expect(statusText()).toBe("Ouvindo");
    expect(storedSettings()).toMatchObject({ lastMode: { kind: "manual", stringIndex: 1 } });
  });

  test("the switch in Ajustes turns it off and persists", async () => {
    const { play } = await startOnString(6);
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Ajustes" }));
    });
    const toggle = screen.getByRole("switch", { name: "Avançar para a próxima corda" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    act(() => {
      fireEvent.click(toggle);
    });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(storedSettings()).toMatchObject({ autoAdvance: false });

    play(0, 3_000);
    expect(stringButton(6).getAttribute("aria-label")).toContain(", afinada");
    expect(stringButton(6).getAttribute("aria-pressed")).toBe("true");
    expect(statusText()).toBe("Ouvindo");
  });
});

describe("Tuner vibration (T24)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "vibrate");
    suspendPitchDetectionUntil(0);
  });

  function openSettings() {
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Ajustes" }));
    });
  }

  test("without navigator.vibrate the switch is disabled with an explanation", () => {
    renderTuner();
    openSettings();

    const toggle = screen.getByRole("switch", { name: "Vibrar ao afinar uma corda" });
    expect(toggle).toHaveProperty("disabled", true);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(toggle.getAttribute("aria-describedby")).not.toBeNull();
    expect(screen.getByText("Não disponível neste aparelho")).toBeTruthy();
    expect(storedSettings()).toMatchObject({ haptics: true });
  });

  test("vibrates once when a string gets its ✓, and can be turned off", async () => {
    const vibrate = vi.fn((_pattern: number | number[]) => true);
    Object.defineProperty(navigator, "vibrate", { configurable: true, value: vibrate });
    installFakeWebAudio();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const now = vi.spyOn(performance, "now").mockReturnValue(1_000);
    renderTuner();
    openSettings();
    const toggle = screen.getByRole("switch", { name: "Vibrar ao afinar uma corda" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: "Fechar ajustes" }));
    });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Toque para afinar" }));
    });
    const worklet = FakeAudioWorkletNode.instances.at(-1);
    const g3 = STRINGS[3];
    if (worklet === undefined || g3 === undefined) {
      throw new Error("tuner did not start");
    }
    const samples = generateSineWave({ frequencyHz: g3.frequency, sampleRate: 48000, length: 4096, amplitude: 0.1 });
    for (let nowMs = 1_043; nowMs <= 3_000; nowMs += 43) {
      now.mockReturnValue(nowMs);
      act(() => {
        worklet.port.emit({ type: "frame", samples, sampleRate: 48000 });
      });
    }

    expect(stringButton(3).getAttribute("aria-label")).toContain(", afinada");
    expect(vibrate).toHaveBeenCalledTimes(1);

    openSettings();
    act(() => {
      fireEvent.click(screen.getByRole("switch", { name: "Vibrar ao afinar uma corda" }));
    });
    expect(storedSettings()).toMatchObject({ haptics: false });
  });
});

