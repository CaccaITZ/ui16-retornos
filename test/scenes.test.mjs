/**
 * Harness de verificação das cenas (LOUVOR / MENSAGEM).
 *
 * Executa o JavaScript real de `src/main.js` e de `Ui16-Retornos-PC.html` num
 * contexto vm com DOM e mixer falsos, e confere o comportamento do fluxo:
 *   - botão habilita e envia LOADSNAPSHOT
 *   - confirmação real via currentSnapshot$
 *   - timeout sem confirmação
 *   - show/snapshot não encontrados (nomes reais exibidos)
 *   - resolução de nome sem diferenciar maiúsculas
 *   - desconexão (CLOSE) e duplo clique
 */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..");

/* ------------------------------ fake DOM ------------------------------ */
function makeElement(id) {
  const classes = new Set();
  const el = {
    id,
    textContent: "",
    innerHTML: "",
    value: "",
    disabled: false,
    style: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    },
    listeners: {},
    addEventListener(type, fn) {
      (this.listeners[type] = this.listeners[type] || []).push(fn);
    },
    dispatch(type, arg) {
      (this.listeners[type] || []).forEach((fn) => fn(arg));
    },
  };
  return el;
}

/* --------------------------- fake mixer --------------------------- */
class FakeSubject {
  constructor() {
    this.obs = [];
  }
  subscribe(fn) {
    this.obs.push(fn);
    return { unsubscribe() {} };
  }
  next(v) {
    for (const fn of [...this.obs]) fn(v);
  }
}
class FakeShows {
  constructor() {
    this.shows$ = new FakeSubject();
    this.currentSnapshot$ = new FakeSubject();
    this.sent = [];
    this.saved = [];
    this.refreshed = 0;
  }
  loadSnapshot(show, snapshot) {
    this.sent.push([show, snapshot]);
  }
  saveSnapshot(show, snapshot) {
    this.saved.push([show, snapshot]);
  }
  refreshShows() {
    this.refreshed++;
  }
}
class FakeAux {
  constructor(schedule) {
    this.faderLevelDB$ = new FakeSubject();
    this.calls = [];
    this.schedule = schedule;
  }
  setFaderLevelDB(v) {
    this.calls.push(v);
    // A mesa responde depois (ida e volta de WebSocket), como no aparelho real.
    // Esse atraso é o que expõe o bug de acumulação do offset do master.
    this.schedule(() => this.faderLevelDB$.next(v));
  }
}
class FakeMuteGroup {
  constructor(id) {
    this.id = id;
    this.state$ = new FakeSubject();
    this.calls = [];
    this._state = false;
  }
  mute() {
    this.calls.push("mute");
    this._state = true;
    this.state$.next(true);
  }
  unmute() {
    this.calls.push("unmute");
    this._state = false;
    this.state$.next(false);
  }
  toggle() {
    this.calls.push("toggle");
    this._state = !this._state;
    this.state$.next(this._state);
  }
}
class FakeAuxChannel {
  constructor() {
    this.mute$ = new FakeSubject();
    this.calls = [];
    this._muted = false;
  }
  mute() {
    this.calls.push("mute");
    this._muted = true;
    this.mute$.next(true);
  }
  unmute() {
    this.calls.push("unmute");
    this._muted = false;
    this.mute$.next(false);
  }
}
class FakeAuxBus {
  constructor(bus, channels) {
    this.bus = bus;
    this.channels = channels;
  }
  input(channel) {
    const key = `${this.bus}-${channel}`;
    if (!this.channels.has(key)) this.channels.set(key, new FakeAuxChannel());
    return this.channels.get(key);
  }
}
class FakeUI {
  static instances = [];
  constructor(ip, schedule) {
    this.ip = ip;
    this.status$ = new FakeSubject();
    this.auxList = [];
    this.auxChannels = new Map();
    this.auxBuses = new Map();
    this.muteGroups = new Map();
    this.store = { state$: new FakeSubject() };
    this.master = {
      aux: () => {
        const a = new FakeAux(schedule);
        this.auxList.push(a);
        return a;
      },
    };
    this.shows = new FakeShows();
    FakeUI.instances.push(this);
  }
  aux(bus) {
    if (!this.auxBuses.has(bus)) this.auxBuses.set(bus, new FakeAuxBus(bus, this.auxChannels));
    return this.auxBuses.get(bus);
  }
  muteGroup(id) {
    if (!this.muteGroups.has(id)) this.muteGroups.set(id, new FakeMuteGroup(id));
    return this.muteGroups.get(id);
  }
  connect() {
    /* a abertura é simulada pelo teste */
  }
}

/* --------------------------- fake timers --------------------------- */
function makeTimers() {
  let now = 0;
  let seq = 0;
  const tasks = new Map();
  return {
    setTimeout(fn, ms) {
      const id = ++seq;
      tasks.set(id, { fn, at: now + (ms || 0) });
      return id;
    },
    clearTimeout(id) {
      tasks.delete(id);
    },
    advance(ms) {
      now += ms;
      let guard = 0;
      while (guard++ < 200) {
        let due = null;
        for (const [id, t] of tasks) if (t.at <= now && (!due || t.at < due.t.at)) due = { id, t };
        if (!due) break;
        tasks.delete(due.id);
        due.t.fn();
      }
    },
  };
}

