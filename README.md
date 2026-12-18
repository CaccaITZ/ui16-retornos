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

Exige **dois toques**, porque mutar o PA inteiro é decisão do operador: o
primeiro toque só arma e o segundo confirma. O botão sempre mostra o estado
real lido da mesa (mutado, parcial ou solto) — nunca o que o app acha que
mandou.

O botão desliga sozinho quando o conjunto está todo mutado (DESATIVAR),
completa o conjunto quando está pela metade (COMPLETAR) e muta tudo quando
está solto (MUTAR).

### Canal do módulo Holyrics

O canal do PC controlado pelo módulo `PC unMute Holyrics+` fica **fora** do
mute: informe o número do canal no painel ("CANAL DO MÓDULO HOLYRICS") e o
app nunca manda mutar nem desmutar aquele canal. O app também mostra se esse
canal está aberto ou mutado, lendo o estado real da mesa.

> **Atenção:** o Mute Group 01 é definido na própria Ui16. Se o canal do PC
> estiver dentro do grupo, o vídeo fica mudo quando o grupo é ativado. O app
> avisa sobre isso, mas a correção é tirar o canal do PC do grupo 01 na mesa.

## Gatilho de vídeo (Holyrics)

Muta o conjunto sozinho, sem ninguém precisar tocar em nada:

- **aciona** no começo da exibição de um vídeo;
- **desaciona** 5 segundos antes do término;
- **só vale para vídeos com `*` na frente do nome** (ex.: `*louvor.mp4`).

O app pergunta ao Holyrics (API Server) o que está tocando e aplica o mesmo
MUTE GERAL do botão. O canal do módulo Holyrics continua fora do escopo.

### Passo a passo

1. No Holyrics: **Arquivo > Configurações > API Server**. Ligue o servidor,
   anote a **porta** e abra **gerenciar permissões** para criar um token com a
   permissão `GetMediaPlayerInfo`. Guarde o token.
2. No PC, abra o painel pelo navegador.
3. No painel, em **GATILHO DE VÍDEO (HOLYRICS)**:
   - **Endereço do Holyrics**: `http://127.0.0.1:PORT` (ou `IP:PORT` do PC do
     Holyrics, se o painel estiver em outra máquina);
   - **Token**: o token criado no passo 1.
4. Aperte **LIGAR GATILHO DE VÍDEO**. O painel avisa o que está acontecendo a
   cada segundo.

### Por que às vezes precisa da ponte (`bridge.mjs`)

O navegador bloqueia a leitura de respostas vindas de outra origem (regra do
CORS) e o API Server do Holyrics não libera isso. Se o painel mostrar
"Não consegui falar com o Holyrics", abra o painel **pela ponte**:

```
node bridge.mjs --holyrics http://127.0.0.1:PORT
```

e acesse **http://localhost:3000**. A ponte serve o painel e repassa as
chamadas ao Holyrics, tudo na mesma origem — o navegador não bloqueia nada.
Nenhuma biblioteca extra é necessária (só Node 18 ou mais novo).

A ponte pode rodar em qualquer máquina da rede: se ela não estiver no PC do
Holyrics, aponte no painel para o IP do PC do Holyrics.

## Compilação do APK (opcional)

O APK é compilado pelo GitHub Actions em `.github/workflows/build-apk.yml`,
acionado manualmente (Actions > Build APK > Run workflow), para validar o
HTML no PC antes de compilar a versão Android. Cada build gera uma chave
nova, então é preciso desinstalar o APK anterior antes de instalar o novo.

## Verificação automatizada

`npm test` roda a suíte de testes (cenas, proteção dos faders, controle
geral, mute geral e gatilho de vídeo) contra o JavaScript real dos dois
arquivos, num ambiente com DOM e mesa falsos.
