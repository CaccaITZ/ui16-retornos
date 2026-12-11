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
  const el = {
    id,
    textContent: "",
    innerHTML: "",
    value: "",
    disabled: false,
    style: {},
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
    this.refreshed = 0;
  }
  loadSnapshot(show, snapshot) {
    this.sent.push([show, snapshot]);
  }
  refreshShows() {
    this.refreshed++;
  }
}
class FakeAux {
  constructor() {
    this.faderLevelDB$ = new FakeSubject();
  }
  setFaderLevelDB(v) {
    this.faderLevelDB$.next(v);
  }
}
class FakeUI {
  static instances = [];
  constructor(ip) {
    this.ip = ip;
    this.status$ = new FakeSubject();
    this.master = { aux: () => new FakeAux() };
    this.shows = new FakeShows();
    FakeUI.instances.push(this);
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
  return readFileSync(join(repo, "src", "main.js"), "utf8")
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
function boot(source) {
  FakeUI.instances = [];
  const els = new Map();
  const document = {
    getElementById(id) {
      if (!els.has(id)) els.set(id, makeElement(id));
      return els.get(id);
    },
  };
  const timers = makeTimers();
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
    globalThis: undefined,
  };
  ctx.globalThis = ctx;
  ctx.__SoundcraftUI = FakeUI;
  const wrapped = "const SoundcraftUI=globalThis.__SoundcraftUI;\n" + source;
  runInNewContext(wrapped, ctx, { filename: "app.js" });
  const conn = FakeUI.instances[0];
  return {
    conn,
    els,
    logs,
    timers,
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

console.log(`\n${checks - failures.length}/${checks} verificações OK`);
if (failures.length) {
  console.log("\nFALHAS:");
  for (const f of failures) console.log("  ✗ " + f);
  process.exit(1);
}
console.log("Todas as verificações passaram.");
