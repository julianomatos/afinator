# ds.md — Design System e Diretrizes de Interface
 
## 1. Princípios de UX
- **Legibilidade à distância:** o celular fica apoiado na perna, estante ou mesa enquanto as duas mãos estão no violão. Tipografia grande e alto contraste são obrigatórios.
- **Uso com uma mão:** controles principais (Auto/Manual, seleção das cordas, Ouvir Nota) na metade inferior da tela, dentro da zona do polegar. Pausar e Ajustes, usados raramente, ficam no topo.
- **Zero poluição visual:** sem banners, popups ou menus aninhados na tela principal. Uma única tela. Exceção controlada (v1.1): o painel de Ajustes (4.5), de um só nível, aberto apenas por gesto do usuário.
- **Cor nunca é o único sinal:** todo estado tem também texto e/ou ícone (acessibilidade e luz ambiente ruim).
## 2. Tema e Paleta (Dark Mode Nativo)
| Token | Hex | Uso |
|---|---|---|
| `bg` | `#09090B` (Zinc 950) | Fundo; reduz brilho e economiza bateria OLED |
| `surface` | `#18181B` (Zinc 900) | Cards/superfícies |
| `border` | `#27272A` (Zinc 800) | Bordas sutis |
| `text` | `#FAFAFA` (Zinc 50) | Texto principal |
| `text-muted` | `#A1A1AA` (Zinc 400) | Texto secundário |
| `tuned` | `#10B981` (Emerald 500) | Afinado, com brilho sutil (`box-shadow`/`drop-shadow` suave) |
| `near` | `#F59E0B` (Amber 500) | Quase afinado |
| `off` | `#EF4444` (Red 500) | Desafinado |
| `idle` | `#52525B` (Zinc 600) | Inativo / sem sinal |
 
Regras de contraste:
- `idle` (≈ 2,6:1 sobre `bg`) serve só para elementos decorativos/inativos (traços da escala, ponteiro apagado). **Texto** em estado inativo usa `text-muted`.
- Os demais tokens passam de 4,5:1 sobre `bg`.
Estados de afinação (limiares e histerese definidos em `spec.md`, seções 3 e 5.4):
| Estado | Cor | Texto | Ícone |
|---|---|---|---|
| Afinado | `tuned` | "Afinado" | ✓ |
| Quase | `near` | "Grave · Apertar" / "Agudo · Afrouxar" | ▲ / ▼ |
| Desafinado | `off` | "Muito grave · Apertar" / "Muito agudo · Afrouxar" | ▲▲ / ▼▼ |
| Sem sinal | `idle` | "Toque uma corda" | — |
 
Convenção: nota grave (`cents < 0`) → apertar a tarraxa (sobe a altura); nota aguda → afrouxar.
 