/* --------------------------- extração --------------------------- */
function sourceFromMainJs() {
  // Permite apontar a suíte para outra versão do main.js (regressão).
  const path = process.env.SCENES_TEST_MAIN_JS || join(repo, "src", "main.js");
  return readFileSync(path, "utf8")
    .replace(/^\s*import[^\n]*\n/gm, "")
    .trim();
}
function sourceFromHtml() {
  const html = readFileSync(join(repo, "Ui16-Retornos-PC.html"), "utf8");
  const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  if (!m) throw new Error("script não encontrado no HTML");
  return m[1].replace(/^\s*import[^\n]*\n/gm, "").trim();
}

/* --------------------------- boot --------------------------- */
function boot(source, opts = {}) {
  FakeUI.instances = [];
  const els = new Map();
  const document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeElement(id));
      return els.get(id);
    },
  };
  const timers = makeTimers();
  // Atraso do eco da mesa. 120 ms é o caso comum; 20 ms simula uma rede
  // local rápida, onde o eco chegava dentro da antiga janela de 60 ms e o
  // app ficava sem acompanhar a mesa.
  const echoDelay = opts.echoDelay ?? 120;
  const schedule = (fn) => timers.setTimeout(fn, echoDelay);
  // localStorage falso: guarda as preferências do app (canal do PC etc.).
  const storage = new Map(Object.entries(opts.storage || {}));
  const localStorage = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => {
      storage.set(k, String(v));
    },
    removeItem: (k) => {
      storage.delete(k);
    },
  };
  // fetch falso para o gatilho de vídeo: devolve o que o teste mandar.
  const fetchCalls = [];
  let fetchResponder = null;
  const fakeFetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (!fetchResponder) throw new Error("sem resposta simulada");
    const result = await fetchResponder(url, init);
    if (result === null) throw new Error("falha de rede simulada");
    return { ok: true, status: 200, json: async () => result };
  };
  const logs = [];
  const fakeConsole = {
    log: (...a) => logs.push(a.map(String).join(" ")),
    warn: (...a) => logs.push("[warn] " + a.map(String).join(" ")),
    error: (...a) => logs.push("[error] " + a.map(String).join(" ")),
  };
  const ctx = {
    document,
    console: fakeConsole,
    setTimeout: timers.setTimeout,
    clearTimeout: timers.clearTimeout,
    localStorage,
    fetch: fakeFetch,
    location: opts.location || { protocol: "file:", origin: "null" },
    globalThis: undefined,
  };
  ctx.globalThis = ctx;
  ctx.__SoundcraftUI = class extends FakeUI {
    constructor(ip) {
      super(ip, schedule);
    }
  };
  const wrapped = "const SoundcraftUI=globalThis.__SoundcraftUI;\n" + source;
  runInNewContext(wrapped, ctx, { filename: "app.js" });
  const conn = FakeUI.instances[0];
  return {
    conn,
    els,
    logs,
    timers,
    storage,
    fetch: {
      calls: fetchCalls,
      setResponder: (fn) => {
        fetchResponder = fn;
      },
    },
    text: (id) => els.get(id)?.textContent ?? "",
    click: (id) => els.get(id).dispatch("click"),
  };
}

/* --------------------------- asserts --------------------------- */
const failures = [];
let checks = 0;
function ok(cond, label, detail) {
  checks++;
  if (!cond) failures.push(`${label}${detail ? " — " + detail : ""}`);
}
function has(hay, needle, label) {
  ok(
    String(hay).includes(needle),
    label,
    `esperado contido "${needle}", obtido "${hay}"`
  );
}
function lacks(hay, needle, label) {
  ok(!String(hay).includes(needle), label, `não deveria conter "${needle}", obtido "${hay}"`);
}

