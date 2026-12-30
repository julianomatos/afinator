# tasks.md — Plano de Execução Incremental
 
Regra: uma tarefa por vez, na ordem. Cada tarefa só termina com `npm run typecheck && npm run test` verdes e o critério "Pronto quando" atendido. Detalhes de comportamento estão em `spec.md`; de interface, em `ds.md`.
 
## Fase 1: Setup e Motor Matemático (DSP Puro)
- [x] **T01 — Ajustar o projeto Next.js existente.** Conferir/ativar `strict` e `noUncheckedIndexedAccess` no `tsconfig.json`; garantir Tailwind CSS; instalar Vitest (`environment: 'node'`, alias de paths igual ao do `tsconfig`); regra de lint contra `any` (`@typescript-eslint/no-explicit-any`); criar a estrutura de pastas do AGENTS.md; remover do template o que não for usado (API routes, páginas de exemplo). Scripts: `dev`, `build`, `start`, `test`, `typecheck`, `lint`. Serwist só é instalado e configurado na T15.
  *Pronto quando:* `npm run dev` abre uma página vazia; um teste dummy passa; `typecheck` e `lint` verdes; `any` é barrado pelo lint.
- [x] **T02 — `constants.ts` e `pitch.ts`.** Constantes da tabela 5.5 do `spec.md`, cada uma documentada. Funções puras: `freqToMidiFloat`, `midiToFreq`, `noteFromFreq` (nome, oitava, `midi`, `cents`), `centsBetween(freq, target)`, `STRINGS` (calculadas a partir de MIDI 40, 45, 50, 55, 59, 64), `nearestString(freq, maxCents)`.
  *Pronto quando:* testes confirmam as 6 frequências da tabela 5.1 (±0.01 Hz), `cents` de ±50 nas bordas de semitom e `nearestString` retornando `null` além do limite.
- [x] **T03 — `test-utils/signals.ts`.** Geradores determinísticos: senoide, soma de harmônicos com amplitudes configuráveis (inclui perfil "fundamental fraca"), ruído branco com PRNG seedado (ex.: mulberry32), mistura por SNR. Sem `Math.random()`.
  *Pronto quando:* o mesmo seed produz sinais idênticos entre execuções.
- [x] **T04 — `yin.ts`.** YIN conforme `spec.md` 5.3 (diferença desde τ=1, CMNDF, limiar absoluto sem fallback global, interpolação parabólica, faixa 65–1000 Hz derivada do `sampleRate`) e `rms()`.
  *Pronto quando:* senoides das 6 cordas em 44100/48000 Hz passam com `|erro| <= 1.5 cents` e silêncio/ruído branco retornam `null`.
- [x] **T05 — `smoother.ts`.** Mediana (`MEDIAN_SIZE`) e EMA em `midiFloat`, reset por salto (`JUMP_RESET_CENTS`), `reset()` explícito.
  *Pronto quando:* critério A4 do `spec.md` passa (outlier de oitava, troca de corda).
- [x] **T06 — `tuning-state.ts`.** Função/classe pura que recebe `{ detection, rms, nowMs, mode }` e devolve o estado de UI: gate com histerese, hold de `SIGNAL_HOLD_MS`, filtro de janela no modo Manual, cents relativos ao alvo (Manual) ou à nota mais próxima (Auto), destaque de corda, estado Afinado com histerese e `IN_TUNE_MIN_FRAMES`.
  *Pronto quando:* critério A5 passa e "Afinado" não pisca com leitura oscilando entre 3 e 5 cents.
- [x] **T07 — Suíte de aceitação DSP.** Matriz do critério A1–A3: cordas × desvios × sample rates × perfis de harmônicos × SNR.
  *Pronto quando:* tudo verde; se a meta de 20 dB de SNR não for atingida, o resultado e o ajuste ficam registrados em "Decisões" no `spec.md`.
## Fase 2: Captura de Áudio e AudioWorklet
- [x] **T08 — Worklet e contrato de mensagens.** `public/worklets/pitch-processor.js` (JS + `// @ts-check` + JSDoc): ring buffer de 4096 amostras, posta `WorkletFrame` (buffer transferível) a cada `HOP_SAMPLES`, só após encher. `src/lib/audio/messages.ts` com tipos e type guard.
  *Pronto quando:* teste unitário do type guard (aceita frame válido, rejeita o resto) e janela linearizada na ordem correta (mais antiga → mais recente).
