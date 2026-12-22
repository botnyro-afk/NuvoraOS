#!/usr/bin/env node
/**
 * NuvoraOS licence admin panel
 *
 * A small local web page for creating and managing licence keys without
 * remembering curl flags. It binds to 127.0.0.1 only, and the admin token never
 * reaches the browser: this process keeps it and proxies every call to the
 * licence server.
 *
 *   npm run license:ui
 *   # then open http://127.0.0.1:8848
 *
 * Configuration (environment, all optional):
 *   NUVORAOS_SERVER_URL   default https://nuvoraos-server.botnyro.workers.dev
 *   NUVORAOS_ADMIN_TOKEN  default: read from ~/.nuvoraos/admin-token.txt
 *   PORT                  default 8848
 */

import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SERVER_URL = (
  process.env.NUVORAOS_SERVER_URL ?? "https://nuvoraos-server.botnyro.workers.dev"
)
  .trim()
  .replace(/\/+$/, "");

function readToken() {
  const fromEnv = (process.env.NUVORAOS_ADMIN_TOKEN ?? "").trim();
  if (fromEnv) return fromEnv;
  try {
    return fs
      .readFileSync(path.join(os.homedir(), ".nuvoraos", "admin-token.txt"), "utf8")
      .trim();
  } catch {
    return "";
  }
}

const TOKEN = readToken();
const PORT = Number(process.env.PORT ?? 8848);

