# spec.md — Especificação Técnica e Funcional (MVP)
 
## 1. Objetivo
Entregar um afinador de violão preciso, responsivo e sem distrações, instalável na tela inicial do smartphone como PWA e funcional offline.
 
## 2. Escopo
**Dentro do MVP:** afinação padrão (A4 = 440 Hz), 6 cordas, modo Automático e Manual, tom de referência, wake lock, PWA offline, tema escuro.
 
**Fora do MVP (backlog):** afinações alternativas (Drop D, DADGAD…), calibração de A4, outros instrumentos, histórico, ajustes persistidos além do último modo usado, i18n.

**v1.1 (aprovada):** parte do backlog está especificada na seção 10 (afinações alternativas, calibração de A4, capotraste, cavaquinho, ajustes persistidos, progresso das cordas, avanço automático, notação Dó-Ré-Mi, nível do microfone, vibração).
 
## 3. Requisitos Funcionais
- **RF01 — Ativação de Áudio:** no estado `idle`, o usuário inicia pelo CTA central **"Toque para afinar"** ou tocando uma das cordas; o CTA inicia em Auto, enquanto tocar numa corda inicia a captura já em modo Manual com aquela corda travada. `AudioContext` e `getUserMedia` são chamados dentro do handler do gesto. O microfone nunca inicia automaticamente ao carregar a página.
- **RF02 — Modo Automático:** cromático. Detecta a fundamental, identifica a nota mais próxima (nome + oitava) e o desvio em *cents* em relação a ela. Destaca no seletor a corda padrão mais próxima, somente se estiver a até `STRING_HIGHLIGHT_MAX_CENTS` dela; caso contrário, nenhuma corda é destacada.
- **RF03 — Modo Manual (trava de corda):** o usuário seleciona uma das 6 cordas (E2, A2, D3, G3, B3, E4). O alvo é **a frequência dessa corda**, não a nota mais próxima: `cents = 1200 * log2(freq / freqAlvoDaCorda)`. Leituras a mais de `MANUAL_LOCK_WINDOW_CENTS` do alvo são ignoradas (outra corda, harmônico ou ruído). Isso impede o falso "Afinado" em uma nota errada quando a corda está muito fora do tom.
- **RF04 — Indicador Visual:** nota detectada, frequência em Hz, desvio em cents, direção e estado.
  - Convenção de sinal: `cents < 0` = grave (abaixo do alvo) → "Apertar"; `cents > 0` = agudo → "Afrouxar".
  - Estados: **Afinado** (`|cents| <= 4`), **Quase** (`4 < |cents| <= 15`), **Desafinado** (`> 15`), **Sem sinal**.
  - A escala visual vai de −50 a +50; fora dela o ponteiro encosta na extremidade e a seta de direção continua indicando o sentido.
  - Histerese no estado Afinado (ver 5.4) para evitar piscar na borda.
- **RF05 — Tom de Referência:** botão que toca a corda selecionada, inclusive em `idle`, sem ligar o microfone. No modo Automático usa a corda destacada; se nenhuma estiver destacada, fica desabilitado. Em Manual usa a corda travada.
- **RF06 — Manter Tela Ativa:** Screen Wake Lock enquanto o microfone estiver ativo; reobter ao voltar para a aba; falha silenciosa se não houver suporte.
- **RF07 — Uso Offline (PWA):** funcionar sem conexão após o primeiro carregamento, incluindo o worklet.
- **RF08 — Estados e Erros:** a UI cobre `idle`, `requesting`, `listening`, `paused`, `error` (`permission-denied`, `no-device`, `unsupported`, `insecure-context`) com mensagem clara e ação sugerida (ver `ds.md`).
- **RF09 — Retomada e inatividade:**
  - Ao voltar à aba depois de ela ter sido ocultada, tentar retomar sem novo gesto usando `AudioContext.resume()` e `getUserMedia`. Se o contexto não chegar a `running` dentro de `AUTO_RESUME_TIMEOUT_MS`, liberar os recursos da tentativa e exibir **"Toque para retomar"** (`paused`, `reason: 'resume-required'`). Se o navegador não permitir a retomada automática, a ação explícita do usuário inicia uma nova sessão.
  - Após `IDLE_TIMEOUT_MS` sem leitura de pitch válida, pausar automaticamente, liberar os recursos de captura e exibir **"Pausado por inatividade"** (`paused`, `reason: 'inactivity'`). Cada leitura válida reinicia o prazo. O prazo não avança enquanto a detecção estiver suspensa pelo tom de referência ou por sua cauda de 300 ms.
## 4. Máquina de Estados do Tuner
```ts
type TunerStatus =
  | { kind: 'idle' }
  | { kind: 'requesting' }
  | { kind: 'listening' }
  | { kind: 'paused'; reason: 'user' | 'hidden' | 'inactivity' | 'resume-required' | 'interrupted' }
  | { kind: 'error'; reason: 'permission-denied' | 'no-device' | 'unsupported' | 'insecure-context' };
 
type TunerMode = { kind: 'auto' } | { kind: 'manual'; stringIndex: number };
```
- `idle` → `requesting` por gesto no CTA (Auto) ou numa corda (Manual, corda tocada).
- `listening` → `paused:user` por ação explícita, `paused:hidden` quando a página fica oculta, `paused:inactivity` após `IDLE_TIMEOUT_MS`, ou `paused:interrupted` se o contexto for interrompido. Todos liberam tracks, nós, wake lock e lease do contexto.
- `paused:hidden` → ao voltar à aba, tentar `resume()` + `getUserMedia` sem gesto. Sucesso → `listening`; se o contexto não ficar `running` em `AUTO_RESUME_TIMEOUT_MS` → `paused:resume-required`. `paused:resume-required`, `paused:user` e `paused:inactivity` retomam após o CTA/gesto do usuário.
- `AudioContext.state === 'interrupted'` (iOS: ligação, Siri) → `paused:interrupted`.
- Tom de referência tocando → detecção suspensa (ver seção 7).
## 5. Especificação Matemática e DSP
 