## 3. Tipografia e Layout
- Fonte: `system-ui` (sem fontes externas, por causa do offline); se usar fonte customizada, somente via `next/font` (self-hosted no build). Valores numéricos com `font-variant-numeric: tabular-nums` para não tremerem.
- Nota: `clamp(6rem, 28vw, 11rem)`, peso 700, `white-space: nowrap`. Oitava em subscrito ao lado, ~35% do tamanho. O nome mais longo ("Sol♯" + oitava, em Dó-Ré-Mi) tem de caber em 360 px sem quebrar linha e sem reduzir a fonte.
- Notação (v1.1, `spec.md` RF12): `letters` é o padrão (C, C♯, D … B); `solfege` usa Dó, Dó♯, Ré, Ré♯, Mi, Fá, Fá♯, Sol, Sol♯, Lá, Lá♯, Si. A notação escolhida vale em todo lugar onde aparece um nome de nota: nota grande, seletor, mensagens de status, resumo dos ajustes, lista de afinações e `aria-label`. Acidentes usam os caracteres `♯`/`♭` (não `#`/`b`).
- Hz e cents: 1rem–1.25rem, `text-muted`.
- Mobile-first, portrait. Tela cheia: `min-height: 100dvh`. Respeitar `env(safe-area-inset-*)` (notch e barra de gestos) no padding inferior. `viewport-fit=cover` e `themeColor: '#09090B'` via `export const viewport` em `layout.tsx`.
- Alvos de toque ≥ 48×48 px, espaçamento ≥ 8 px. `touch-action: manipulation`; `user-select: none` nos controles.
Wireframe (portrait), estado idle:
```
┌──────────────────────────┐
│ Toque para afinar    [⚙] │  status discreto · Ajustes
│  Drop D · Capo 2 · 442 Hz│  resumo (só se algo difere do padrão)
│                          │
│          --              │  nota apagada
│       — Hz · — ¢         │
│                          │
│  ├──┼──┼──┼──┼──┼──┼──┤  │  barra apagada
│                          │
│     Toque para afinar    │  CTA central grande
│ (E2)(A2)(D3)(G3)(B3)(E4) │  seletor sempre visível
│ 0 de 6 afinadas          │  progresso
│ [ Auto | Manual ] [Ouvir]│
└──────────────────────────┘
```
Wireframe (portrait), estado ouvindo:
```
┌──────────────────────────┐
│ ▬▬▬╎─ Ouvindo     [⚙][Ⅱ] │  nível do mic · status · Ajustes · Pausar
│                          │  (sem resumo: tudo no padrão)
│          E 2             │
│       82.4 Hz · −2 ¢     │
│  ├──┼──┼──┼──┼──┼──┼──┤  │
│            ▲             │
│     ✓ Afinado            │
│                          │
│ (E2✓)(A2✓)(D3)(G3)(B3)(E4)  zona do polegar, ✓ por corda
│ 2 de 6 afinadas Recomeçar│
│ [ Auto | Manual ] [Ouvir]│
└──────────────────────────┘
```
Os dois elementos novos da v1.1 na tela principal (resumo e linha de progresso) não podem causar rolagem: a tela inteira continua cabendo em 360 × 640 px (CSS) sem rolar, com o resumo visível. Se faltar altura, reduz-se o espaçamento vertical entre blocos, nunca a nota ou os alvos de toque.

## 4. Componentes
### 4.1 Mostrador Central (`TunerMeter`)
- **Barra horizontal** (decisão do MVP; mais simples e legível que arco).
- Escala −50 a +50 cents; marcas a cada 10, marca central em 0 maior e destacada. Fora da escala, o ponteiro encosta na extremidade e a seta de direção continua visível.
- Ponteiro com transição CSS curta (~100 ms). Com `prefers-reduced-motion`, sem transição (posição direta).
- Nota gigante + oitava; subtexto com Hz (1 casa decimal) e desvio em cents (inteiro, com sinal). A cor do estado se aplica à nota, ao ponteiro e ao texto de estado.
- Sem sinal: tudo em `idle`/`text-muted`, ponteiro centralizado e apagado, mensagem "Toque uma corda".
- `aria-live="polite"` somente no texto de estado (não em Hz/cents, que mudam o tempo todo).
### 4.2 Seletor de Cordas (`StringSelector`)
- Um botão circular por corda da afinação atual, da mais grave (esquerda) para a mais aguda (direita), sempre numa única linha. Cada botão mostra a nota soando da corda (nome + oitava em sobrescrito, já com capo e afinação aplicados; ex.: com capo 2, a 6ª corda mostra F♯2) e, em tamanho pequeno, o número da corda ("6" … "1" no violão, "4" … "1" no cavaquinho).
  - **Violão (6 cordas):** grade de 6 colunas, gap 8 px, botão de 48 px de altura.
  - **Cavaquinho (4 cordas):** grade de 4 colunas, gap 16 px, botões de 56 × 56 px centralizados (a linha não estica para a largura toda). A posição vertical do seletor não muda entre os instrumentos.
  - Grafia das notas das cordas: a do preset (`spec.md` 10.5), que pode usar bemol (E♭2 em "Meio tom abaixo"). A nota grande no Modo Manual mostra a mesma grafia da corda travada; no Modo Auto (cromático) a nota detectada usa sempre sustenido.