- [x] **T09 — `useTuner.ts`.** Gerencia `AudioContext` (criado/retomado no clique), `getUserMedia` com `echoCancellation/noiseSuppression/autoGainControl: false` e `channelCount: 1`, grafo `source → worklet → GainNode(0) → destination`, `TunerStatus` (spec seção 4), pausa em `visibilitychange`, tratamento de `interrupted`, limpeza completa de recursos, e integração com `tuning-state`. Erros mapeados: permissão negada, sem dispositivo, não suportado, contexto inseguro. Arquivo com `"use client"`; nenhuma API do navegador fora de `useEffect`/handlers; worklet carregado de `/worklets/pitch-processor.js`.
  *Pronto quando:* no navegador real, ligar/pausar 10 vezes não vaza tracks nem nós, **inclusive em dev com React Strict Mode** (sem dois `AudioContext` abertos); `track.getSettings()` confirma os flags desligados (ou loga aviso em dev); testado em celular via HTTPS (`--experimental-https`, túnel ou preview).
- [x] **T10 — `useReferenceTone.ts`.** `OscillatorNode` com `PeriodicWave` (harmônicos para E2/A2/D3), envelope de ataque/release, parada automática ~4 s, suspensão da detecção durante o tom e ~300 ms depois, funciona com microfone desligado. Ganho ajustado para 0.4; retestar em aparelho real se continua sem clique, clipping ou leitura espúria.
  _Concluída (2026-12-29): sem clique nem distorção no Galaxy S23 e em notebook Ubuntu; com o microfone ligado, o mostrador fica parado durante o tom (sem leitura espúria). Ver "Decisões" no `spec.md`._
  *Pronto quando:* sem cliques audíveis no início/fim e nenhuma leitura espúria ao tocar o tom com o microfone ligado.
- [x] **T11 — `useWakeLock.ts`.** Request ao ligar, release ao pausar, reobter em `visibilitychange` visível, tratamento do evento `release`, feature detection com falha silenciosa.
  *Pronto quando:* a tela não apaga durante 2+ minutos de uso e volta a apagar normalmente após pausar.
## Fase 3: Interface e Experiência de Uso
- [x] **T12 — `TunerMeter.tsx`.** Conforme `ds.md` 4.1: barra −50…+50, nota + oitava, Hz, cents, cor + texto + ícone por estado, `prefers-reduced-motion`.
  *Pronto quando:* storybook-less: página de demonstração com estados simulados (sem sinal, desafinado, quase, afinado) renderiza corretamente em 360 px de largura.
- [x] **T13 — `StringSelector.tsx` e `ActionBar.tsx`.** Seletor de 6 cordas (Auto: destaque; Manual: trava), toggle Auto/Manual, `Ouvir Nota`, botão Ligar/Pausar, alvos de toque ≥ 48 px, `safe-area-inset-bottom`.
  *Pronto quando:* usável com uma mão (polegar) em celular de 6", sem rolagem.
- [x] **T14 — Integração em `Tuner` + `app/page.tsx`.** Criar o Client Component `Tuner` compondo hooks + componentes; `page.tsx` apenas o renderiza. Configurar `layout.tsx` (`metadata`, `viewport` com `themeColor` e `viewportFit: 'cover'`, `lang="pt-BR"`). Mensagens de estado e erro (`ds.md` seção 5); persistir apenas o último modo (`localStorage`, lido em `useEffect`, com try/catch), sem erro de hidratação.
  *Pronto quando:* fluxo completo funciona em Chrome Android e Safari iOS (idle → permissão → ouvindo → pausar → erro de permissão negada).
- [x] **T14b — Início por CTA, retomada e pausa por inatividade.** Atualizar o fluxo de início sem ligar o microfone no carregamento; adicionar CTA idle e início por corda (seleciona Manual), botão-ícone Pausar, estados de pausa com motivo, retomada automática ao voltar à aba com fallback após `AUTO_RESUME_TIMEOUT_MS`, pausa após `IDLE_TIMEOUT_MS` sem leitura válida e tom de referência utilizável em idle sem microfone. Implementar a lógica pura de inatividade e testes com `nowMs`.
  *Pronto quando:* `npm run typecheck`, `npm run lint`, `npm run test`; A10–A12; browser verifica não solicitar permissão ao carregar, CTA e corda iniciam corretamente, pausa/retorno de aba e inatividade em 2,5 min (pode reduzir temporariamente a constante para teste manual, restaurando `150000` depois).
## Fase 4: PWA Offline, Deploy e Calibração Real
- [x] **T15 — PWA com Serwist.** Instalar o pacote do Serwist compatível com a versão do Next (ver AGENTS.md, seção 2; se for `@serwist/next`, usar `next build --webpack`). `app/manifest.ts` (nome, `display: standalone`, `orientation: portrait`, cores `#09090B`, ícones 192/512/maskable), `app/sw.ts` com precache dos assets de build e da rota `/`, mais `additionalPrecacheEntries` para **`/worklets/pitch-processor.js`** e ícones, fallback para `/`, `skipWaiting` + `clientsClaim`, registro do SW, `appleWebApp` na `metadata`, `apple-touch-icon`. SW desativado em dev.
  *Pronto quando:* em `next build` + `next start`, DevTools → Application mostra manifest válido, SW ativo e o worklet no cache; recarregar com a rede desligada funciona.