/* --------------------------- cenários --------------------------- */
function scenarios(name, source) {
  console.log(`\n=== ${name} ===`);

  // 1. Sem conexão: o clique deve avisar, não quebrar.
  {
    const t = boot(source);
    t.click("sceneLouvor");
    has(t.text("sceneStatus"), "não está ativa", "[sem conexão] avisa que não há conexão");
    ok(t.conn.shows.sent.length === 0, "[sem conexão] nenhum comando enviado");
  }

  // 2. Conexão aberta, lista ainda não chegou.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    has(t.text("sceneStatus"), "Aguardando lista de Snapshots", "[aberto] aguarda lista");
    ok(t.els.get("sceneLouvor").disabled === false, "[aberto] botão LOUVOR habilitado");
    ok(t.els.get("sceneMensagem").disabled === false, "[aberto] botão MENSAGEM habilitado");
  }

  // 3. Lista recebida com os nomes corretos.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    has(t.text("sceneStatus"), "confirmado", "[lista ok] show confirmado");
  }

  // 4. Clique envia o comando com o nome exato.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.click("sceneLouvor");
    ok(
      JSON.stringify(t.conn.shows.sent) === JSON.stringify([["CENA GERAL", "LOUVOR"]]),
      "[clique] envia LOADSNAPSHOT CENA GERAL / LOUVOR",
      JSON.stringify(t.conn.shows.sent)
    );
    has(t.text("sceneStatus"), "Enviando comando", "[clique] mostra envio em andamento");
  }

  // 5. Confirmação pela mesa.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.click("sceneLouvor");
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    has(t.text("sceneStatus"), "Cena carregada: LOUVOR", "[confirmação] reporta cena carregada");
  }

  // 6. Sem confirmação: timeout informa que a mesa não confirmou.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.click("sceneMensagem");
    t.timers.advance(5000);
    has(t.text("sceneStatus"), "não confirmou", "[timeout] avisa que a mesa não confirmou");
    has(t.text("sceneStatus"), "MENSAGEM", "[timeout] cita o nome da cena");
  }

  // 7. Show com outro nome: a UI mostra os nomes reais da mesa.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "OUTRO SHOW": { snapshots: ["X"], cues: [] } });
    has(t.text("sceneStatus"), "não encontrado", "[show errado] avisa show não encontrado");
    has(t.text("sceneStatus"), "OUTRO SHOW", "[show errado] lista os shows da mesa");
  }

  // 8. Grafia diferente na mesa: envia e confirma o nome real.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["Louvor", "Mensagem"], cues: [] } });
    t.click("sceneLouvor");
    ok(
      JSON.stringify(t.conn.shows.sent) === JSON.stringify([["CENA GERAL", "Louvor"]]),
      "[caixa mista] envia o nome real gravado na mesa",
      JSON.stringify(t.conn.shows.sent)
    );
    t.conn.shows.currentSnapshot$.next("Louvor");
    has(t.text("sceneStatus"), "Cena carregada: Louvor", "[caixa mista] confirma com o nome real");
  }

  // 9. Snapshot inexistente: não envia e mostra os disponíveis.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["OUTRA CENA"], cues: [] } });
    t.click("sceneLouvor");
    ok(t.conn.shows.sent.length === 0, "[snapshot inexistente] não envia comando");
    has(t.text("sceneStatus"), "não existe", "[snapshot inexistente] avisa que não existe");
    has(t.text("sceneStatus"), "OUTRA CENA", "[snapshot inexistente] lista os disponíveis");
  }

  // 10. Desconexão (CLOSE) derruba o estado de conectado.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.conn.status$.next({ type: "CLOSE" });
    has(t.text("status"), "DESCONECTADO", "[close] status mostra desconectado");
    t.click("sceneLouvor");
    has(t.text("sceneStatus"), "não está ativa", "[close] clique avisa falta de conexão");
    ok(t.conn.shows.sent.length === 0, "[close] não envia comando com a mesa fora");
  }

  // 11. A mesa nunca lista Shows: avisa depois do tempo limite.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.timers.advance(8000);
    has(t.text("sceneStatus"), "não listou Shows", "[sem shows] avisa que nenhum show chegou");
  }

  // 12. Duplo clique durante o comando não duplica o envio.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.click("sceneLouvor");
    t.click("sceneLouvor");
    ok(t.conn.shows.sent.length === 1, "[duplo clique] envia um único comando", String(t.conn.shows.sent.length));
    has(t.text("sceneStatus"), "Aguarde", "[duplo clique] avisa que há comando em andamento");
  }

  // 13. A mensagem de resultado não é apagada pela atualização de status.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    t.click("sceneLouvor");
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    has(t.text("sceneStatus"), "Cena carregada: LOUVOR", "[persistência] mensagem de sucesso não é apagada");
  }
}

scenarios("src/main.js", sourceFromMainJs());
scenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- proteção contra toque acidental ------------------- */
function sliderScenarios(name, source) {
  console.log(`\n=== ${name} — proteção dos faders ===`);

  const ready = (t) => t.conn.auxList.forEach((a) => a.faderLevelDB$.next(-10));

  // 1. Toque acidental: o Chromium aplica o "pulinho" do valor no toque.
  {
    const t = boot(source);
    ready(t);
    const s = t.els.get("f1");
    const before = s.value;
    const calls = t.conn.auxList[0].calls.length;
    s.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    s.value = "-45";
    s.dispatch("input", {});
    ok(
      t.conn.auxList[0].calls.length === calls,
      "[toque acidental] não envia comando ao mixer",
      String(t.conn.auxList[0].calls.length)
    );
    ok(String(s.value) === String(before), "[toque acidental] devolve o valor anterior", `${s.value} != ${before}`);
    s.dispatch("pointerup", { clientX: 120, clientY: 300 });
  }

  // 2. Arrasto legítimo: aplica e envia para a mesa.
  {
    const t = boot(source);
    ready(t);
    const s = t.els.get("f1");
    s.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    s.dispatch("pointermove", { clientX: 180, clientY: 300 });
    s.value = "-45";
    s.dispatch("input", {});
    ok(
      t.conn.auxList[0].calls.length === 1,
      "[arrasto] envia comando ao mixer",
      String(t.conn.auxList[0].calls.length)
    );
    ok(t.conn.auxList[0].calls[0] === -45, "[arrasto] envia o valor arrastado", String(t.conn.auxList[0].calls[0]));
  }

  // 3. Rolagem iniciada sobre o fader: o toque já pulou o valor, o navegador
  //    depois assume a rolagem e cancela o ponteiro.
  {
    const t = boot(source);
    ready(t);
    const s = t.els.get("f2");
    const before = s.value;
    const calls = t.conn.auxList[1].calls.length;
    s.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    s.value = "-33";
    s.dispatch("input", {});
    s.dispatch("pointermove", { clientX: 122, clientY: 420 });
    s.dispatch("pointercancel", {});
    ok(t.conn.auxList[1].calls.length === calls, "[rolagem] não envia comando ao mixer");
    ok(String(s.value) === String(before), "[rolagem] devolve o valor anterior", `${s.value} != ${before}`);
  }

  // 4. Gesto cancelado não pode contaminar o próximo uso do fader.
  {
    const t = boot(source);
    ready(t);
    const s = t.els.get("f2");
    s.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    s.dispatch("pointercancel", {});
    s.value = "-33";
    s.dispatch("input", {});
    const calls = t.conn.auxList[1].calls.length;
    s.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    s.dispatch("pointermove", { clientX: 200, clientY: 300 });
    s.value = "-12";
    s.dispatch("input", {});
    ok(
      t.conn.auxList[1].calls.length === calls + 1,
      "[após cancelamento] o próximo arrasto funciona normalmente",
      String(t.conn.auxList[1].calls.length)
    );
  }

  // 5. Teclado (sem ponteiro): aplica normalmente.
  {
    const t = boot(source);
    ready(t);
    const s = t.els.get("f3");
    s.value = "-22";
    s.dispatch("input", {});
    ok(
      t.conn.auxList[2].calls.length === 1,
      "[teclado] aplica o valor",
      String(t.conn.auxList[2].calls.length)
    );
  }

  // 6. Master: toque acidental não mexe em nenhum AUX.
  {
    const t = boot(source);
    ready(t);
    const m = t.els.get("master");
    const before = m.value;
    const calls = t.conn.auxList.map((a) => a.calls.length);
    m.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    m.value = "6";
    m.dispatch("input", {});
    const after = t.conn.auxList.map((a) => a.calls.length);
    ok(JSON.stringify(calls) === JSON.stringify(after), "[master] toque acidental não altera nenhum AUX");
    ok(String(m.value) === String(before), "[master] devolve o valor anterior");
  }

  // 7. Master: arrasto legítimo ajusta os três AUX.
  {
    const t = boot(source);
    ready(t);
    const m = t.els.get("master");
    m.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    m.dispatch("pointermove", { clientX: 180, clientY: 300 });
    m.value = "6";
    m.dispatch("input", {});
    ok(
      t.conn.auxList.every((a) => a.calls.length === 1),
      "[master] arrasto ajusta os três AUX",
      JSON.stringify(t.conn.auxList.map((a) => a.calls.length))
    );
  }
}