- **Modo Auto:** o botão da corda detectada (se houver) recebe anel na cor do estado; toque nos botões troca para Manual com aquela corda.
- **Modo Manual:** corda travada com preenchimento sólido + ícone de cadeado pequeno no canto superior direito; toque em outra corda troca a trava; toque na mesma volta ao Auto.
- **Corda afinada (✓, v1.1):** selo circular de 16 px no canto superior esquerdo do botão, fundo `tuned`, ✓ em `bg`. O selo é a única marca de progresso no botão (o anel continua significando só "corda detectada agora"), e coexiste com o cadeado e com o preenchimento da trava. Aparece e some sem animação de entrada além de um fade de 150 ms (sem fade com `prefers-reduced-motion`).
- **Avanço automático (Manual):** quando a trava passa para a próxima corda, a troca de preenchimento é imediata; o anúncio fica com o status (seção 5), não com o seletor.
- Mesmos botões acionam o contexto do tom de referência.
- Em `idle`, tocar numa corda inicia o microfone e seleciona essa corda em modo Manual.
- **Linha de progresso (v1.1):** logo abaixo do seletor, altura fixa de 48 px (reservada mesmo quando vazia, para o layout não pular). À esquerda, "N de M afinadas" (`text-sm`, `text-muted`, `tabular-nums`); com todas marcadas, "✓ M de M afinadas" em `tuned`. À direita, o botão de texto **"Recomeçar"** (alvo ≥ 48 × 48 px, `text-muted`, sublinhado no foco/hover), visível só com N ≥ 1 (com N = 0 fica `visibility: hidden`). "Recomeçar" age imediatamente, sem confirmação (refazer é barato), limpa todos os ✓ e não muda modo nem trava; em seguida o foco vai para o botão da corda mais grave. A linha não é `aria-live` (o status já anuncia o que importa).

### 4.3 Barra Inferior de Ações (`ActionBar`)
- Toggle segmentado `Automático / Manual`.
- Botão `Ouvir Nota` (desabilitado sem corda alvo; mostra "Tocando…" com ícone animado enquanto toca; toque novamente para parar).
- Não há botão primário largo para ligar/pausar. Em `idle`, mostrar o CTA central grande **"Toque para afinar"**; tocar nele inicia o microfone em Auto. Ao ouvir, mostrar no topo um botão-ícone **Pausar microfone**, com `aria-label="Pausar microfone"` e alvo de toque de pelo menos 48×48 px. O seletor de cordas, toggle e `Ouvir Nota` ficam na zona do polegar.
### 4.4 Cabeçalho
- Linha única de 48 px: à esquerda, a barra de nível (4.7, só em `listening`) seguida do texto de status (`text-sm`, uma linha, reticências se não couber); à direita, o botão **Ajustes** e, em `listening`, o **Pausar microfone** como último item (a posição do Pausar não muda em relação ao MVP).
- **Botão Ajustes:** botão-ícone de engrenagem (SVG traçado, 20 px, `text`), 48 × 48 px, borda `border`, fundo `surface`, mesmo estilo do Pausar. `aria-label="Ajustes"`, `aria-haspopup="dialog"`, `aria-expanded` refletindo o painel. Visível em todos os estados, inclusive `idle`, pausado e erro.
### 4.5 Painel de Ajustes (bottom sheet)
- Painel modal que sobe da borda inferior: um único nível, sem sub-telas, abas ou navegação interna. Implementar com `<dialog>` + `showModal()` (foco preso e `Esc` nativos) ou equivalente com `role="dialog"` e `aria-modal="true"`, título "Ajustes" ligado por `aria-labelledby`.
- Visual: fundo `surface`, cantos superiores de 16 px, alça decorativa de 32 × 4 px em `idle` no topo (só visual: não há gesto de arrastar), sobreposição `bg` com 70% de opacidade cobrindo o resto da tela. Altura conforme o conteúdo, no máximo `85dvh`, com rolagem interna se precisar; padding inferior `max(16px, env(safe-area-inset-bottom))`. Entrada: deslizar de baixo em 200 ms; com `prefers-reduced-motion`, aparece sem movimento.
- Cabeçalho do painel: título "Ajustes" (`text-lg`, 600) à esquerda e botão-ícone **Fechar** (×, 48 × 48 px, `aria-label="Fechar ajustes"`) à direita.
- Fecha por: botão Fechar, toque na sobreposição, `Esc`. Ao abrir, o foco vai para o título do painel; ao fechar, volta ao botão que o abriu (Ajustes ou resumo).
- **Efeito imediato:** cada controle aplica e persiste a mudança na hora (`spec.md` 10.2); não há botão "Salvar" nem "Cancelar". O microfone continua no estado em que estava enquanto o painel está aberto (não pausa nem liga). Mudar instrumento, afinação, capotraste ou Lá para o tom de referência, se estiver tocando, e provoca os resets de `spec.md` 10.2.
- Controles, nesta ordem, cada um como uma linha com rótulo à esquerda (`text`) e controle à direita, ou em bloco quando for lista; separadores `border` entre grupos:
  1. **Instrumento:** controle segmentado `Violão | Cavaquinho` (`role="radiogroup"`).
  2. **Afinação:** lista de opções (`role="radiogroup"`, uma linha de ≥ 56 px por preset do instrumento): nome do preset (`text`) e, embaixo, as notas da corda mais grave para a mais aguda na notação atual (`text-sm`, `text-muted`, ex.: "D2 A2 D3 G3 B3 E4" / "Ré2 Lá2 Ré3 Sol3 Si3 Mi4"). Selecionado: círculo preenchido à direita + borda `text`. Nomes dos presets não mudam com a notação: "Padrão", "Meio tom abaixo", "Drop D", "DADGAD", "Open G", "Open D"; cavaquinho: "Padrão (Ré-Sol-Si-Ré)", "Ré-Sol-Si-Mi".
  3. **Capotraste:** stepper `[−] valor [+]`, botões de 48 × 48 px, valor central `tabular-nums` com largura fixa: "Sem capo" (0) ou "Casa N". `[−]` desabilitado em 0 e `[+]` em `CAPO_MAX_FRET`. Botões com `aria-label="Diminuir capotraste"`/`"Aumentar capotraste"`; o valor é um `<output>` com `aria-live="polite"`.
  4. **Lá de referência:** stepper igual ao do capo, valor "440 Hz", de `A4_MIN_HZ` a `A4_MAX_HZ` em passos de 1 Hz; em 440 mostra "(padrão)" em `text-muted` abaixo do valor. `aria-label` dos botões: "Diminuir Lá de referência"/"Aumentar Lá de referência".
  5. **Notação:** controle segmentado `C D E | Dó Ré Mi` (`role="radiogroup"`, `aria-label` das opções: "Letras" e "Dó-Ré-Mi").
  6. **Vibrar ao afinar uma corda:** switch (`role="switch"`, `aria-checked`), trilho 44 × 24 px dentro de um alvo de 48 px de altura que cobre a linha toda. Sem suporte a `navigator.vibrate`: switch desabilitado e desligado visualmente, com "Não disponível neste aparelho" em `text-muted` sob o rótulo (ligado ao switch por `aria-describedby`); o valor salvo em `haptics` não é alterado.
  7. **Avançar para a próxima corda:** switch igual ao anterior, com a descrição "No modo Manual, passa para a próxima corda depois de afinar" em `text-muted`.