### 5.1 Afinação Padrão (A4 = 440 Hz)
| Corda | Nota | Hz |
|---|---|---|
| 6ª | E2 | 82.41 |
| 5ª | A2 | 110.00 |
| 4ª | D3 | 146.83 |
| 3ª | G3 | 196.00 |
| 2ª | B3 | 246.94 |
| 1ª | E4 | 329.63 |
 
No código, as frequências são **calculadas** a partir de MIDI (40, 45, 50, 55, 59, 64) e `A4_HZ`, não digitadas à mão, para não acumular erro de arredondamento.
 
### 5.2 Conversões (`pitch.ts`)
```
midiFloat = 69 + 12 * log2(freq / A4_HZ)
midi      = round(midiFloat)
freqAlvo  = A4_HZ * 2^((midi - 69) / 12)
cents     = 1200 * log2(freq / freqAlvo)      // = 100 * (midiFloat - midi)
```
Todo processamento intermediário (mediana, EMA) é feito em **`midiFloat`** (log-frequência), nunca em Hz: assim 1 cent vale o mesmo em graves e agudos, e a média entre leituras não distorce.
 
### 5.3 YIN (`yin.ts`)
Entrada: `Float32Array` com `N = 4096` amostras e `sampleRate`.
```
tauMin = floor(sampleRate / MAX_FREQ_HZ)     // 1000 Hz
tauMax = ceil (sampleRate / MIN_FREQ_HZ)     //   65 Hz
W      = YIN_WINDOW (2048)                   // requisito: N >= W + tauMax
```
1. **Diferença:** `d(τ) = Σ_{j=0}^{W-1} (x[j] − x[j+τ])²`, calculada para `τ = 1..tauMax`. A etapa 2 precisa da soma acumulada desde τ = 1, mesmo que a busca comece em `tauMin`.
2. **CMNDF:** `d'(0) = 1`; `d'(τ) = d(τ) · τ / Σ_{j=1}^{τ} d(j)`.
3. **Limiar absoluto:** o primeiro `τ >= tauMin` com `d'(τ) < YIN_THRESHOLD`; avançar enquanto `d'(τ+1) < d'(τ)` (mínimo local). **Se nenhum τ atingir o limiar, retornar `null`** (sem sinal periódico). Não usar o mínimo global como fallback: em ruído ele gera leituras falsas.
4. **Interpolação parabólica** em `τ−1, τ, τ+1` (tratar bordas) para obter `τ` fracionário. `freq = sampleRate / τ`.
5. Descartar se `freq` fora de `[MIN_FREQ_HZ, MAX_FREQ_HZ]`.
6. Saída: `{ freq: number; confidence: number } | null`, com `confidence = 1 − d'(τ)`.
`rms(buffer)` é calculado sobre a janela inteira. O gate de RMS é aplicado **antes** do YIN para economizar CPU.
 
### 5.4 Estabilização (`smoother.ts` + `tuning-state.ts`)
Pipeline por frame:
1. **Gate de amplitude com histerese:** liga acima de `RMS_GATE_ON`, desliga abaixo de `RMS_GATE_OFF`. Sem `autoGainControl`, o nível de celulares é baixo; valores devem ser calibrados em T17.
2. **YIN** (somente se o gate estiver aberto). `null` = frame inválido.
3. **Janela de manutenção (hold):** em frames inválidos, mantém a última leitura por `SIGNAL_HOLD_MS` (a corda decai e o YIN falha antes de ela silenciar); depois, volta para "Sem sinal" e **zera** o smoother.
4. **Filtro de mediana** das últimas `MEDIAN_SIZE` leituras válidas (em `midiFloat`) para eliminar outliers de oitava.
5. **Reset por salto confirmado:** se a nova leitura difere da mediana atual em mais de `JUMP_RESET_CENTS`, ela fica como candidata e não altera a saída. Se a próxima leitura válida também estiver além desse limite e a até `JUMP_RESET_CENTS` da candidata, o buffer é descartado (usuário trocou de corda). Um salto isolado não desloca a saída; a confirmação adiciona no máximo um frame de latência.
6. **EMA** no ponteiro visual: `y = y + EMA_ALPHA · (x − y)`.
7. **Modo Manual:** descartar leituras fora de `MANUAL_LOCK_WINDOW_CENTS` antes da mediana.
8. **Estado "Afinado" com histerese:** entra quando `|cents| <= IN_TUNE_ENTER_CENTS` por `IN_TUNE_MIN_FRAMES` frames consecutivos; sai quando `|cents| > IN_TUNE_EXIT_CENTS`.
### 5.5 Constantes (`constants.ts`, valores iniciais a calibrar)
| Constante | Valor | Papel |
|---|---|---|
| `A4_HZ` | 440 | Referência de afinação |
| `MIN_FREQ_HZ` / `MAX_FREQ_HZ` | 65 / 1000 | Abaixo do E2 com folga; acima do E4 + harmônicos úteis. Define `tauMax`/`tauMin` |
| `YIN_WINDOW` | 2048 | Janela de integração (≈ 3,5 períodos de E2 a 48 kHz; custo ≈ 1,5 M operações/frame) |
| `YIN_THRESHOLD` | 0.15 | Aperiodicidade máxima aceita. Mais baixo = mais rigoroso |
| `HOP_SAMPLES` | 2048 | Passo entre análises (≈ 23 frames/s a 48 kHz) |
| `RMS_GATE_ON` / `RMS_GATE_OFF` | 0.010 / 0.006 | ≈ −40 dBFS / −44 dBFS; histerese do gate |
| `SIGNAL_HOLD_MS` | 400 | Mantém leitura durante o decaimento da corda |
| `IDLE_TIMEOUT_MS` | 150000 | Pausa a captura após 2,5 min sem leitura de pitch válida |
| `AUTO_RESUME_TIMEOUT_MS` | 500 | Tempo máximo para o AudioContext voltar a `running` ao retornar à aba sem gesto |
| `MEDIAN_SIZE` | 5 | Janela da mediana (≈ 220 ms) |
| `EMA_ALPHA` | 0.25 | Suavização do ponteiro |
| `JUMP_RESET_CENTS` | 80 | Salto que indica nova nota |
| `IN_TUNE_ENTER_CENTS` / `IN_TUNE_EXIT_CENTS` | 4 / 6 | Histerese do "Afinado" |
| `IN_TUNE_MIN_FRAMES` | 3 | Estabilidade mínima antes de acender o verde |
| `NEAR_TUNE_CENTS` | 15 | Limite amarelo/vermelho |
| `STRING_HIGHLIGHT_MAX_CENTS` | 100 | Distância máxima para destacar corda no modo Auto |
| `MANUAL_LOCK_WINDOW_CENTS` | 300 | Janela aceita no modo Manual |
 
