import { FRAME_ANALYSIS_BUDGET_MS } from "@/lib/audio/constants";
import type { FrameTimingSnapshot } from "@/lib/audio/frame-timing";

interface DebugTimingPanelProps {
  readonly timing: FrameTimingSnapshot | null;
}

function formatMs(value: number): string {
  return `${value.toFixed(2)} ms`;
}

/** Diagnostic readout for criterion A9, shown only with `?debug` in the URL. */
export function DebugTimingPanel({ timing }: DebugTimingPanelProps) {
  return (
    <section
      aria-label="Diagnóstico de desempenho"
      className="mt-3 rounded-lg border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs tabular-nums text-zinc-400"
    >
      <p className="mb-1 font-semibold text-zinc-300">
        Diagnóstico (A9: análise &lt; {FRAME_ANALYSIS_BUDGET_MS} ms/frame)
      </p>
      {timing === null || timing.frames === 0 ? (
        <p>Ligue o microfone para medir.</p>
      ) : (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
          <dt>Frames</dt>
          <dd>{timing.frames}</dd>
          <dt>Média (janela)</dt>
          <dd>{formatMs(timing.meanMs)}</dd>
          <dt>p95 (janela)</dt>
          <dd>{formatMs(timing.p95Ms)}</dd>
          <dt>Pior</dt>
          <dd className={timing.maxMs > FRAME_ANALYSIS_BUDGET_MS ? "text-red-400" : ""}>
            {formatMs(timing.maxMs)}
          </dd>
          <dt>Acima de {FRAME_ANALYSIS_BUDGET_MS} ms</dt>
          <dd className={timing.overBudget > 0 ? "text-red-400" : ""}>
            {timing.overBudget}
          </dd>
          <dt>Ataque → leitura</dt>
          <dd>
            {timing.lastAttackToReadingMs === null
              ? "—"
              : `${Math.round(timing.lastAttackToReadingMs)} ms`}
          </dd>
          <dt>Sample rate</dt>
          <dd>{timing.sampleRate === null ? "—" : `${timing.sampleRate} Hz`}</dd>
        </dl>
      )}
    </section>
  );
}