- Itens da fase B chegam com suas tarefas: até a T25, o painel mostra só Notação, Vibração e Avanço (nessa ordem relativa); Instrumento, Afinação, Capotraste e Lá aparecem nas tarefas T26–T29 sem mudar o resto.
- Switch ligado usa `tuned` no trilho; desligado, `idle` com borda `border`. O estado ligado/desligado também é dito pelo `aria-checked` e pela posição do botão do switch (cor não é o único sinal).
### 4.6 Resumo dos Ajustes
- Linha logo abaixo do cabeçalho, centralizada, `text-sm`, `text-muted`, uma linha com reticências se não couber; o elemento inteiro é um botão de altura ≥ 48 px que abre o painel de Ajustes (mesmo `aria-haspopup`/`aria-expanded` do botão Ajustes), com sublinhado no foco/hover.
- Mostra só o que muda o que está sendo afinado e difere do padrão, nesta ordem, separado por " · ": instrumento (só "Cavaquinho"), afinação (nome do preset, omitido se for o "Padrão" do instrumento), "Capo N" (se N > 0), "N Hz" (se o Lá ≠ 440). Exemplos: "Drop D · Capo 2 · 442 Hz", "Cavaquinho", "Cavaquinho · Ré-Sol-Si-Mi · 432 Hz". Notação, vibração e avanço automático nunca aparecem no resumo (não mudam a afinação).
- Com tudo no padrão, a linha não é renderizada (nem reserva espaço).
- `aria-label` por extenso: "Ajustes atuais: Drop D, capotraste na casa 2, Lá em 442 hertz. Abrir ajustes".
### 4.7 Nível do Microfone
- Barra horizontal de 48 × 4 px, cantos arredondados, à esquerda do status no cabeçalho; visível só em `listening` (fora disso, não é renderizada e o status ocupa o espaço).
- Escala linear em dB de `LEVEL_METER_MIN_DB` (vazia) a 0 dBFS (cheia), em degraus de `LEVEL_METER_STEP_DB` (vindos do pipeline, `spec.md` RF13). Trilho `border`; preenchimento `text-muted` abaixo do gate e `text` a partir do gate (nunca `tuned`/`near`/`off`, que são cores de afinação).
- Marca do gate: traço vertical de 1 × 8 px em `text` na posição de `RMS_GATE_ON` em dBFS (≈ −40 dBFS com o valor atual, a ⅓ da barra a partir da esquerda), centrado no trilho.
- Sem transição de largura (os degraus já evitam tremor). Durante a suspensão da detecção (tom de referência, pulso de vibração, assentamento do avanço) a barra mostra o que o pipeline recebe, ou seja, vazia.
- Decorativa: `aria-hidden="true"`, sem `aria-live`.