sliderScenarios("src/main.js", sourceFromMainJs());
sliderScenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- controle geral não acumula offset ------------------- */
function masterScenarios(name, source) {
  console.log(`\n=== ${name} — controle geral (master) ===`);

  /** arrasta um controle: o valor final é o que o app recebe */
  const dragTo = (t, id, px0, px1, value) => {
    const s = t.els.get(id);
    s.dispatch("pointerdown", { clientX: px0, clientY: 300 });
    s.dispatch("pointermove", { clientX: px1, clientY: 300 });
    s.value = String(value);
    s.dispatch("input", {});
    s.dispatch("pointerup", { clientX: px1, clientY: 300 });
  };
  const sent = (t, from) => JSON.stringify(t.conn.auxList.map((a, i) => a.calls.slice(from[i])));

  // 1. O offset do master não pode se somar a cada eco da mesa.
  {
    const t = boot(source);
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    const n0 = t.conn.auxList.map((a) => a.calls.length);
    dragTo(t, "master", 100, 160, 3);
    t.timers.advance(300);
    ok(
      sent(t, n0) === JSON.stringify([[-9], [-5], [-7]]),
      "[master] 1o movimento aplica o offset uma vez",
      sent(t, n0)
    );
    const n1 = t.conn.auxList.map((a) => a.calls.length);
    dragTo(t, "master", 100, 170, 4);
    t.timers.advance(300);
    ok(
      sent(t, n1) === JSON.stringify([[-8], [-4], [-6]]),
      "[master] 2o movimento NÃO acumula o offset anterior",
      sent(t, n1)
    );
  }

  // 2. Arrastar um fader com o master deslocado manda o nível absoluto mostrado.
  {
    const t = boot(source);
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    dragTo(t, "master", 100, 160, 3);
    t.timers.advance(300);
    const n = t.conn.auxList[0].calls.length;
    dragTo(t, "f1", 100, 140, -5);
    ok(
      t.conn.auxList[0].calls[n] === -5,
      "[fader com master deslocado] envia o nível absoluto exibido",
      String(t.conn.auxList[0].calls[n])
    );
    t.timers.advance(300);
    const n2 = t.conn.auxList[0].calls.length;
    dragTo(t, "master", 100, 170, 4);
    t.timers.advance(300);
    // O master é um offset RELATIVO: foi de +3 para +4, então FRENTE sobe
    // 1 dB (de -5 para -4). Antes da correção, o offset anterior ficava
    // preso no valor base e o nível ia para outro lugar.
    ok(
      t.conn.auxList[0].calls[n2] === -4,
      "[master] continua relativo ao arrasto do fader",
      String(t.conn.auxList[0].calls[n2])
    );
  }

  // 3. Um toque acidental no master não desloca nada.
  {
    const t = boot(source);
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    const n = t.conn.auxList.map((a) => a.calls.length);
    const m = t.els.get("master");
    m.dispatch("pointerdown", { clientX: 120, clientY: 300 });
    m.value = "7";
    m.dispatch("input", {});
    m.dispatch("pointerup", { clientX: 120, clientY: 300 });
    ok(
      JSON.stringify(n) === JSON.stringify(t.conn.auxList.map((a) => a.calls.length)),
      "[master] toque acidental não envia comando"
    );
  }
}

