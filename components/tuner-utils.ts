import type { TunerStatus } from "@/hooks/useTuner";

/**
 * Header status text. While the reference tone plays, detection is suspended,
 * so that takes precedence over the capture status (ds.md section 5).
 */
export function getTunerStatusMessage(
  status: TunerStatus,
  referenceTonePlaying = false,
): string {
  if (referenceTonePlaying) {
    return "Tocando referência";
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
