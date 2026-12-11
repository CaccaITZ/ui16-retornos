# Ui16 Retornos

Controle web/Android para Soundcraft Ui16.

Base: versão v5.1 testada no PC.

- AUX 1: FRENTE
- AUX 2: BATERIA
- AUX 3: TECLADO
- Controle geral dos retornos (offset relativo sobre os três)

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

IP padrão: 192.168.10.101

O APK é compilado pelo GitHub Actions em `.github/workflows/build-apk.yml`,
acionado manualmente (Actions > Build APK > Run workflow), para validar o
HTML no PC antes de compilar a versão Android.

Verificação automatizada: `npm test`