- [x] **T16 — Deploy HTTPS e teste de instalação.** Avaliar `output: 'export'` e publicar em host com HTTPS (Cloudflare Pages, Netlify, GitHub Pages ou Vercel). Instalar na tela inicial em Android e iOS e abrir em **modo avião**.
  *Pronto quando:* critério A7 do `spec.md` passa nos dois sistemas (anotar qualquer diferença de comportamento de permissão no iOS standalone).
  _Andamento (2026-12-29): `output: 'export'` adotado e publicado na Vercel; offline e atualização do SW validados localmente em Chrome. Android validado pelo usuário no Galaxy S23 (instalação, modo avião e atualização sem tela branca). iPhone 14: instalado pela tela inicial, pede permissão do microfone ao abrir e funciona em modo avião. Concluída (2026-12-29)._
- [ ] **T17 — Calibração com violão real.** _(Reaberta em 2026-12-29: faltava a evidência do item 6 em "Decisões" do `spec.md`.)_ Checklist:
  1. Silêncio ambiente por 60 s: sem leitura espúria (A6). Se houver, subir `RMS_GATE_ON/OFF`.
  2. Cada corda solta, ataque forte e fraco, deixando decair: sem salto de oitava, sem perder o sinal cedo demais. Ajustar `YIN_THRESHOLD` (0.15 → 0.20 se E2/A2 falharem) e `SIGNAL_HOLD_MS`.
  3. Ruído leve (TV baixa, conversa): sem troca de nota no modo Manual.
  4. Comparar com um tom de referência conhecido ou outro afinador confiável: `<= 3 cents` (A8).
  5. Medir latência e tempo de análise por frame (A9). Se `> 5 ms`, mover YIN para Web Worker. Abrir o app com `?debug` para ver o painel de diagnóstico.
  6. Registrar valores finais das constantes e o dispositivo usado em "Decisões" no `spec.md`.
  *Pronto quando:* A6, A8 e A9 atendidos.
## Fase 5: v1.1, ganhos rápidos
Aprovada em 2026-12-29. Detalhes em `spec.md`, seção 10. Começa após a T17.
- [x] **T18 — `ds.md` da v1.1.** Especificar no `ds.md`: painel de ajustes (bottom sheet de um nível) e o botão que o abre, linha de resumo dos ajustes fora do padrão, ✓ por corda + "N de M afinadas" + "Recomeçar", barra de nível do microfone, mensagens novas de status ("Todas as cordas afinadas", "Próxima: corda N, <nota>"), notação Dó-Ré-Mi na nota grande e no seletor (letras continua o padrão), seletor com 6 ou 4 cordas.
  *Pronto quando:* `ds.md` atualizado e aprovado pelo usuário.
  _Concluída (2026-12-29): `ds.md` aprovado pelo usuário, incluindo as decisões registradas em "Decisões" do `spec.md`._
- [x] **T19 — Ajustes persistidos.** Tipo `Settings`, padrões, type guard campo a campo e (de)serialização em módulo puro; migração de `afinador:last-mode`; leitura em `useEffect` com try/catch, gravação a cada mudança; `Tuner` passa a usar os ajustes em vez do armazenamento só do modo.
  *Pronto quando:* A13 passa; sem erro de hidratação; recarregar a página mantém os ajustes.
  _Concluída (2026-12-29): A13 em `lib/settings.test.ts`; hidratação sem divergência e recarga cobertas em `components/Tuner.lifecycle.test.tsx` (jsdom, Strict Mode)._
- [x] **T20 — Notação Dó-Ré-Mi.** `formatNoteName(pitchClass, notation)` puro; aplicar na nota grande, no seletor, nas mensagens e nos `aria-label`; opção no painel de ajustes.
  *Pronto quando:* A16 passa; "Sol♯" + oitava cabe em 360 px sem quebrar linha, nos dois sistemas.
  _Concluída (2026-12-29): A16 em `lib/note-names.test.ts`; medição a 360 px registrada em "Decisões" do `spec.md`._
- [x] **T21 — Nível do microfone.** Pipeline emite o degrau de nível quantizado (dBFS); componente da barra com a marca do gate; visível só em `listening`; `aria-hidden`.
  *Pronto quando:* A17 passa; em silêncio estável não há re-render por frame (mesma referência de estado).
  _Concluída (2026-12-29): A17 em `lib/audio/level-meter.test.ts` e `frame-pipeline.test.ts`; ausência de re-render em silêncio em `hooks/useTuner.lifecycle.test.tsx`._
