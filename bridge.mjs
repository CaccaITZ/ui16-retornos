#!/usr/bin/env node
/**
 * Ponte local do painel "Ui16 Retornos" (versão PC).
 *
 * POR QUE ISTO EXISTE
 * O gatilho de vídeo pergunta ao Holyrics o que está tocando, usando o
 * "API Server" do próprio Holyrics (HTTP). O navegador, porém, bloqueia a
 * leitura de respostas de outra origem (regra do CORS) — e o API Server do
 * Holyrics não envia os cabeçalhos que liberam isso.
 *
 * Esta ponte resolve o problema sem instalar nada: ela serve o painel e
 * repassa as chamadas /api/... para o Holyrics. Como o painel e a ponte
 * estão na mesma origem, o navegador não bloqueia nada.
 *
 * COMO USAR
 *   1. Abra o Godot > Holyrics > Configurações > API Server, ligue "Local" e
 *      anote a porta (neste PC: 4455).
 *   2. Rode:  node bridge.mjs --holyrics http://127.0.0.1:PORT
 *   3. Abra no navegador: http://localhost:3000
 *   4. No painel, preencha "Token" e ligue o gatilho.
 *
 * Se o painel for aberto pelo arquivo direto (file://), o app ainda consegue
 * falar com o Holyrics: ele chama a ponte pelo endereço fixo
 * http://127.0.0.1:3000 (a ponte libera o acesso de fora com CORS).
 *
 * OPÇÕES
 *   --port NNN        porta da ponte (padrão 3000)
 *   --holyrics URL    endereço do API Server do Holyrics
 *                     (padrão http://127.0.0.1:4455 ou a variável HOLYRICS_URL)
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1];
  return fallback;
}

const port = Number(arg("--port", process.env.PORT || 3000)) || 3000;
const defaultTarget = String(arg("--holyrics", process.env.HOLYRICS_URL || "http://127.0.0.1:4455"))
  .trim()
  .replace(/\/+$/, "");

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

/** repassa /api/<ação> para o API Server do Holyrics */
async function proxyToHolyrics(res, url) {
  const action = url.pathname.replace(/^\/api\//, "");
  const requested = String(url.searchParams.get("target") || "").trim().replace(/\/+$/, "");
  const target = requested || defaultTarget;

  if (!/^https?:\/\//i.test(target)) {
    sendJson(res, 400, { status: "error", error: "endereço do Holyrics inválido: " + target });
    return;
  }

  const destination = new URL(target + "/api/" + action);
  for (const [key, value] of url.searchParams) {
    if (key === "target") continue;
    destination.searchParams.set(key, value);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const upstream = await fetch(destination, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: controller.signal,
    });
    const text = await upstream.text();
    res.writeHead(upstream.status, {
      "Content-Type": upstream.headers.get("content-type") || "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(text);
  } catch (err) {
    sendJson(res, 502, {
      status: "error",
      error: "não consegui falar com o Holyrics em " + target + " (" + (err?.message || err) + ")",
    });
  } finally {
    clearTimeout(timeout);
  }
}

/** serve o painel (e qualquer outro arquivo da pasta) */
async function serveFile(res, pathname) {
  const relative = pathname === "/" ? "/Ui16-Retornos-PC.html" : pathname;
  const root = resolve(here);
  const file = resolve(join(root, relative));
  if (!file.startsWith(root)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("proibido");
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "Content-Type": CONTENT_TYPES[extname(file).toLowerCase()] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("não encontrado: " + relative);
  }
}

const server = createServer(async (req, res) => {
  // CORS: o painel pode ser aberto com dois cliques (file://) e ainda assim
  // falar com a ponte pelo endereço fixo http://127.0.0.1:3000.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }
  let url;
  try {
    url = new URL(req.url || "/", "http://localhost:" + port);
  } catch {
    res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("endereço inválido");
    return;
  }
  if (url.pathname.startsWith("/api/")) {
    await proxyToHolyrics(res, url);
    return;
  }
  await serveFile(res, url.pathname);
});

server.listen(port, () => {
  console.log("Ponte do painel Ui16 Retornos rodando em http://localhost:" + port);
  console.log("Abra esse endereço no navegador (é por ele que o gatilho fala com o Holyrics).");
  console.log("Holyrics: " + defaultTarget + "  (mude com: node bridge.mjs --holyrics http://IP:PORTA)");
});