masterScenarios("src/main.js", sourceFromMainJs());
masterScenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- equilíbrio e gravação da cena ------------------- */
function sceneBalanceScenarios(name, source) {
  console.log(`\n=== ${name} — equilíbrio e SALVAR CENA ATUAL ===`);

  const dragTo = (t, id, px0, px1, value) => {
    const s = t.els.get(id);
    s.dispatch("pointerdown", { clientX: px0, clientY: 300 });
    s.dispatch("pointermove", { clientX: px1, clientY: 300 });
    s.value = String(value);
    s.dispatch("input", {});
    s.dispatch("pointerup", { clientX: px1, clientY: 300 });
  };

  // 1. Sem cena carregada, o botão de salvar fica desabilitado e não grava.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    ok(t.els.get("saveScene").disabled === true, "[salvar] desabilitado sem cena carregada");
    t.click("saveScene");
    has(t.text("sceneStatus"), "não há o que salvar", "[salvar] sem cena explica o motivo");
    ok(t.conn.shows.saved.length === 0, "[salvar] sem cena não grava nada");
  }

  // 2. Com cena: o primeiro toque só arma, o segundo grava.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    ok(t.els.get("saveScene").disabled === false, "[salvar] habilitado com cena carregada");
    t.click("saveScene");
    has(t.text("sceneStatus"), "SOBRESCREVER", "[salvar] primeiro toque pede confirmação");
    ok(t.conn.shows.saved.length === 0, "[salvar] primeiro toque não grava");
    t.click("saveScene");
    ok(
      JSON.stringify(t.conn.shows.saved) === JSON.stringify([["CENA GERAL", "LOUVOR"]]),
      "[salvar] segundo toque SOBRESCREVE a cena existente (não cria outra)",
      JSON.stringify(t.conn.shows.saved)
    );
    has(t.text("sceneStatus"), "sobrescrita", "[salvar] confirma a gravação");
  }

  // 3. O equilíbrio volta a ser o da cena ativa, não o de quando o app abriu.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    t.conn.shows.shows$.next({ "CENA GERAL": { snapshots: ["LOUVOR", "MENSAGEM"], cues: [] } });
    // a mesa aplica a cena: o snapshot muda e os faders vão para os novos valores
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-5, -6, -7][i]));
    t.timers.advance(1200); // a mesa assenta a cena
    // o usuário mexe no FRENTE
    dragTo(t, "f1", 100, 140, -20);
    t.timers.advance(300);
    const n = t.conn.auxList.map((a) => a.calls.length);
    t.click("reset");
    t.timers.advance(400);
    ok(
      t.conn.auxList[0].calls[n[0]] === -5,
      "[equilíbrio] restaura o nível SALVO NA CENA (-5, e não os -12 de abertura)",
      String(t.conn.auxList[0].calls[n[0]])
    );
    ok(
      t.conn.auxList[1].calls[n[1]] === -6 && t.conn.auxList[2].calls[n[2]] === -7,
      "[equilíbrio] restaura BATERIA e TECLADO da cena",
      JSON.stringify(t.conn.auxList.map((a, i) => a.calls[n[i]]))
    );
    has(t.text("sceneStatus"), "Equilíbrio restaurado", "[equilíbrio] a mesa confirma o retorno");
  }

  // 4. Depois de salvar, o equilíbrio passa a ser o estado atual.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-5, -6, -7][i]));
    t.timers.advance(1200);
    dragTo(t, "f1", 100, 140, -20);
    t.timers.advance(300);
    t.click("saveScene");
    t.click("saveScene"); // confirma
    t.timers.advance(300);
    const n = t.conn.auxList.map((a) => a.calls.length);
    t.click("reset");
    t.timers.advance(400);
    ok(
      t.conn.auxList[0].calls[n[0]] === -20,
      "[equilíbrio] após salvar, volta ao nível que foi salvo",
      String(t.conn.auxList[0].calls[n[0]])
    );
  }

  // 5. O app TEMPRE de acompanhar a mesa, mesmo com eco rápido (20 ms).
  //    Era aqui que o botão VOLTAR AO EQUILÍBRIO mexia na mesa e o app não.
  for (const echoDelay of [120, 20]) {
    const t = boot(source, { echoDelay });
    t.conn.status$.next({ type: "OPEN" });
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-12, -8, -10][i]));
    t.conn.shows.currentSnapshot$.next("LOUVOR");
    t.conn.auxList.forEach((a, i) => a.faderLevelDB$.next([-5, -6, -7][i]));
    t.timers.advance(1200);
    dragTo(t, "f1", 100, 140, -20);
    t.timers.advance(300);
    t.click("reset");
    t.timers.advance(300);
    ok(
      String(t.els.get("f1").value) === "-5",
      `[equilíbrio] eco em ${echoDelay} ms: o fader do app volta para -5`,
      `f1 = ${t.els.get("f1").value}`
    );
    ok(
      t.text("v1") === "-5.0 dB",
      `[equilíbrio] eco em ${echoDelay} ms: o rótulo do app volta para -5.0 dB`,
      `v1 = ${t.text("v1")}`
    );
    ok(
      t.text("masterValue") === "0.0 dB",
      `[equilíbrio] eco em ${echoDelay} ms: o controle geral volta para 0 dB`,
      t.text("masterValue")
    );
  }
}