## 6. Captura de Áudio
Grafo: `MediaStreamAudioSourceNode → AudioWorkletNode → GainNode(0) → destination`.
 
Contrato worklet → main (`messages.ts`):
```ts
type WorkletFrame = {
  type: 'frame';
  samples: Float32Array;   // 4096 amostras lineares (mais antiga → mais recente), transferida
  sampleRate: number;      // `sampleRate` global do worklet
};
```
O worklet acumula blocos de 128 amostras no ring buffer e posta um `WorkletFrame` a cada `HOP_SAMPLES` amostras, somente depois do buffer estar cheio pela primeira vez. A main thread valida a mensagem com type guard.
 
## 7. Tom de Referência
- `OscillatorNode` com `PeriodicWave`. Alto-falantes de celular reproduzem mal abaixo de ~150 Hz, então para E2, A2 e D3 a onda **deve** incluir harmônicos (ex.: amplitudes relativas 1, 0.6, 0.35, 0.2 nos 4 primeiros) — o ouvido reconstrói a altura da fundamental. Para G3, B3 e E4, pode ser mais pura.
- Envelope no `GainNode`: ataque de ~20 ms, release de ~80 ms (`linearRampToValueAtTime`/`setTargetAtTime`); nunca `start/stop` abrupto com ganho cheio (clique).
- Ganho máximo conservador (≈ 0.3). Para automaticamente após ~4 s ou ao tocar de novo.
- **Detecção suspensa** enquanto o tom toca e por ~300 ms depois, para o microfone não captar o próprio tom. A UI mostra "Tocando referência".
- Funciona com o microfone desligado (usa o mesmo `AudioContext`, criado no gesto).
- No estado `idle`, o botão continua disponível se houver alvo Manual; isso permite ouvir a referência sem iniciar o microfone.
## 8. PWA
- Manifest em `app/manifest.ts`: `name`, `short_name`, `start_url: '/'`, `display: 'standalone'`, `orientation: 'portrait'`, `theme_color` e `background_color` = `#09090B`, ícones 192/512 e `maskable` 512.
- Service Worker (Serwist, `app/sw.ts`) com precache de **todos** os assets de build e da rota `/`, e também de `/worklets/pitch-processor.js` e dos ícones de `public/` (confirmar que entram no precache; usar `additionalPrecacheEntries` se necessário). Esquecer o worklet quebra o app offline. Fallback de navegação para `/`.
- Atualização: `skipWaiting` + `clientsClaim`, com o SW novo assumindo na próxima abertura.
- O SW fica desativado em desenvolvimento; PWA e offline são validados somente em build de produção.
- HTTPS obrigatório em produção (`getUserMedia` só funciona em contexto seguro; `localhost` é exceção).
- Preferência de deploy: `output: 'export'` (estático) em host com HTTPS; Vercel também serve.
- iOS: `appleWebApp` na `metadata` do Next, `apple-touch-icon`. Validar em dispositivo real (comportamento de permissão de microfone no modo standalone).
## 9. Critérios de Aceite
Automatizados (Vitest, sinais sintéticos, PRNG com seed):
- **A1 — Precisão:** para cada corda × desvios {−40, −15, −5, 0, +5, +15, +40 cents} × sample rates {44100, 48000} × perfis de harmônicos {fundamental dominante; 2º harmônico dominante, fundamental −6 dB; com 3º harmônico}: erro `|cents| <= 1.5` com SNR 30 dB. Meta com SNR 20 dB: `<= 3 cents` (se não atingir, documentar o resultado e ajustar).
- **A2 — Silêncio e ruído:** 1000 frames de zeros, de ruído abaixo do gate e de ruído branco alto (RMS 0.05) retornam `null` / "Sem sinal" em 100% dos casos.
- **A3 — Sem erro de oitava** em toda a matriz de A1.
- **A4 — Smoother:** um outlier de oitava entre 5 leituras não altera a saída; troca de corda (salto > `JUMP_RESET_CENTS`) converge sem arrasto; "Afinado" não pisca com leitura oscilando entre 3 e 5 cents.
- **A5 — Modo Manual:** com E2 travada, uma leitura de A2 é ignorada e uma de E2 −80 cents mostra −80 (nunca "Afinado" em D#2).
Manuais (dispositivo real):
- **A6:** em silêncio ambiente por 60 s, o ponteiro não se move e nenhuma nota é exibida.
- **A7:** instalado e aberto em modo avião, o app carrega e afina.
- **A8:** violão real em ambiente silencioso, comparado com um tom de referência conhecido ou outro afinador confiável: diferença `<= 3 cents`.
- **A9:** latência da palhetada até a primeira leitura `<= 300 ms`; análise por frame `< 5 ms` na main thread.
- **A10:** com relógio `nowMs` injetado, o timeout de inatividade só pausa após `IDLE_TIMEOUT_MS` sem leitura válida; qualquer leitura válida reinicia o contador; detecção suspensa pelo tom não dispara o timeout.
- **A11:** em `idle`, tocar no CTA inicia o microfone; tocar numa corda inicia o microfone e trava exatamente essa corda em Manual.
- **A12:** ao voltar à aba, desktop/Android retomam a escuta sem novo toque ou exibem "Toque para retomar" após `AUTO_RESUME_TIMEOUT_MS`; validar o resultado em dispositivo real e anotar o comportamento em iOS.
## 10. Evolução v1.1 (aprovada em 2026-12-29)
Itens retirados do backlog para a próxima versão. Esta seção complementa as anteriores; onde houver conflito com o MVP, vale esta seção. Princípios mantidos: 100% offline, sem backend, DSP puro e determinístico, uma tela principal sem distrações, alvos de toque ≥ 48 px.

### 10.1 Escopo
**Fase A, ganhos rápidos (sem mudar a detecção):** progresso das cordas, avanço automático no Manual, notação Dó-Ré-Mi, indicador de nível do microfone, vibração ao afinar.

**Fase B, médio esforço (muda o contexto de afinação do DSP):** afinações alternativas, calibração do Lá (A4), capotraste e cavaquinho.

**Continua fora:** violão de 7 cordas, viola caipira, histórico, metrônomo, acordes/lições/jogos, modo estroboscópico de alta precisão (exige melhorar a precisão a 20 dB de SNR antes; ver T07 em "Decisões"), checagem de oitava na 12ª casa, tema claro, i18n.

### 10.2 Ajustes persistidos
Substitui a regra "persistir apenas o último modo".
```ts
type Notation = 'letters' | 'solfege';

type Settings = {
  version: 1;
  instrumentId: InstrumentId;   // ver 10.5
  tuningId: string;             // preset do instrumento
  capoFret: number;             // inteiro 0..CAPO_MAX_FRET
  a4Hz: number;                 // inteiro A4_MIN_HZ..A4_MAX_HZ
  notation: Notation;
  haptics: boolean;
  autoAdvance: boolean;
  lastMode: TunerMode;          // stringIndex válido para a afinação atual
};
```
- Padrões: violão 6 cordas, afinação padrão, capo 0, A4 = 440, notação `letters`, `haptics: true`, `autoAdvance: true`, modo Auto.
- Uma chave (`afinador:settings`), lida somente em `useEffect`, validada por type guard campo a campo. Valor ausente, inválido, de outra versão ou incoerente (ex.: `tuningId` de outro instrumento, `stringIndex` fora da afinação) cai no padrão daquele campo, nunca em erro. Na primeira leitura, migra a chave antiga `afinador:last-mode` para `lastMode`.
- Trocar instrumento, afinação, capo ou A4 zera o smoother, o estado "Afinado", o progresso das cordas (10.3) e volta o modo para Auto se o `stringIndex` deixar de existir.

### 10.3 Fase A: requisitos
- **RF10 — Progresso das cordas.** Uma corda é marcada como afinada (✓) quando o estado fica `in-tune` nela por `TUNED_CONFIRM_MS` contínuos. "Nela" significa: em Manual, a corda travada; em Auto, a corda destacada cuja nota alvo é a mesma nota mais próxima detectada. A marca só sai se a corda for medida `out-of-tune` (`|cents| > NEAR_TUNE_CENTS`) por `TUNED_CONFIRM_MS` contínuos, para que o ataque da palhetada (que começa agudo) não apague a marca. O seletor mostra o ✓ em cada corda e um resumo "N de M afinadas"; um botão "Recomeçar" limpa tudo. O progresso vale para a sessão da página (não é persistido) e é zerado pelas trocas de 10.2. Lógica pura em `lib/audio/tuning-progress.ts`, com tempo injetado (`nowMs`).
- **RF11 — Avanço automático (somente Manual, se `autoAdvance`).** Quando a corda travada recebe o ✓, após `ADVANCE_DELAY_MS` (tempo para o usuário ver o "Afinado") a trava passa para a próxima corda sem ✓, na ordem do seletor (da mais grave para a mais aguda, voltando ao início). Durante `ADVANCE_SETTLE_MS` após o avanço, leituras são ignoradas (a corda anterior ainda soa) e o prazo de inatividade não avança, como na suspensão do tom de referência. Com todas as cordas marcadas, não avança e o status mostra "Todas as cordas afinadas". O avanço é anunciado no status (`aria-live`): "Próxima: corda 5, Lá".
- **RF12 — Notação.** `letters` (E, A, D, G, B, E; sustenidos `C♯`…) ou `solfege` (Mi, Lá, Ré, Sol, Si, Mi; `Dó♯`…). Vale para a nota grande, o seletor, as mensagens e os `aria-label`. Notas detectadas usam sempre sustenido; nomes de presets podem usar bemol ("Meio tom abaixo (E♭)"). Função pura `formatNoteName(pitchClass, notation)`. O layout tem que comportar o nome mais longo ("Sol♯" + oitava) em 360 px sem quebrar linha.
- **RF13 — Nível do microfone.** Enquanto `listening`, uma barra discreta mostra o nível de entrada, para o usuário saber se o microfone está ouvindo mesmo em "Toque uma corda". O pipeline converte o RMS do frame em dBFS e quantiza em degraus de `LEVEL_METER_STEP_DB` entre `LEVEL_METER_MIN_DB` e 0 dBFS; a barra marca o limiar `RMS_GATE_ON`. Só o degrau (não o RMS bruto) entra no estado de UI, para manter a otimização "mesma referência quando nada muda" (ver "Decisões", R3). Decorativa: `aria-hidden`, sem `aria-live`.
- **RF14 — Vibração ao afinar (se `haptics`).** Um pulso de `HAPTIC_PULSE_MS` quando uma corda recebe o ✓ (uma vez por marcação, não a cada entrada em `in-tune`). Como o celular pode estar apoiado no violão, a detecção fica suspensa durante o pulso e por `HAPTIC_DETECTION_TAIL_MS` depois, pelo mesmo mecanismo do tom de referência. Feature detection de `navigator.vibrate`; sem suporte (ex.: Safari iOS), a opção aparece desabilitada com o texto "Não disponível neste aparelho" e nada falha.

### 10.4 Fase B: contexto de afinação no DSP
Hoje as cordas (`STRINGS`) e o `A4_HZ` são globais. A fase B os transforma em um parâmetro explícito, sem quebrar o determinismo:
```ts
type TuningTarget = { midi: number; frequency: number; stringNumber: number; stringIndex: number };

type TuningContext = {
  a4Hz: number;
  targets: readonly TuningTarget[];   // já com capo e A4 aplicados
  minFreqHz: number;                  // faixa do YIN para o instrumento
  maxFreqHz: number;
  manualLockWindowCents: number;      // ver RF17
};
```
- `pitch.ts`: as conversões recebem `a4Hz` (padrão `A4_HZ`): `midiFloat = 69 + 12·log2(freq / a4Hz)`; `freqAlvo = a4Hz · 2^((midi − 69)/12)`. As frequências dos alvos continuam calculadas a partir de MIDI, nunca digitadas.
- `yin.ts`: `detectPitch(samples, sampleRate, range)`; `tauMin`/`tauMax` derivados de `range` e do `sampleRate`. Requisito mantido: `N ≥ YIN_WINDOW + tauMax`.
- `tuning-state.ts` e `frame-pipeline.ts`: recebem o `TuningContext` por frame; trocar o contexto equivale a trocar o modo (reset).
- Com o contexto padrão (violão 6, padrão, capo 0, 440 Hz), o comportamento e a suíte de aceitação atuais ficam idênticos.

### 10.5 Fase B: requisitos
- **RF15 — Calibração do Lá.** `a4Hz` inteiro de `A4_MIN_HZ` a `A4_MAX_HZ` (padrão 440). Afeta alvos, nome/cents da nota em Auto e o tom de referência.
- **RF16 — Capotraste.** `capoFret` de 0 a `CAPO_MAX_FRET`: cada alvo vira `midi + capoFret`. O seletor continua mostrando a corda e a nota soando (ex.: com capo 2 a 6ª corda mostra F♯2). Afeta o tom de referência.
- **RF17 — Afinações alternativas e janela Manual adaptativa.** Presets por instrumento, definidos por MIDI (da corda mais grave para a mais aguda):

| Instrumento | Preset | MIDI | Notas |
|---|---|---|---|
| Violão 6 | Padrão | 40 45 50 55 59 64 | E2 A2 D3 G3 B3 E4 |
| Violão 6 | Meio tom abaixo | 39 44 49 54 58 63 | E♭2 A♭2 D♭3 G♭3 B♭3 E♭4 |
| Violão 6 | Drop D | 38 45 50 55 59 64 | D2 A2 D3 G3 B3 E4 |
| Violão 6 | DADGAD | 38 45 50 55 57 62 | D2 A2 D3 G3 A3 D4 |
| Violão 6 | Open G | 38 43 50 55 59 62 | D2 G2 D3 G3 B3 D4 |
| Violão 6 | Open D | 38 45 50 54 57 62 | D2 A2 D3 F♯3 A3 D4 |
| Cavaquinho | Padrão (Ré-Sol-Si-Ré) | 62 67 71 74 | D4 G4 B4 D5 |
| Cavaquinho | Ré-Sol-Si-Mi | 62 67 71 76 | D4 G4 B4 E5 |

  Em algumas afinações, cordas vizinhas ficam a menos de 300 cents (DADGAD: G3→A3 = 200 cents), e a janela fixa de 300 cents aceitaria a corda vizinha. Por isso a janela Manual passa a ser `min(MANUAL_LOCK_WINDOW_CENTS, menorDistânciaAVizinha − MANUAL_LOCK_NEIGHBOR_MARGIN_CENTS)`, calculada por corda. Na afinação padrão continua 300 cents (a menor distância é 400 cents, G3→B3).
- **RF18 — Instrumentos.** Violão 6 cordas e cavaquinho; cada instrumento define seus presets e a faixa do YIN:

| Instrumento | `minFreqHz` | `maxFreqHz` | Observação |
|---|---|---|---|
| Violão 6 | 65 | 1000 | Igual ao MVP |
| Cavaquinho | 200 | 1250 | Piso alto: menos custo e menos ruído grave aceito. Teto acima de 1000 porque E5 + capo 7 = B5 ≈ 988 Hz (≈ 1001 Hz com A4 446), e a janela Manual precisa de folga acima disso |

  O seletor de cordas passa a ter 4 ou 6 botões (ver 10.7). Trocar instrumento zera o progresso e volta para Auto.

### 10.6 Constantes novas (`constants.ts`, valores iniciais a calibrar)
| Constante | Valor | Papel |
|---|---|---|
| `TUNED_CONFIRM_MS` | 500 | Tempo contínuo em "Afinado" (ou desafinado) para marcar (ou desmarcar) uma corda |
| `ADVANCE_DELAY_MS` | 800 | Espera entre o ✓ e o avanço automático da trava |
| `ADVANCE_SETTLE_MS` | 1000 | Leituras ignoradas após o avanço, enquanto a corda anterior ainda soa |
| `LEVEL_METER_MIN_DB` / `LEVEL_METER_STEP_DB` | −60 / 5 | Faixa (dBFS) e resolução da barra de nível |
| `HAPTIC_PULSE_MS` | 40 | Duração do pulso de vibração |
| `HAPTIC_DETECTION_TAIL_MS` | 100 | Detecção suspensa após o pulso |
| `A4_MIN_HZ` / `A4_MAX_HZ` | 432 / 446 | Faixa da calibração do Lá |
| `CAPO_MAX_FRET` | 7 | Casa máxima do capotraste |
| `MANUAL_LOCK_NEIGHBOR_MARGIN_CENTS` | 50 | Margem entre a janela Manual e a corda vizinha |

### 10.7 Interface (detalhar no `ds.md` antes de implementar)
- **Ajustes:** um painel inferior (bottom sheet) de um só nível, aberto por um botão-ícone no topo, com: instrumento, afinação, capotraste, Lá de referência, notação, vibração e avanço automático. É uma exceção controlada à regra "sem menus" do `ds.md`.
- **Resumo na tela principal:** linha discreta com o que difere do padrão (ex.: "Drop D · Capo 2 · 442 Hz"); tocar nela abre os ajustes. Com tudo no padrão, não aparece.
- **Seletor:** ✓ por corda, "N de M afinadas" e "Recomeçar"; 6 botões (violão) ou 4 (cavaquinho) numa linha.
- **Status:** "Todas as cordas afinadas", "Próxima: corda N, <nota>".

### 10.8 Decisões da proposta (2026-12-29)
1. Violão de 7 cordas e viola caipira ficam fora da v1.1; com isso, a faixa do YIN do violão continua 65–1000 Hz.
2. Notação padrão: `letters`, como no MVP; `solfege` é opcional nos ajustes.

### 10.9 Critérios de aceite
Automatizados (Vitest, `nowMs` injetado, sinais sintéticos com seed):
- **A13 — Ajustes:** valor ausente, malformado, de outra versão ou incoerente cai no padrão campo a campo; a chave antiga `afinador:last-mode` é migrada; nada é lido durante a renderização.
- **A14 — Progresso:** a corda só é marcada após `TUNED_CONFIRM_MS` contínuos em `in-tune`; um ataque desafinado mais curto que `TUNED_CONFIRM_MS` não remove a marca; `out-of-tune` por `TUNED_CONFIRM_MS` remove; trocas de 10.2 zeram.
- **A15 — Avanço:** com E2 travada e marcada, após `ADVANCE_DELAY_MS` a trava vai para a próxima corda sem ✓ (pulando as marcadas); leituras durante `ADVANCE_SETTLE_MS` são ignoradas e não contam como atividade nem como inatividade; com todas marcadas não avança; desligado (`autoAdvance: false`) nunca avança.
- **A16 — Notação:** as 12 classes de altura mapeiam corretamente nos dois sistemas.
- **A17 — Nível:** quantização correta nos limites dos degraus; em silêncio estável o pipeline devolve a mesma referência de estado.
- **A18 — Vibração:** um pulso por corda marcada; detecção suspensa durante pulso + cauda; sem `navigator.vibrate`, nenhum erro.
- **A19 — A4 e capo:** alvos calculados a partir de MIDI, `a4Hz` e `capoFret` (±0,01 Hz); com A4 = 432, um sinal de 432 Hz lê A4 a 0 cents; matriz A1 reduzida (6 cordas × {−15, 0, +15} cents × 2 sample rates) passa com A4 = 432 e 446.
- **A20 — Afinações:** as frequências de todos os presets de 10.5 conferem (±0,01 Hz); em DADGAD com G3 travada, uma leitura de A3 é ignorada e a de G3 −80 cents mostra −80.
- **A21 — Cavaquinho:** matriz A1–A3 completa para as cordas do cavaquinho (D4, G4, B4, D5, E5), em 44100 e 48000 Hz; A2 (silêncio e ruído) passa com a faixa do cavaquinho. Se a meta de 1,5 cents a 30 dB não for atingida, registrar em "Decisões" e parar para decidir.
- **A22 — Sem regressão:** com o contexto padrão, toda a suíte atual (A1–A12) passa sem alterar limites.

Manuais (dispositivo real):
- **A23:** afinar as 6 cordas no Manual com avanço automático sem tocar na tela.
- **A24:** no Android, a vibração acontece e não gera leitura espúria com o celular apoiado no violão; no iOS a opção aparece desabilitada.
- **A25:** com cavaquinho real, diferença `<= 3 cents` em relação a outro afinador.

## 11. Decisões
- Next.js (App Router) já adotado no projeto: usado como shell client-side; sem API/Server Actions; SSR limitado a `layout`/`page` finos; PWA via Serwist.
- Médias e medianas em log-frequência (`midiFloat`).
- Sem fallback de mínimo global no YIN: prefere "sem sinal" a leitura incorreta.
- Setup T01: manter a estrutura existente na raiz (`app/`, `lib/`, `hooks/`, `components/`); usar `@tailwindcss/postcss` para integrar Tailwind v4; usar Vitest 3.2.4 por compatibilidade com `@types/node` 20 do projeto.
- T05: confirmar um salto maior que `JUMP_RESET_CENTS` com uma segunda leitura próxima antes de resetar o smoother; isso preserva a saída diante de um outlier isolado e acrescenta no máximo um frame de latência na troca de nota.
- T07: a matriz A1 ficou abaixo de 1.5 cents em todos os casos a 30 dB (máximo 0.742). A 20 dB, a meta de 3 cents não foi atingida: erro máximo de 5.428 cents em E2 −40 cents, perfil fundamental dominante, 48 kHz; a suíte usa 5.5 cents como limite observado até otimização posterior. Reduzir `YIN_THRESHOLD` para 0.10 não alterou esse resultado; refinamento parabólico com janela estendida piorou a precisão e foi revertido, portanto `YIN_THRESHOLD` permanece em 0.15.
- T10: microfone e tom de referência compartilham um `AudioContext` por leases; pausar o microfone não interrompe um tom já iniciado, e o contexto fecha após a liberação do último lease. Após validação em violão real, o ganho do tom foi aumentado de 0.3 para 0.4 (amplitude relativa) a pedido do usuário.
- T13: ao trocar de Auto para Manual, travar a corda destacada; sem destaque, iniciar na E2 (corda 6).
- T15: PWA usa Serwist 9.5.15 integrado ao Next 16 via build Webpack; o worklet, rota `/`, ícones e assets do build são precacheados, com fallback de navegação para `/` e ativação via `skipWaiting`/`clientsClaim`.
- T14b: o microfone nunca liga ao carregar a página; a ativação inicial exige gesto explícito para respeitar autoplay, consentimento contextual de permissão, privacidade e bateria. A retomada após retorno à aba é apenas uma tentativa e sempre oferece recuperação por gesto.
- PWA (correção de atualização): entradas de precache com URL estável não usam mais `revision: null`. `/` recebe uma revisão nova a cada build (o HTML referencia chunks com hash daquele build; com revisão fixa, o SW serviria um HTML antigo apontando para chunks já removidos). Worklet e ícones usam hash SHA-256 do conteúdo, sendo rebaixados só quando mudam. `public/sw.js` é gerado pelo build e deixou de ser versionado.
- T14/T14b: validação manual em aparelho real confirmada pelo usuário em 2026-12-29 (Chrome Android e Safari iOS); dispositivos e versões não foram informados.
- T17: reaberta em 2026-12-29 por falta de evidência registrada (dispositivo, constantes finais, medições de A6/A8/A9). As constantes de `constants.ts` permanecem nos valores iniciais da tabela 5.5.
- R3 (divergência gate/trava): o processamento por frame saiu do `useTuner` para `TunerFramePipeline` (`lib/audio/frame-pipeline.ts`). Antes havia dois gates RMS (um no hook, outro na `TuningStateMachine`) e duas checagens da janela Manual; durante o tom de referência só o gate do hook era resetado, e o da máquina seguia aberto pelo próprio tom. Agora a máquina é o único gate (`wouldGateOpen`/`RmsGate.peek` decidem se o YIN roda) e a única trava (`lastFrameAccepted` alimenta a inatividade); frames suspensos entram com RMS 0. O pipeline devolve a mesma referência de estado quando nada muda, evitando re-render a cada frame em silêncio.
- T16 (build): adotado `output: 'export'`; removidos `cacheComponents`, `partialPrefetching` e `experimental.agentFeedback`, que não tinham uso num app 100% client-side. `app/manifest.ts` declara `dynamic = 'force-static'` (exigido pelo export). Hospedagem: Vercel (https://afinator.vercel.app), servindo o build estático. Validado localmente em Chrome headless (2026-12-29), servindo `out/`: SW controla a página, worklet no precache, recarga offline abre o app e o CTA chega a "Ouvindo" (microfone falso do Chrome); após um segundo build, o SW atualiza, o precache de `/` passa a ter só a revisão nova e o app segue funcionando offline. Falta a instalação em Android/iOS em modo avião (A7).
- T10 (validação manual, 2026-12-29, relatada pelo usuário): tom de referência das 6 cordas com ganho 0.4 sem estalos nem distorção em Samsung Galaxy S23 (Android) e em notebook Acer com Ubuntu; navegadores não informados. Com o microfone ligado, o mostrador fica parado durante o tom e o status mostra "Tocando referência" (sem leitura espúria). T10 concluída.
- T16 (validação manual, 2026-12-29, relatada pelo usuário): no Samsung Galaxy S23 (Android), app instalado na tela inicial a partir de https://afinator.vercel.app abre e funciona em modo avião (A7 no Android) e, após um novo deploy, atualizou sem tela branca. Pendente: A7 no iOS e o comportamento de permissão do microfone no iOS standalone.
- iPhone 14 (2026-12-29, relatado pelo usuário, no navegador, sem instalar): o app funciona e o status "Tocando referência" aparece durante o tom. O iOS não exibe convite de instalação para PWAs; a instalação é manual (Compartilhar → "Adicionar à Tela de Início"), o que não é defeito do app.
- iOS standalone (iPhone 14, 2026-12-29, relatado pelo usuário): instalado via "Adicionar à Tela de Início", o app pede permissão do microfone ao ser aberto pelo ícone; a permissão concedida no Safari não é herdada pelo app instalado. Comportamento do iOS, sem ação no código. A7 no iPhone: o app instalado abre e afina em modo avião. Com Android e iOS validados, T16 concluída.
- v1.1: seção 10 aprovada pelo usuário em 2026-12-29, sem violão de 7 cordas e sem viola caipira; notação padrão continua em letras (ver 10.8).
- T17 (medição A9): painel de diagnóstico no build de produção, ativado só com `?debug` na URL (sem `?debug`, nenhum custo por frame). Mede o tempo de `TunerFramePipeline.process` por frame (média e p95 dos últimos `FRAME_TIMING_WINDOW` frames, pior caso e frames acima de `FRAME_ANALYSIS_BUDGET_MS` na sessão) e o tempo do frame que abre o gate até a primeira leitura aceita. Achado preliminar (2026-12-29, Chrome headless no notebook de desenvolvimento, microfone falso do Chrome): média 1,07 ms, p95 5,0 ms, pior 11,3 ms, 35 de 577 frames acima de 5 ms; frames com sinal (que rodam o YIN) ficam perto de 5 ms. Não substitui a medição em celular exigida pelo A9.
- T18 (`ds.md` da v1.1, aprovado pelo usuário em 2026-12-29): (1) as cordas no seletor e a nota grande no Manual usam a grafia do preset (bemol permitido, ex.: E♭2); a nota detectada no Auto usa sempre sustenido; (2) "Todas as cordas afinadas" vale no Auto e no Manual; (3) "Próxima: corda N, <nota>" mostra a nota sem oitava e fica até a primeira leitura aceita na nova corda; (4) os nomes dos presets não mudam com a notação; (5) o painel de Ajustes não pausa o microfone, e mudar instrumento, afinação, capo ou Lá para o tom de referência.
- T19: ajustes em `lib/settings.ts` (módulo puro, fora de `lib/audio` porque não é DSP; o `localStorage` é injetado). O catálogo de instrumentos/afinações só contém o que este build conhece (violão 6, `standard`); T27 e T29 o ampliam, e até lá qualquer outro `instrumentId`/`tuningId` salvo cai no padrão. Registro com `version` diferente de 1 não é interpretado: volta inteiro ao padrão. A chave antiga `afinador:last-mode` só é lida quando `afinador:settings` não existe e é apagada na primeira gravação. `CAPO_MAX_FRET`, `A4_MIN_HZ` e `A4_MAX_HZ` entraram em `constants.ts` já na T19, porque a validação precisa delas.
- T20: `formatNoteName` em `lib/note-names.ts` (sustenido com o caractere `♯`); o `aria-label` usa os acidentes por extenso ("Nota Sol sustenido, oitava 3", "Corda 6, E2"). O painel de Ajustes (`components/SettingsSheet.tsx`, `<dialog>` modal nativo) e o botão Ajustes no cabeçalho entram nesta tarefa com só a opção Notação; Vibração e Avanço entram na T24 e na T23. A grafia com bemol dos presets fica para a T27, junto com os presets. Medição (2026-12-29, Chrome headless no notebook de desenvolvimento, CSS do build de produção, iframe de 360 × 640): "Sol♯3" ocupa 210 de 313 px disponíveis com a fonte em 100,8 px (28vw), numa linha só; "Ré♯3" 190 px; os 6 botões do seletor em Dó-Ré-Mi não estouram e têm 48 px de altura. Não houve necessidade de reduzir a fonte.
- T21: o degrau de nível sai do pipeline como `PipelineResult.levelDb` (número), fora do `TuningState`; o `useTuner` o guarda num `useState` próprio, e o React descarta o `setState` com o mesmo número, como faz com a mesma referência de `tuning`. dBFS = `20·log10(RMS)` com fundo de escala 1 (uma senoide de amplitude 1 dá −3 dBFS); o degrau arredonda para baixo (−45,001 → −50), limitado a [`LEVEL_METER_MIN_DB`, 0]. Frames suspensos entram com RMS 0 e mostram a barra vazia. Sem histerese entre degraus (a spec não pede): ruído ambiente exatamente na fronteira de um degrau pode alternar entre dois degraus e re-renderizar nesses frames; reavaliar com o aparelho real na T17/T23.
- T22: o progresso roda dentro do `TunerFramePipeline` (único caminho por frame), depois do `tuning-state`. `reset()` (pausa) só interrompe a contagem em andamento e mantém os ✓; `resetProgress()` os apaga ("Recomeçar"; as trocas de contexto de 10.2 chegam na fase B). Atribuição: no Manual, a corda travada; no Auto, a corda destacada, e para marcar a nota mais próxima tem de ser a da corda (RF10); para desmarcar no Auto basta a corda destacada estar `out-of-tune`, já que uma corda a mais de 50 cents tem outra nota mais próxima e, com a regra da nota, nunca seria desmarcada. Qualquer frame fora da condição (inclusive `near` e `no-signal`) zera a contagem. Layout: a tela idle já rolava em 360 × 640 antes da T22 (676 px de conteúdo, medido no build do commit da T21); com a linha de progresso chegava a 724 px. Seguindo o `ds.md` 3, em telas com menos de 720 px de altura o espaçamento vertical diminui (`py`, `gap` da coluna e margens do mostrador); medido no Chrome headless em iframe de 360 × 640: 640 px de conteúdo, sem rolagem, botões com 48 px e nota em 100,8 px. A partir de 720 px de altura o layout fica como antes.
- T23: o avanço fica no `TuningProgressTracker`. Ao marcar a corda travada (Manual, `autoAdvance`), agenda o avanço para `ADVANCE_DELAY_MS` depois; o agendamento é cancelado se a trava mudar, se o avanço for desligado, se a corda perder o ✓ ou na pausa. No frame do avanço o pipeline devolve `advanceTo`; o `useTuner` troca o `modeRef` na hora (os frames seguintes chegam antes do novo render) e chama `onAutoAdvance`, e o `Tuner` grava o novo `lastMode`. Durante `ADVANCE_SETTLE_MS` o pipeline trata o frame como suspenso, pelo mesmo caminho do tom de referência: RMS 0, nenhuma leitura aceita, barra de nível vazia, prazo de inatividade congelado. "Próxima: corda N, <nota>" vale desde o avanço até a primeira leitura aceita na corda anunciada depois da janela, ou até a trava sair dela. Com todas as cordas marcadas não há avanço e o status mostra "✓ Todas as cordas afinadas", no Auto ou no Manual. Pausar descarta o avanço agendado, a janela e o anúncio, e mantém os ✓. O status usa o símbolo ♯ no texto lido pelo `aria-live`; na afinação padrão nenhuma corda tem acidente, e a forma por extenso no status fica para quando capo e presets (T27/T28) criarem cordas com acidente.
- T24: `useHaptics(progress, haptics)` compara os ✓ com os do render anterior (`newlyTunedStrings`, puro) e dá um pulso de `HAPTIC_PULSE_MS` por corda recém-marcada; desmarcar, "Recomeçar" ou o mount não vibram, e marcar de novo depois de desmarcar vibra de novo. A suspensão usa `extendPitchDetectionSuspension`, nova em `hooks/audio-context.ts`, que só estende o prazo: com `suspendPitchDetectionUntil`, que sobrescreve, um pulso durante o tom de referência encurtaria a suspensão do tom. O suporte (`typeof navigator.vibrate === "function"`) é lido com `useSyncExternalStore`, como a flag `?debug`: o snapshot do servidor é `false`, então a hidratação não diverge (a regra de lint do React proíbe `setState` direto no efeito). Sem suporte, o switch fica desabilitado e desligado na tela, com "Não disponível neste aparelho" ligado por `aria-describedby`, e o valor salvo de `haptics` não muda. O pulso acontece num efeito, depois do gesto que ligou o microfone (o Chrome exige ativação prévia do usuário para vibrar).
- (Registrar novas decisões aqui.)
 