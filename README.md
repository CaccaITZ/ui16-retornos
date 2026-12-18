# Ui16 Retornos

Controle web/Android para Soundcraft Ui16.

Base: versão v5.1 testada no PC.

- AUX 1: FRENTE
- AUX 2: BATERIA
- AUX 3: TECLADO
- Controle geral dos retornos (offset relativo sobre os três)

IP padrão: 192.168.10.101

## Cenas

Show `CENA GERAL`, snapshots `LOUVOR` e `MENSAGEM`.

- **LOUVOR / MENSAGEM** carregam o snapshot na mesa. O app só confirma
  "Cena carregada" quando a mesa reporta a troca.
- **SALVAR CENA ATUAL** sobrescreve o snapshot da cena ativa com o estado
  atual da mesa — não cria uma cena nova. Exige dois toques, porque a
  gravação sobrescreve o que já estava salvo.
- **VOLTAR AO EQUILÍBRIO** devolve FRENTE, BATERIA e TECLADO aos valores
  salvos na cena ativa.

## Proteção contra toque acidental

Os faders só mudam de valor quando o dedo realmente arrasta. Um toque seco
durante a rolagem da tela é descartado e o volume não muda.

## MUTE GERAL — PA + AUXILIARES

Botão que muta (e desmuta) o conjunto inteiro de uma vez:

- o **Mute Group 01 do PA**;
- os **canais 1, 2 e 5 a 12** dos **AUX 1, 2 e 3** (são 30 envios).

**Um toque** muta o conjunto inteiro — é o mesmo comportamento do app antigo que
funcionava. O botão sempre mostra o estado real lido da mesa (mutado, parcial ou
solto) — nunca o que o app acha que mandou.

O botão desliga sozinho quando o conjunto está todo mutado (DESATIVAR),
completa o conjunto quando está pela metade (COMPLETAR) e muta tudo quando
está solto (MUTAR).

Sem conexão com a mesa, o botão não manda nada e avisa que está desconectado.

> O Mute Group 01 é definido na própria Ui16. Como o canal do PC (que manda
> o som do vídeo) **não** está no grupo, mutar o grupo não corta o vídeo.

## Gatilho de vídeo (Holyrics)

Muta o conjunto sozinho, sem ninguém precisar tocar em nada:

- **aciona** no começo da exibição de um vídeo;
- **desaciona** 5 segundos antes do término;
- **só vale para vídeos com `#` na frente do nome** (ex.: `#louvor.mp4`).

O app pergunta ao Holyrics (API Server) o que está tocando e aplica o mesmo
MUTE GERAL do botão. Ele guarda **o que ele mudou** para devolver só o que
era dele, e desliga sozinho se a mesa cair, se o painel fechar ou se ele
perder a comunicação com o Holyrics — o PA nunca fica preso no mudo.

### Passo a passo (roda no mesmo PC do Holyrics)

1. No Holyrics: **Arquivo > Configurações > API Server**. Ligue **Local** e
   confira a porta (neste PC: **4455**).
2. Ainda nessa tela, em **gerenciar permissões**, crie um token com a
   permissão `GetMediaPlayerInfo`. Guarde o token (é o mesmo para tudo, o
   painel só usa essa permissão).
3. No PC, na pasta do app, rode:

   ```
   node bridge.mjs
   ```

   (a ponte já sabe a porta 4455; para outra porta use
   `node bridge.mjs --holyrics http://127.0.0.1:PORTA`).

4. Abra **http://localhost:3000** no navegador.
5. No painel, em **GATILHO DE VÍDEO (HOLYRICS)**:
   - **Endereço do Holyrics**: já vem `http://127.0.0.1:4455` — só mude se
     o Holyrics estiver em outro PC;
   - **Token**: cole o token do passo 2.
6. Aperte **LIGAR GATILHO DE VÍDEO**. O painel avisa o que está acontecendo
   a cada segundo.

### Por que precisa da ponte (`bridge.mjs`)

O navegador bloqueia a leitura de respostas vindas de outra origem (regra do
CORS) e o API Server do Holyrics não libera isso. A ponte serve o painel e
repassa as chamadas ao Holyrics **na mesma origem** — o navegador não
bloqueia nada. Nenhuma biblioteca extra é necessária (só Node 18 ou mais
novo), e a ponte pode rodar em outra máquina da rede: aponte o painel para o
IP do PC do Holyrics.

**Dá para abrir o HTML com dois cliques (direto do disco)?** Dá — desde que a
ponte esteja rodando. Nesse caso o painel chama a ponte pelo endereço fixo
`http://127.0.0.1:3000` (a ponte libera o acesso de fora com CORS). Sem a ponte
rodando, o gatilho não consegue falar com o Holyrics e o painel avisa isso na
tela.

## Compilação do APK (opcional)

O APK é compilado pelo GitHub Actions em `.github/workflows/build-apk.yml`,
acionado manualmente (Actions > Build APK > Run workflow), para validar o
HTML no PC antes de compilar a versão Android. Cada build gera uma chave
nova, então é preciso desinstalar o APK anterior antes de instalar o novo.

## Verificação automatizada

`npm test` roda a suíte de testes (cenas, proteção dos faders, controle
geral, mute geral e gatilho de vídeo) contra o JavaScript real dos dois
arquivos, num ambiente com DOM e mesa falsos.