sceneBalanceScenarios("src/main.js", sourceFromMainJs());
sceneBalanceScenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- MUTE GERAL (PA + AUX) ------------------- */
function muteScenarios(name, source) {
  console.log(`\n=== ${name} — MUTE GERAL ===`);

  /** simula a mesa respondendo o estado dos 30 mutes AUX e do Mute Group 01 */
  const muteReady = (t) => {
    for (const ch of t.conn.auxChannels.values()) ch.mute$.next(false);
    t.conn.muteGroups.get(1).state$.next(false);
  };
  /** quantos canais AUX receberam ordem de mute */
  const mutedChannels = (t) =>
    [...t.conn.auxChannels.entries()].filter(([, c]) => c.calls.includes("mute"));
  const groupCalls = (t) => t.conn.muteGroups.get(1).calls;

  // 1. O botão só habilita depois que o estado real da mesa chega.
  {
    const t = boot(source);
    ok(t.els.get("combinedMuteButton").disabled === true, "[mute] desabilitado antes de ler a mesa");
    has(t.text("combinedMuteButton"), "LENDO ESTADO", "[mute] avisa que está lendo o estado");
    muteReady(t);
    ok(t.els.get("combinedMuteButton").disabled === false, "[mute] habilita depois de ler a mesa");
    has(t.text("combinedMuteButton"), "MUTAR PA + AUXILIARES", "[mute] oferece mutar quando tudo está solto");
  }

  // 2. UM TOQUE muta o conjunto inteiro (comportamento do app antigo).
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    muteReady(t);
    t.click("combinedMuteButton");
    ok(
      groupCalls(t).includes("mute"),
      "[mute] um toque liga o Mute Group 01 do PA",
      JSON.stringify(groupCalls(t))
    );
    ok(
      mutedChannels(t).length === 30,
      "[mute] um toque muta os 30 canais dos AUX (3 buses x 10 canais)",
      String(mutedChannels(t).length)
    );
  }

  // 3. Todos os canais dos três AUX são mutados, sem exceção.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    muteReady(t);
    t.click("combinedMuteButton");
    ok(
      mutedChannels(t).length === 30,
      "[mute] um toque muta os 30 canais dos AUX (3 buses x 10 canais)",
      String(mutedChannels(t).length)
    );
    ok(
      mutedChannels(t).every(([key]) => /^[123]-(1|2|5|6|7|8|9|10|11|12)$/.test(key)),
      "[mute] só os canais 1, 2 e 5 a 12 são mutados",
      JSON.stringify(mutedChannels(t).map(([key]) => key))
    );
  }

  // 4. Com o conjunto todo mutado, o botão desliga (também com um toque).
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    muteReady(t);
    t.click("combinedMuteButton");
    t.timers.advance(900); // libera o botão após o envio
    has(t.text("combinedMuteButton"), "DESATIVAR MUTE", "[mute] conjunto completo oferece desativar");
    has(t.text("combinedMuteStatus"), "Conjunto completo", "[mute] descreve o conjunto completo");
    const unmutesBefore = groupCalls(t).filter((c) => c === "unmute").length;
    t.click("combinedMuteButton");
    ok(
      groupCalls(t).filter((c) => c === "unmute").length === unmutesBefore + 1,
      "[mute] desativar desliga o Mute Group 01",
      JSON.stringify(groupCalls(t))
    );
    ok(
      [...t.conn.auxChannels.values()].every((c) => c.calls.includes("unmute")),
      "[mute] desativar desmuta os 30 canais dos AUX"
    );
  }

  // 5. Estado parcial: o botão COMPLETA (não desativa) o conjunto.
  {
    const t = boot(source);
    t.conn.status$.next({ type: "OPEN" });
    muteReady(t);
    t.conn.auxChannels.get("1-1").mute(); // um canal já mutado por fora
    has(t.text("combinedMuteButton"), "COMPLETAR MUTE", "[mute] estado parcial oferece completar");
    has(t.text("combinedMuteStatus"), "ESTADO PARCIAL", "[mute] estado parcial é descrito");
    const callsBefore = new Map([...t.conn.auxChannels].map(([k, c]) => [k, c.calls.length]));
    t.click("combinedMuteButton");
    const sent = [...t.conn.auxChannels.entries()]
      .filter(([k, c]) => c.calls.slice(callsBefore.get(k)).includes("mute"))
      .map(([k]) => k);
    ok(
      sent.length === 29 && !sent.includes("1-1"),
      "[mute] completar manda mutar só os 29 que faltavam",
      JSON.stringify(sent)
    );
    ok(
      [...t.conn.auxChannels.values()].every((c) => c._muted === true),
      "[mute] ao completar, os 30 canais dos AUX ficam mutados"
    );
  }

  // 6. Sem mesa connected: o botão avisa e NÃO manda comando nenhum.
  {
    const t = boot(source);
    muteReady(t);
    t.click("combinedMuteButton");
    ok(groupCalls(t).length === 0, "[mute] sem mesa não manda comando para o grupo");
    ok(mutedChannels(t).length === 0, "[mute] sem mesa não muta nenhum canal AUX");
    has(t.text("combinedMuteStatus"), "Sem conexão", "[mute] sem mesa o botão avisa que está desconectado");
  }
}