- [ ] **T22 — Progresso das cordas.** `lib/audio/tuning-progress.ts` puro (`nowMs` injetado): marcar com `TUNED_CONFIRM_MS` em `in-tune`, desmarcar com `TUNED_CONFIRM_MS` em `out-of-tune`, regras de Auto e Manual, reset pelas trocas de contexto. UI: ✓ no seletor, "N de M afinadas", "Recomeçar".
  *Pronto quando:* A14 passa; no celular, afinar as 6 cordas mostra os 6 ✓ e "Recomeçar" limpa.
  _Andamento (2026-12-29): A14 em `lib/audio/tuning-progress.test.ts`; fluxo ✓ → "Recomeçar" coberto em jsdom (`components/Tuner.lifecycle.test.tsx`). Falta a validação no celular com violão (6 ✓ e "Recomeçar"); sem essa evidência em "Decisões", a tarefa fica aberta._
- [ ] **T23 — Avanço automático no Manual.** No módulo de progresso: avanço após `ADVANCE_DELAY_MS` para a próxima corda sem ✓, janela `ADVANCE_SETTLE_MS` com leituras ignoradas e sem contar inatividade, "Todas as cordas afinadas", anúncio "Próxima: corda N" no status; opção `autoAdvance` no painel.
  *Pronto quando:* A15 passa; A23 (afinar as 6 cordas sem tocar na tela) validado no celular com violão.
  _Andamento (2026-12-29): A15 em `lib/audio/tuning-progress.test.ts` e `frame-pipeline.test.ts`; fluxo E2 → corda 5 com "Próxima: corda 5, A" e o switch do painel cobertos em jsdom. Falta o A23 no celular com violão; sem essa evidência em "Decisões", a tarefa fica aberta._
- [ ] **T24 — Vibração ao afinar.** `useHaptics` ("use client"): um pulso por corda marcada, suspensão da detecção durante pulso + cauda, feature detection com opção desabilitada e texto "Não disponível neste aparelho" quando não houver suporte.
  *Pronto quando:* A18 passa (com `navigator.vibrate` falso); A24 validado no Android e no iOS.
  _Andamento (2026-12-29): A18 em `hooks/useHaptics.lifecycle.test.tsx` (com e sem `navigator.vibrate`) e no fluxo do `Tuner` em jsdom. Falta o A24 (Android: vibra sem leitura espúria com o celular apoiado no violão; iOS: opção desabilitada); sem essa evidência em "Decisões", a tarefa fica aberta._
## Fase 6: v1.1, médio esforço
Aprovada em 2026-12-29.
- [ ] **T25 — Contexto de afinação no DSP.** `TuningContext` (`spec.md` 10.4): `pitch.ts` parametrizado por `a4Hz`; `detectPitch` recebe a faixa de frequência; `tuning-state` e `frame-pipeline` recebem o contexto por frame, com reset na troca; alvos em vez do `STRINGS` global; janela Manual adaptativa por corda (RF17). Só refatoração: o contexto padrão reproduz o MVP.
  *Pronto quando:* A22 passa (suíte atual verde sem alterar limites); testes novos do reset por troca de contexto e da janela adaptativa.
- [ ] **T26 — Calibração do Lá (A4).** Ajuste `a4Hz` (`A4_MIN_HZ`..`A4_MAX_HZ`) no painel, aplicado aos alvos, à nota em Auto e ao tom de referência; aparece no resumo quando ≠ 440.
  *Pronto quando:* parte de A4 do critério A19 passa; o tom de referência toca a frequência calibrada.
- [ ] **T27 — Afinações alternativas (violão 6).** Presets da tabela de RF17 como dados (MIDI); seletor de afinação no painel; nomes das cordas no seletor seguem o preset; troca reinicia progresso e modo.
  *Pronto quando:* A20 passa; matriz A1 reduzida verde para as cordas mais graves novas (D2, E♭2).
- [ ] **T28 — Capotraste.** `capoFret` 0..`CAPO_MAX_FRET` no painel; alvos `midi + capoFret`; seletor mostra a nota soando; resumo "Capo N"; tom de referência transposto.
  *Pronto quando:* parte de capo do critério A19 passa.
- [ ] **T29 — Cavaquinho.** Definição de instrumento (presets e faixa do YIN de RF18); seletor com 4 cordas conforme o `ds.md`; troca de instrumento no painel; ampliar a suíte de aceitação para as cordas do cavaquinho.
  *Pronto quando:* A21 passa (ou o resultado fica registrado e a decisão é tomada com o usuário); A25 validado com cavaquinho real.
## Backlog (fora do MVP e da v1.1)
Violão de 7 cordas, viola caipira, outros instrumentos, modo claro, metrônomo, modo estroboscópico de alta precisão, checagem de oitava na 12ª casa, histórico.
 