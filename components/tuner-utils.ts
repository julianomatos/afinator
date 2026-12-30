import type { TunerStatus } from "@/hooks/useTuner";

export interface ListeningStatusDetails {
  /** Automatic advance just moved the lock here ("Próxima: corda N, <nota>"). */
  readonly nextString?: { readonly stringNumber: number; readonly noteName: string } | null;
  /** Every string of the tuning has its ✓. */
  readonly allTuned?: boolean;
}

/**
 * Header status text, in the priority of ds.md section 5: reference tone >
 * error/pause/requesting > "Próxima: corda N" > "Todas as cordas afinadas" >
 * "Ouvindo". While the tone plays detection is suspended, so it comes first.
 */
export function getTunerStatusMessage(
  status: TunerStatus,
  referenceTonePlaying = false,
  { nextString = null, allTuned = false }: ListeningStatusDetails = {},
): string {
  if (referenceTonePlaying) {
    return "Tocando referência";
  }
  if (status.kind === "listening") {
    if (nextString !== null) {
      return `Próxima: corda ${nextString.stringNumber}, ${nextString.noteName}`;
    }
    if (allTuned) {
      return "✓ Todas as cordas afinadas";
    }
  }
  switch (status.kind) {
    case "idle":
      return "Toque para afinar";
    case "requesting":
      return "Aguardando permissão do microfone…";
    case "listening":
      return "Ouvindo";
    case "paused":
      switch (status.reason) {
        case "hidden":
          return "Retomando…";
        case "inactivity":
          return "Pausado por inatividade";
        case "resume-required":
          return "Toque para retomar";
        case "user":
        case "interrupted":
          return "Pausado";
      }
    case "error":
      switch (status.reason) {
        case "permission-denied":
          return "Sem acesso ao microfone. Libere nas configurações do navegador e tente de novo.";
        case "no-device":
          return "Nenhum microfone encontrado.";
        case "unsupported":
          return "Este navegador não suporta o afinador. Use Chrome, Safari ou Edge atualizados.";
        case "insecure-context":
          return "O afinador precisa de conexão segura (HTTPS).";
      }
  }
}