muteScenarios("src/main.js", sourceFromMainJs());
muteScenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- GATILHO DE VÍDEO (HOLYRICS) ------------------- */
/** deixa as promises do contexto vm resolverem antes de conferir o resultado */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function triggerScenarios(name, source) {
  console.log(`\n=== ${name} — GATILHO DE VÍDEO ===`);

  const media = (data) => ({ status: "ok", data });
  const storage = {
    "ui16.holyricsUrl": "127.0.0.1:8088",
    "ui16.holyricsToken": "abc123",
  };

  /** app pronto: mesa conectada, estado lido e gatilho configurado */
  const ready = (opts = {}) => {
    const t = boot(source, { ...opts, storage: { ...storage, ...(opts.storage || {}) } });
    t.conn.status$.next({ type: "OPEN" });
    for (const ch of t.conn.auxChannels.values()) ch.mute$.next(false);
    t.conn.muteGroups.get(1).state$.next(false);
    return t;
  };
  const groupCalls = (t) => t.conn.muteGroups.get(1).calls;
  const mutedCount = (t) =>
    [...t.conn.auxChannels.values()].filter((c) => c._muted === true).length;

  // 1. Desligado por padrão: nada é consultado no Holyrics.
  {
    const t = ready();
    has(t.text("triggerStatus"), "Desligado", "[gatilho] começa desligado");
    ok(t.fetch.calls.length === 0, "[gatilho] não consulta o Holyrics enquanto está desligado");
  }

  // 2. Sem nada configurado: o app usa o endereço padrão deste PC.
  {
    const t = boot(source, { storage: {} });
    t.fetch.setResponder(() => media({ name: "louvor.mp4", playing: false }));
    t.click("triggerToggle");
    await flush();
    ok(t.fetch.calls.length >= 1, "[gatilho] liga mesmo sem preencher nada");
    ok(
      t.fetch.calls[0].url ===
        "http://127.0.0.1:3000/api/GetMediaPlayerInfo?target=http%3A%2F%2F127.0.0.1%3A4455",
      "[gatilho] sem endereço configurado usa o padrão do Holyrics deste PC (pela ponte)",
      t.fetch.calls[0].url
    );
  }

  // 3. Ligado: o app pergunta ao Holyrics pelo endpoint certo.
  {
    const t = ready();
    t.fetch.setResponder(() => media({ name: "louvor.mp4", playing: false }));
    t.click("triggerToggle");
    await flush();
    ok(t.fetch.calls.length >= 1, "[gatilho] consulta o Holyrics ao ligar");
    ok(
      t.fetch.calls[0].url ===
        "http://127.0.0.1:3000/api/GetMediaPlayerInfo?token=abc123&target=127.0.0.1%3A8088",
      "[gatilho] usa o endereço e o token informados",
      t.fetch.calls[0].url
    );
    has(t.text("triggerToggle"), "DESLIGAR", "[gatilho] o botão passa a desligar");
  }

  // 4. Vídeo com # na frente do nome: muta o PA e os retornos.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(groupCalls(t).includes("mute"), "[gatilho] vídeo com # liga o Mute Group 01", JSON.stringify(groupCalls(t)));
    ok(mutedCount(t) === 30, "[gatilho] vídeo com # muta os 30 canais dos AUX", String(mutedCount(t)));
    has(t.text("triggerStatus"), "MUTADOS", "[gatilho] avisa que o mute foi aplicado");
  }

  // 5. Vídeo SEM #: o app não mexe em nada.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(groupCalls(t).length === 0, "[gatilho] vídeo sem # não toca no Mute Group 01", JSON.stringify(groupCalls(t)));
    ok(mutedCount(t) === 0, "[gatilho] vídeo sem # não muta os AUX");
  }

  // 6. Cinco segundos antes do fim: o PA e os retornos voltam.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(mutedCount(t) === 30, "[gatilho] (preparo) o mute entrou");
    // agora o vídeo está a 4 segundos do fim
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 116000 })
    );
    t.timers.advance(1000);
    await flush();
    ok(groupCalls(t).includes("unmute"), "[gatilho] 5 s antes do fim o Mute Group 01 volta", JSON.stringify(groupCalls(t)));
    ok(mutedCount(t) === 0, "[gatilho] 5 s antes do fim os AUX voltam", String(mutedCount(t)));
  }

  // 7. O vídeo para antes da hora: o PA volta na hora.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    t.fetch.setResponder(() => media({ name: "#louvor.mp4", playing: false }));
    t.timers.advance(1000);
    await flush();
    ok(mutedCount(t) === 0, "[gatilho] vídeo parado devolve o mute", String(mutedCount(t)));
  }

  // 8. O gatilho muta os mesmos 30 canais do botão (sem exceção).
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(mutedCount(t) === 30, "[gatilho] o gatilho muta os 30 canais dos AUX", String(mutedCount(t)));
    ok(
      [...t.conn.auxChannels.keys()].every((key) => /^[123]-(1|2|5|6|7|8|9|10|11|12)$/.test(key)),
      "[gatilho] só os canais 1, 2 e 5 a 12 entram no mute"
    );
  }

  // 8b. Sem token: o app pergunta mesmo assim e explica o que falta.
  {
    const t = boot(source, { storage: { "ui16.holyricsUrl": "127.0.0.1:4455" } });
    for (const ch of t.conn.auxChannels.values()) ch.mute$.next(false);
    t.conn.muteGroups.get(1).state$.next(false);
    t.fetch.setResponder(() => null); // rede falhando
    t.click("triggerToggle");
    await flush();
    ok(t.fetch.calls.length >= 1, "[gatilho] sem token o app ainda pergunta ao Holyrics");
    ok(
      !t.fetch.calls[0].url.includes("token="),
      "[gatilho] sem token a consulta vai sem o parâmetro token",
      t.fetch.calls[0].url
    );
    has(t.text("triggerStatus"), "gerenciar permissões", "[gatilho] sem token o app diz onde criar o token");
  }

  // 9. Desligar o gatilho devolve o mute que ele tinha feito.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 1000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(mutedCount(t) === 30, "[gatilho] (preparo) o mute entrou");
    t.click("triggerToggle");
    ok(groupCalls(t).includes("unmute"), "[gatilho] desligar devolve o Mute Group 01");
    ok(mutedCount(t) === 0, "[gatilho] desligar devolve os AUX", String(mutedCount(t)));
    has(t.text("triggerToggle"), "LIGAR", "[gatilho] o botão volta a ligar");
  }

  // 10. O painel aberto pela ponte local usa a ponte (mesma origem).
  {
    const t = ready({ location: { protocol: "http:", origin: "http://localhost:3000" } });
    t.fetch.setResponder(() => media({ name: "louvor.mp4", playing: false }));
    t.click("triggerToggle");
    await flush();
    ok(
      t.fetch.calls[0].url.startsWith("/api/GetMediaPlayerInfo"),
      "[gatilho] com o painel servido pela ponte, a consulta sai pela ponte",
      t.fetch.calls[0].url
    );
  }

  // 10b. Painel aberto do disco (file://): a ponte é chamada pelo endereço fixo.
  {
    const t = ready();
    t.fetch.setResponder(() => media({ name: "louvor.mp4", playing: false }));
    t.click("triggerToggle");
    await flush();
    ok(
      t.fetch.calls[0].url.startsWith("http://127.0.0.1:3000/api/GetMediaPlayerInfo?"),
      "[gatilho] com o HTML aberto do disco, a consulta sai pela ponte local",
      t.fetch.calls[0].url
    );
    ok(
      t.fetch.calls[0].url.includes("target="),
      "[gatilho] a ponte recebe para onde repassar a consulta",
      t.fetch.calls[0].url
    );
  }

  // 11. Holyrics sem resposta: o app avisa e não trava.
  {
    const t = ready();
    t.fetch.setResponder(() => null);
    t.click("triggerToggle");
    await flush();
    has(t.text("triggerStatus"), "Não consegui falar com o Holyrics", "[gatilho] avisa que não conseguiu falar com o Holyrics");
    ok(mutedCount(t) === 0, "[gatilho] sem resposta do Holyrics o PA fica como está");
  }

  // 12. O que foi digitado no campo vale, mesmo sem sair dele (sem "change").
  {
    const t = boot(source, { storage: {} });
    for (const ch of t.conn.auxChannels.values()) ch.mute$.next(false);
    t.conn.muteGroups.get(1).state$.next(false);
    t.els.get("holyricsUrl").value = "127.0.0.1:8088";
    t.els.get("holyricsToken").value = "abc123";
    t.fetch.setResponder(() => media({ name: "louvor.mp4", playing: false }));
    t.click("triggerToggle");
    await flush();
    ok(t.fetch.calls.length >= 1, "[gatilho] usa o que foi digitado no campo", String(t.fetch.calls.length));
    ok(
      t.fetch.calls[0].url.includes("token=abc123"),
      "[gatilho] o token digitado vai na consulta",
      t.fetch.calls[0].url
    );
  }

  // 13. Vídeo já nos últimos 5 segundos: o painel explica, sem mexer no mute.
  {
    const t = ready();
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 120000, time_ms: 118000 })
    );
    t.click("triggerToggle");
    await flush();
    has(t.text("triggerStatus"), "últimos 5 segundos", "[gatilho] explica o vídeo nos últimos 5 segundos");
    ok(mutedCount(t) === 0, "[gatilho] vídeo nos últimos 5 s não muta nada", String(mutedCount(t)));
  }

  // 14. Sem mesa conectada, o gatilho NÃO pode dizer que mutou.
  {
    const t = boot(source, { storage: { ...storage } });
    for (const ch of t.conn.auxChannels.values()) ch.mute$.next(false);
    t.conn.muteGroups.get(1).state$.next(false);
    t.fetch.setResponder(() =>
      media({ name: "#louvor.mp4", playing: true, duration_ms: 60000, time_ms: 10000 })
    );
    t.click("triggerToggle");
    await flush();
    ok(mutedCount(t) === 0, "[gatilho] sem mesa, nenhum mute é enviado");
    ok(
      !t.text("triggerStatus").includes("MUTADOS"),
      "[gatilho] sem mesa, o app não finge que mutou",
      t.text("triggerStatus")
    );
    has(t.text("triggerStatus"), "desconectada", "[gatilho] sem mesa, o app avisa que está desconectado");
  }
}