## 5. Estados e Mensagens
| Situação | Mensagem | Ação |
|---|---|---|
| `idle` | "Toque para afinar" | CTA central inicia em Auto; tocar numa corda inicia em Manual nessa corda |
| `requesting` | "Aguardando permissão do microfone…" | — |
| `error: permission-denied` | "Sem acesso ao microfone. Libere nas configurações do navegador e tente de novo." | Botão "Tentar novamente" |
| `error: no-device` | "Nenhum microfone encontrado." | Tentar novamente |
| `error: unsupported` | "Este navegador não suporta o afinador. Use Chrome, Safari ou Edge atualizados." | — |
| `error: insecure-context` | "O afinador precisa de conexão segura (HTTPS)." | — |
| `paused:user` | "Pausado" | CTA "Toque para afinar" |
| `paused:hidden` | Tentativa de retomada ao retornar à aba | Retomada automática; se falhar, "Toque para retomar" |
| `paused:inactivity` | "Pausado por inatividade" | CTA "Toque para retomar" |
| `paused:resume-required` | "Toque para retomar" | CTA central |
| `paused:interrupted` | "Pausado" | CTA "Toque para retomar" |
| Tom tocando | "Tocando referência" (detecção suspensa) | Parar |
| `listening`, avanço automático (v1.1) | "Próxima: corda N, <nota>" (ex.: "Próxima: corda 5, A"; em Dó-Ré-Mi, "Próxima: corda 5, Lá"), nome sem oitava, na grafia do preset | Fica desde o avanço até a primeira leitura aceita na nova corda (no mínimo `ADVANCE_SETTLE_MS`); depois volta a "Ouvindo" |
| `listening`, todas as cordas marcadas (v1.1, Auto ou Manual) | "✓ Todas as cordas afinadas", em `tuned` | Some ao desmarcar alguma corda ou em "Recomeçar" |

Prioridade do texto de status quando mais de uma situação vale: tom tocando > erro/pausa/`requesting` > "Próxima: corda N" > "Todas as cordas afinadas" > "Ouvindo". O status é o único `aria-live="polite"` da tela principal, então os anúncios de avanço e de conclusão saem por ele.

## 6. Acessibilidade
- Botões com `aria-label` descritivo e `aria-pressed` nos toggles/seletores. Cordas (v1.1): "Corda N, <nota e oitava na notação atual>" com os acidentes por extenso, mais os sufixos de estado na ordem ", selecionada" / ", corda detectada" / ", afinada". Ex.: "Corda 6, E2, afinada"; em Dó-Ré-Mi com capo 2, "Corda 6, Fá sustenido 2"; em "Meio tom abaixo", "Corda 6, E bemol 2". O nome popular fixo ("Mi grave") deixa de ser usado porque não vale nas afinações alternativas nem no cavaquinho.
- Notas no `aria-label` da nota grande seguem a mesma regra ("Nota Sol sustenido, oitava 3").
- Foco visível (`outline`) em navegação por teclado.
- Não depender de cor, vibração ou som para comunicar o estado: o ✓ tem forma e texto ("N de M afinadas", sufixo ", afinada"); a vibração só reforça o que já aparece na tela.
- Painel de Ajustes: foco preso enquanto aberto, `Esc` fecha, foco devolvido ao abridor; todos os controles alcançáveis por teclado na ordem visual.
 