const PAGE = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>NuvoraOS Admin</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 32px;
    background: radial-gradient(1200px 600px at 20% -10%, #23233a 0%, #0d0d14 55%);
    color: #e9e9f2;
    font: 14px/1.5 "Segoe UI", system-ui, sans-serif;
  }
  main { max-width: 980px; margin: 0 auto; }
  h1 { display: flex; align-items: center; gap: 12px; font-size: 22px; margin: 0 0 4px; }
  h1 img { width: 40px; height: 40px; border-radius: 10px; }
  .sub { color: #8d8daa; font-size: 12px; margin-bottom: 24px; }
  .card {
    background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08);
    border-radius: 16px; padding: 18px; margin-bottom: 18px;
    backdrop-filter: blur(8px);
  }
  h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .08em; color: #a5a5c4; margin: 0 0 14px; }
  .row { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; }
  label { display: flex; flex-direction: column; gap: 5px; font-size: 11px; color: #9b9bb8; }
  input, select {
    background: #14141f; color: #e9e9f2; border: 1px solid rgba(255,255,255,.1);
    border-radius: 9px; padding: 8px 10px; font: inherit; min-width: 130px;
  }
  input:focus, select:focus { outline: none; border-color: #7c6cff; }
  button {
    background: linear-gradient(135deg, #6d5cff, #8b5cf6); color: white; border: 0;
    border-radius: 9px; padding: 9px 16px; font: inherit; font-weight: 600; cursor: pointer;
  }
  button.ghost { background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.1); font-weight: 500; }
  button.danger { background: rgba(255, 80, 100, .16); color: #ff8a9b; border: 1px solid rgba(255,80,100,.25); }
  button:disabled { opacity: .5; cursor: default; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; padding: 8px 8px; border-bottom: 1px solid rgba(255,255,255,.06); font-size: 12.5px; }
  th { color: #8d8daa; font-weight: 500; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; }
  code { background: #14141f; padding: 2px 6px; border-radius: 6px; font-size: 12px; }
  .pill { padding: 2px 8px; border-radius: 999px; font-size: 11px; }
  .pill.on { background: rgba(80, 220, 140, .12); color: #7ee2a8; }
  .pill.off { background: rgba(255, 80, 100, .12); color: #ff8a9b; }
  .keys { display: grid; gap: 8px; margin-top: 12px; }
  .key-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; background: rgba(110, 92, 255, .1); border: 1px solid rgba(110,92,255,.25); padding: 9px 12px; border-radius: 10px; }
  .muted { color: #8d8daa; }
  #msg { min-height: 18px; font-size: 12px; margin-top: 10px; }
  #msg.err { color: #ff8a9b; }
  #msg.ok { color: #7ee2a8; }
  .actions { display: flex; gap: 6px; flex-wrap: wrap; }
  .actions button { padding: 4px 10px; font-size: 11.5px; }
</style>
</head>
<body>
<main>
  <h1><img src="/logo.png" alt="" /> NuvoraOS Admin</h1>
  <div class="sub">Sunucu: <code>${SERVER_URL}</code> &nbsp;·&nbsp; yalnızca bu bilgisayardan erişilir</div>

  <div class="card">
    <h2>Yeni lisans oluştur</h2>
    <div class="row">
      <label>Ürün
        <select id="product">
          <option value="lifetime">lifetime (hepsi)</option>
          <option value="pets">pets</option>
          <option value="venom">venom</option>
          <option value="bordeaux">bordeaux</option>
          <option value="tentacle">tentacle</option>
          <option value="wave">wave</option>
          <option value="marble">marble</option>
          <option value="rdr">rdr</option>
          <option value="minecraft">minecraft</option>
          <option value="christmas">christmas</option>
          <option value="arcane">arcane</option>
          <option value="mosaic">mosaic</option>
          <option value="onyx">onyx</option>
          <option value="blush">blush</option>
          <option value="lotus">lotus</option>
          <option value="maple">maple</option>
          <option value="sakura">sakura</option>
        </select>
      </label>
      <label>Adet <input id="count" type="number" min="1" max="100" value="1" /></label>
      <label>Cihaz limiti <input id="maxDevices" type="number" min="1" max="10" value="1" /></label>
      <label>Not <input id="note" placeholder="Shopier #123" /></label>
      <label>Discord ID <input id="discordId" placeholder="123456789012345678" /></label>
      <button id="create">Oluştur</button>
    </div>
    <div class="keys" id="created"></div>
    <div id="msg"></div>
  </div>

  <div class="card">
    <h2>Lisanslar</h2>
    <table>
      <thead><tr><th>Anahtar</th><th>Ürün</th><th>Durum</th><th>Cihaz</th><th>Not</th><th>Discord</th><th></th></tr></thead>
      <tbody id="licenses"></tbody>
    </table>
    <div class="muted" id="empty" style="display:none; padding: 10px 0;">Kayıt yok.</div>
  </div>

  <div class="card" id="activationCard" style="display:none">
    <h2>Cihazlar: <code id="activationKey"></code></h2>
    <table>
      <thead><tr><th>Cihaz</th><th>Etiket</th><th>İlk</th><th>Son görülme</th></tr></thead>
      <tbody id="activations"></tbody>
    </table>
  </div>
</main>
<script>
  const $ = (id) => document.getElementById(id);

  function say(text, kind) {
    const el = $("msg");
    el.textContent = text || "";
    el.className = kind || "";
  }

  async function api(path, options) {
    const response = await fetch("/api" + path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.message || data.error || ("HTTP " + response.status));
    return data;
  }

  function fmt(ms) {
    return ms ? new Date(ms).toLocaleString() : "";
  }

  function row(license) {
    const tr = document.createElement("tr");
    const state = license.revoked ? '<span class="pill off">iptal</span>' : '<span class="pill on">aktif</span>';
    tr.innerHTML =
      "<td><code>" + license.key_prefix + "…</code></td>" +
      "<td>" + license.product + "</td>" +
      "<td>" + state + "</td>" +
      "<td>" + license.activations + "/" + license.max_devices + "</td>" +
      "<td class=\\"muted\\">" + (license.note || "") + "</td>" +
      "<td class=\\"muted\\">" + (license.discord_name || license.discord_id || "-") + "</td>";
    const td = document.createElement("td");
    const actions = document.createElement("div");
    actions.className = "actions";
    const devices = document.createElement("button");
    devices.className = "ghost";
    devices.textContent = "Cihazlar";
    devices.onclick = () => loadActivations(license);
    const assign = document.createElement("button");
    assign.className = "ghost";
    assign.textContent = "Discord";
    assign.onclick = () => {
      const id = window.prompt("Discord kullanıcı ID'si (boş = kaldır):", license.discord_id || "");
      if (id === null) return;
      act("assign", license.id, { discordId: id.trim() });
    };
    const reset = document.createElement("button");
    reset.className = "ghost";
    reset.textContent = "Sıfırla";
    reset.onclick = () => act("reset", license.id);
    const revoke = document.createElement("button");
    revoke.className = license.revoked ? "ghost" : "danger";
    revoke.textContent = license.revoked ? "Geri aç" : "İptal";
    revoke.onclick = () => act(license.revoked ? "unrevoke" : "revoke", license.id);
    actions.append(devices, assign, reset, revoke);
    td.append(actions);
    tr.append(td);
    return tr;
  }

  async function load() {
    try {
      const data = await api("/licenses");
      const body = $("licenses");
      body.replaceChildren();
      $("empty").style.display = (data.licenses || []).length ? "none" : "block";
      for (const license of data.licenses || []) body.append(row(license));
    } catch (error) {
      say("Liste alınamadı: " + error.message, "err");
    }
  }

  async function loadActivations(license) {
    try {
      const data = await api("/activations?id=" + encodeURIComponent(license.id));
      $("activationCard").style.display = "block";
      $("activationKey").textContent = license.key_prefix + "… (" + data.product + ")";
      const body = $("activations");
      body.replaceChildren();
      for (const activation of data.activations || []) {
        const tr = document.createElement("tr");
        tr.innerHTML =
          "<td><code>" + activation.device_id.slice(0, 12) + "…</code></td>" +
          "<td>" + (activation.label || "-") + "</td>" +
          "<td class=\\"muted\\">" + fmt(activation.created_at) + "</td>" +
          "<td class=\\"muted\\">" + fmt(activation.last_seen) + "</td>";
        body.append(tr);
      }
      if (!(data.activations || []).length) {
        const tr = document.createElement("tr");
        tr.innerHTML = "<td colspan=\\"4\\" class=\\"muted\\">Bu lisansta cihaz yok.</td>";
        body.append(tr);
      }
    } catch (error) {
      say("Cihazlar alınamadı: " + error.message, "err");
    }
  }

  async function act(kind, id, extra) {
    try {
      const data = await api("/" + kind, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(Object.assign({ id }, extra || {})),
      });
      say(kind + ": " + JSON.stringify(data), "ok");
      await load();
    } catch (error) {
      say(kind + " başarısız: " + error.message, "err");
    }
  }

  $("create").onclick = async () => {
    $("create").disabled = true;
    say("Oluşturuluyor…");
    try {
      const data = await api("/licenses", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          product: $("product").value,
          count: Number($("count").value) || 1,
          maxDevices: Number($("maxDevices").value) || 1,
          note: $("note").value,
          discordId: $("discordId").value.trim(),
        }),
      });
      const box = $("created");
      box.replaceChildren();
      for (const entry of data.created || []) {
        const div = document.createElement("div");
        div.className = "key-row";
        const code = document.createElement("code");
        code.textContent = entry.key;
        const copy = document.createElement("button");
        copy.className = "ghost";
        copy.textContent = "Kopyala";
        copy.onclick = () => navigator.clipboard.writeText(entry.key);
        div.append(code, copy);
        box.append(div);
      }
      say((data.created || []).length + " anahtar oluşturuldu.", "ok");
      $("note").value = "";
      await load();
    } catch (error) {
      say("Oluşturulamadı: " + error.message, "err");
    } finally {
      $("create").disabled = false;
    }
  };

  load();
</script>
</body>
</html>`;

const LOGO = path.resolve(import.meta.dirname ?? ".", "..", "docs", "logo.png");

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/**
 * Admin actions are addressed by licence id: the panel only ever sees key
 * prefixes, never full keys.
 */
async function adminCall(method, suffix, body) {
  const response = await fetch(`${SERVER_URL}/v1/admin/licenses${suffix}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${PORT}`);

  if (url.pathname === "/" || url.pathname === "/index.html") {
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
    response.end(PAGE);
    return;
  }

  if (url.pathname === "/logo.png") {
    try {
      const bytes = fs.readFileSync(LOGO);
      response.writeHead(200, { "content-type": "image/png", "cache-control": "max-age=3600" });
      response.end(bytes);
    } catch {
      response.writeHead(404);
      response.end();
    }
    return;
  }

  if (url.pathname.startsWith("/api/")) {
    if (!TOKEN) {
      sendJson(response, 500, { error: "no_token", message: "Admin token bulunamadı (~/.nuvoraos/admin-token.txt)." });
      return;
    }
    const route = url.pathname.slice(4);
    try {
      if (route === "/licenses" && request.method === "GET") {
        const { status, data } = await adminCall("GET", "");
        return sendJson(response, status, data);
      }
      if (route === "/licenses" && request.method === "POST") {
        const body = await readBody(request);
        const { status, data } = await adminCall("POST", "", body);
        return sendJson(response, status, data);
      }
      if (route === "/activations" && request.method === "GET") {
        const id = url.searchParams.get("id") ?? "";
        const { status, data } = await adminCall("GET", `/activations?id=${encodeURIComponent(id)}`);
        return sendJson(response, status, data);
      }
      if ((route === "/reset" || route === "/revoke" || route === "/unrevoke" || route === "/assign") && request.method === "POST") {
        const body = await readBody(request);
        const payload = { id: body.id };
        if (typeof body.discordId === "string") payload.discordId = body.discordId;
        const { status, data } = await adminCall("POST", route, payload);
        return sendJson(response, status, data);
      }
      sendJson(response, 404, { error: "no_route" });
    } catch (error) {
      sendJson(response, 500, { error: "server", message: String(error?.message ?? error) });
    }
    return;
  }

  response.writeHead(404);
  response.end();
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`NuvoraOS admin panel: http://127.0.0.1:${PORT}`);
  console.log(`Licence server: ${SERVER_URL}`);
  if (!TOKEN) console.log("UYARI: admin token bulunamadı (~/.nuvoraos/admin-token.txt).");
});