await triggerScenarios("src/main.js", sourceFromMainJs());
await triggerScenarios("Ui16-Retornos-PC.html", sourceFromHtml());

/* ------------------- CSS de proteção ------------------- */
console.log("\n=== CSS de proteção ===");
{
  const css = readFileSync(join(repo, "src", "style.css"), "utf8");
  ok(css.includes("touch-action:pan-y"), "[css] fader horizontal/master reserva o arrasto vertical ao navegador");
  ok(css.includes("touch-action:pan-x"), "[css] fader vertical reserva o arrasto horizontal ao navegador");
  ok(css.includes("input.grabbed"), "[css] existe estado visual durante o arrasto");

  const html = readFileSync(join(repo, "Ui16-Retornos-PC.html"), "utf8");
  ok(html.includes("touch-action:pan-y"), "[css/html] proteção presente no HTML de PC");
  ok(html.includes("touch-action:pan-x"), "[css/html] proteção presente no HTML de PC");
  ok(html.includes("input.grabbed"), "[css/html] estado visual presente no HTML de PC");
}

console.log(`\n${checks - failures.length}/${checks} verificações OK`);
if (failures.length) {
  console.log("\nFALHAS:");
  for (const f of failures) console.log("  ✗ " + f);
  process.exit(1);
}
console.log("Todas as verificações passaram.");
