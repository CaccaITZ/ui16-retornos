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

O processo **Node.js** consulta o Holyrics e controla diretamente a Ui16. O navegador fica apenas com a configuração, o botão ligar/desligar e o status. O monitoramento continua funcionando mesmo com a aba em segundo plano ou fechada. O Node.js guarda **o que ele mudou** para devolver só esses mutes e libera o PA se perder a comunicação com o Holyrics.

### Passo a passo (roda no mesmo PC do Holyrics)

1. Instale o **Node.js 22 ou superior** no PC que executa o Holyrics e a Ui16.
2. No Holyrics: **Arquivo > Configurações > API Server**. Ligue **Local** e
   confira a porta (neste PC: **4455**).
3. Ainda nessa tela, em **gerenciar permissões**, crie um token com a
   permissão `GetMediaPlayerInfo`. Guarde o token (é o mesmo para tudo, o
   painel só usa essa permissão).
4. No PC, na pasta do app, rode:

   ```
   node bridge.mjs
   ```

   (a ponte já sabe a porta 4455; para outra porta use
   `node bridge.mjs --holyrics http://127.0.0.1:PORTA`).

5. Abra **http://localhost:3000** no navegador.
6. No painel, em **GATILHO DE VÍDEO (HOLYRICS)**:
   - **Endereço do Holyrics**: já vem `http://127.0.0.1:4455` — só mude se
     o Holyrics estiver em outro PC;
   - **Token**: cole o token do passo 2.
7. Aperte **LIGAR GATILHO DE VÍDEO**. O Node.js monitora o Holyrics e controla a Ui16 independentemente do navegador.

### Por que a ponte (`bridge.mjs`) agora controla o gatilho

A ponte serve o painel e mantém o serviço do gatilho no processo Node.js. Ela abre uma conexão própria com a Ui16 usando a biblioteca já instalada no projeto. O navegador não consulta o Holyrics nem envia comandos de mute; apenas liga/desliga o serviço e mostra o status. O processo Node.js precisa permanecer aberto no PC.

**Dá para abrir o HTML com dois cliques (direto do disco)?** Sim — desde que a ponte esteja rodando. O painel chama `http://127.0.0.1:3000` para controlar o serviço Node.js. Fechar o painel não interrompe o gatilho; para desligá-lo, use o botão ou encerre o processo Node.js.

## Compilação do APK (opcional)

O APK é compilado pelo GitHub Actions em `.github/workflows/build-apk.yml`,
acionado manualmente (Actions > Build APK > Run workflow), para validar o
HTML no PC antes de compilar a versão Android. Cada build gera uma chave
nova, então é preciso desinstalar o APK anterior antes de instalar o novo.

## Verificação automatizada

`npm test` roda a suíte de testes (cenas, proteção dos faders, controle
geral, mute geral e gatilho de vídeo) contra o JavaScript real dos dois
arquivos, num ambiente com DOM e mesa falsos.
