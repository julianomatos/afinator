"use client";

import { useEffect, useId, useRef } from "react";

import type { Notation, Settings } from "@/lib/settings";

/** Fields the settings sheet can change in this build. */
export type SettingsPatch = Partial<Pick<Settings, "notation" | "haptics" | "autoAdvance">>;

interface SettingsSheetProps {
  readonly open: boolean;
  readonly settings: Settings;
  readonly onChange: (patch: SettingsPatch) => void;
  /** `navigator.vibrate` exists; without it the vibration switch is disabled. */
  readonly hapticsSupported: boolean;
  /** Called after the sheet closes (button, backdrop or Esc). */
  readonly onClose: () => void;
}

interface NotationOption {
  readonly value: Notation;
  readonly label: string;
  readonly accessibleLabel: string;
}

const NOTATION_OPTIONS: readonly NotationOption[] = [
  { value: "letters", label: "C D E", accessibleLabel: "Letras" },
  { value: "solfege", label: "Dó Ré Mi", accessibleLabel: "Dó-Ré-Mi" },
];

/**
 * Settings bottom sheet (ds.md 4.5): a single level, changes apply
 * immediately. Uses the native modal `<dialog>` for focus trapping and Esc.
 */
interface SettingSwitchProps {
  readonly label: string;
  readonly description?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onToggle: () => void;
}

/** A whole-row switch (ds.md 4.5): 44 x 24 px track inside a ≥ 48 px target. */
function SettingSwitch({ label, description, checked, disabled = false, onToggle }: SettingSwitchProps) {
  const labelId = useId();
  const descriptionId = useId();
  const on = checked && !disabled;

  return (
    <button
      aria-checked={on}
      aria-describedby={description === undefined ? undefined : descriptionId}
      aria-labelledby={labelId}
      className="flex min-h-14 w-full touch-manipulation select-none items-center justify-between gap-4 border-t border-zinc-800 py-2 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400 disabled:cursor-not-allowed"
      disabled={disabled}
      onClick={onToggle}
      role="switch"
      type="button"
    >
      <span className="min-w-0">
        <span className={`block text-base ${disabled ? "text-zinc-400" : ""}`} id={labelId}>
          {label}
        </span>
        {description !== undefined && (
          <span className="block text-sm text-zinc-400" id={descriptionId}>
            {description}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className={`relative h-6 w-11 shrink-0 rounded-full border transition-colors motion-reduce:transition-none ${
          on ? "border-emerald-500 bg-emerald-500" : "border-zinc-800 bg-zinc-600"
        } ${disabled ? "opacity-50" : ""}`}
      >
        <span
          className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-zinc-50 transition-[left] motion-reduce:transition-none ${
            on ? "left-[1.375rem]" : "left-0.5"
          }`}
        />
      </span>
    </button>
  );
}

export function SettingsSheet({
  open,
  settings,
  onChange,
  onClose,
  hapticsSupported,
}: SettingsSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const notationLabelId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (open && !dialog.open) {
      dialog.showModal();
      titleRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[85dvh] w-full max-w-none translate-y-0 overflow-y-auto rounded-t-2xl border-t border-zinc-800 bg-zinc-900 p-0 text-zinc-50 transition-transform duration-200 backdrop:bg-[#09090B]/70 motion-reduce:transition-none starting:open:translate-y-full"
      onClick={(event) => {
        // A click whose target is the dialog itself landed on the backdrop.
        if (event.target === event.currentTarget) {
          event.currentTarget.close();
        }
      }}
      onClose={onClose}
    >
      <div className="px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2">
        <div aria-hidden="true" className="mx-auto h-1 w-8 rounded-full bg-zinc-600" />
        <div className="flex min-h-12 items-center justify-between gap-3 pt-2">
          <h2
            ref={titleRef}
            className="text-lg font-semibold focus:outline-none"
            id={titleId}
            tabIndex={-1}
          >
            Ajustes
          </h2>
          <button
            aria-label="Fechar ajustes"
            className="flex h-12 w-12 shrink-0 touch-manipulation items-center justify-center rounded-full text-2xl text-zinc-300 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
            onClick={() => dialogRef.current?.close()}
            type="button"
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>

        <div className="mt-2 flex min-h-14 items-center justify-between gap-4 border-t border-zinc-800 py-2">
          <span className="text-base" id={notationLabelId}>
            Notação
          </span>
          <div
            aria-labelledby={notationLabelId}
            className="grid grid-cols-2 gap-1 rounded-lg border border-zinc-800 p-1"
            role="radiogroup"
          >
            {NOTATION_OPTIONS.map((option) => {
              const checked = settings.notation === option.value;
              return (
                <label
                  key={option.value}
                  className={`flex min-h-12 cursor-pointer touch-manipulation select-none items-center justify-center whitespace-nowrap rounded-md px-3 text-sm font-semibold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-emerald-400 ${
                    checked ? "bg-zinc-100 text-zinc-950" : "text-zinc-300"
                  }`}
                >
                  <input
                    aria-label={option.accessibleLabel}
                    checked={checked}
                    className="sr-only"
                    name="notation"
                    onChange={() => onChange({ notation: option.value })}
                    type="radio"
                    value={option.value}
                  />
                  {option.label}
                </label>
              );
            })}
          </div>
        </div>

        <SettingSwitch
          checked={settings.haptics}
          description={hapticsSupported ? undefined : "Não disponível neste aparelho"}
          disabled={!hapticsSupported}
          label="Vibrar ao afinar uma corda"
          onToggle={() => onChange({ haptics: !settings.haptics })}
        />
        <SettingSwitch
          checked={settings.autoAdvance}
          description="No modo Manual, passa para a próxima corda depois de afinar"
          label="Avançar para a próxima corda"
          onToggle={() => onChange({ autoAdvance: !settings.autoAdvance })}
        />
      </div>
    </dialog>
  );
}
