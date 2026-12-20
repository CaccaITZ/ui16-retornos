# Módulo Holyrics — Ui16 Video Trigger

Esta pasta contém a adaptação independente do módulo comunitário **PC unMute Holyrics+** para a automação de mute da Soundcraft Ui16.

## Arquivos

- `Ui16 Video Trigger.js`: módulo adaptado para o projeto Ui16 Retornos.
- `reference/PC unMute Holyrics+ (original).js`: cópia integral, sem alterações, do módulo comunitário usado como referência.
- `reference/LICENSE.txt`: licença MIT da origem.

Origem da cópia: [holyrics/JSCommunity — PC unMute Holyrics+](https://github.com/holyrics/JSCommunity/blob/main/src/modules/prcris/%23m13%20PC%20unMute%20Holyrics%2B.js)

SHA do arquivo original copiado: `09c427df4dccfb0cb2bb2583524fd15540e69c5a`.

## O que o módulo faz

- Atua somente em vídeos cujo nome começa com `#`.
- No início, ativa o **Mute Group 01** e os canais **1, 2 e 5–12** dos **AUX 1, 2 e 3**.
- Monitora a posição e a duração pelo player nativo do Holyrics (`h.getPlayer()`), sem API Server externo, polling HTTP, navegador ou processo Node.js.
- Libera os mutes quando faltam 8 segundos para o fim.
- Se o vídeo for parado, fechado ou substituído por mídia sem `#`, tenta liberar imediatamente.
- Em vídeos marcados consecutivos, mantém o mute entre eles.
- Guarda quais alvos estavam liberados antes da automação e só devolve esses alvos.
- Preserva os demais bits da máscara de Mute Groups.
- Reaplica o mute nos alvos que o próprio módulo ativou caso sejam desmutados durante a reprodução.
- Se uma operação de liberação falhar, mantém a sessão pendente para novas tentativas no loop, em vez de descartar o estado.

## Configuração no Holyrics

1. Tenha o include comunitário `soundcraft.js` disponível no Holyrics. O módulo importa `soundcraft` com `//#import soundcraft`.
2. Configure a Ui16 como receptor do tipo **Soundcraft** no Holyrics.
3. Adicione o arquivo `Ui16 Video Trigger.js` como módulo.
4. Nas configurações do módulo, selecione o receptor da Ui16.
5. Ative o módulo e teste primeiro com um vídeo curto de nome iniciado por `#`, mantendo a janela de controle da mesa visível.

Requer Holyrics 2.29 ou superior.

## Detalhe técnico do Mute Group 01

Na Ui16, os Mute Groups são controlados pela máscara `mgmask`. O grupo 01 corresponde ao bit 0. A adaptação altera somente esse bit e preserva os demais. Como o include comunitário não armazena `mgmask` no cache por padrão, o módulo envolve `saveStateFromMessage` para guardar também esse campo recebido pelo WebSocket, sem substituir nem alterar os demais tratamentos da biblioteca. O controle dos envios AUX usa a integração Soundcraft comunitária (`jsc.soundcraft.conn(...).aux(...).input(...)`).

## Limitações de validação

O código foi revisado contra a documentação pública do Holyrics, do include Soundcraft e da biblioteca `soundcraft-ui-connection`. Os testes simulados incluídos em `holyrics-module/test/` cobrem o fluxo de mute, restauração, máscara de grupos, vídeos sem marcador e clipes curtos. Eles não substituem o teste físico na Ui16. Antes de uso em culto, validar no equipamento:

- leitura e escrita de `mgmask` através do include `soundcraft.js`;
- endereçamento dos 30 envios AUX;
- correspondência do nome retornado pelo player com o nome do item do gatilho;
- liberação antecipada de 8 segundos;
- parada manual e troca rápida entre vídeos;
- reconexão/falha de comunicação e recuperação dos mutes.

**Importante:** o módulo não altera o projeto Node.js atual nem o aplicativo Ui16 Retornos. É uma implementação independente para substituir futuramente o gatilho Node.js, após validação física.
