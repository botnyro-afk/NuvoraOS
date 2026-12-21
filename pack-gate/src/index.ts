/**
 * NuvoraOS pack gate + licence server
 *
 * The one thing the source code cannot protect: the pack files themselves.
 * Theme and pet packs are a separate work from the GPLv3 app, so they are
 * never committed here. This Worker is the only way to get one, and it hands
 * the file over only when the licence database says the caller's key is real.
 *
 * Routes
 *   GET    /health                        liveness, for uptime checks
 *   POST   /v1/download   { key, pack }   the pack bytes, licence checked
 *   HEAD   /v1/download?pack=&key=        availability and size only
 *   POST   /v1/license/activate           activate a key on this device
 *   POST   /v1/license/validate           re-check a stored activation
 *   POST   /v1/license/deactivate         free the device slot
 *   GET    /v1/admin/packs                list stored packs      (admin)
 *   POST   /v1/admin/upload?pack=&product=&name=&version=
 *                                         store a pack file      (admin)
 *   DELETE /v1/admin/upload?pack=         remove a pack          (admin)
 *   GET    /v1/admin/licenses            list licences          (admin)
 *   POST   /v1/admin/licenses            create licence keys    (admin)
 *   POST   /v1/admin/licenses/revoke      disable a key         (admin)
 *   POST   /v1/admin/licenses/unrevoke    re-enable a key       (admin)
 *   POST   /v1/admin/licenses/reset      drop device activations (admin)
 *
 * Nothing is served by URL alone. There is no public path a crawler could
 * find, and no signed link that outlives the request.
 *
 * Bindings
 *   PACKS        KV namespace holding `meta/<pack>` and `packs/<pack>`
 *   DB           D1 database with the licences and activations
 *   ADMIN_TOKEN  bearer token for the admin routes
 */

import { licenseRoute, verifyPackAccess } from "./license";

const MAX_BYTES = 20 * 1024 * 1024;
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body, null, 2), { status, headers: JSON_HEADERS });
}

function fail(error: string, status: number, message: string): Response {
  return json({ error, message }, status);
}

/** Length-independent comparison of two secrets. */
function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  let diff = left.length ^ right.length;
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

/**
 * A small per-isolate limiter. It is not a global rate limit (Workers run in
 * many isolates), but it stops one client from hammering the API.
 */
const recent = new Map<string, number[]>();

function allowed(clientIp: string, limit = 30, windowMs = 60_000): boolean {
  const now = Date.now();
  const hits = (recent.get(clientIp) ?? []).filter((at) => now - at < windowMs);
  if (hits.length >= limit) {
    recent.set(clientIp, hits);
    return false;
  }
  hits.push(now);
  recent.set(clientIp, hits);
  if (recent.size > 4096) recent.clear();
  return true;
}

interface PackMeta {
  product: string;
  name: string;
  version: string;
  sha256: string;
  size: number;
  updatedAt: string;
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function adminAuthorised(request: Request, token: string | undefined): boolean {
  if (!token) return false;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  return bearer.length > 0 && constantTimeEqual(bearer, token);
}

async function readMeta(env: any, pack: string): Promise<PackMeta | null> {
  const raw = await env.PACKS.get(`meta/${pack}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    // `benefit` is the pre-licence-server field name; keep reading it so
    // existing KV entries keep working after the switch.
    return { ...parsed, product: String(parsed.product ?? parsed.benefit ?? "") } as PackMeta;
  } catch {
    return null;
  }
}

async function download(request: Request, env: any): Promise<Response> {
  const url = new URL(request.url);
  let pack = (url.searchParams.get("pack") ?? "").trim();
  let key = (url.searchParams.get("key") ?? "").trim();
  let activationId = (url.searchParams.get("activation_id") ?? "").trim();

  if (request.method === "POST") {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return fail("bad_request", 400, "Send JSON: { key, pack }.");
    }
    pack = String(body.pack ?? pack).trim();
    key = String(body.key ?? key).trim();
    activationId = String(body.activation_id ?? activationId).trim();
  }

  if (!PACK_ID.test(pack)) return fail("bad_pack", 400, "Unknown pack id.");
  if (!key) return fail("missing_key", 401, "A licence key is required.");

  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!allowed(ip)) return fail("rate_limited", 429, "Too many requests. Try again in a minute.");

  const meta = await readMeta(env, pack);
  if (!meta) return fail("pack_not_found", 404, "That pack does not exist.");

  const verdict = await verifyPackAccess(env, key, meta.product, activationId);
  if (verdict.ok === false) {
    const message =
      verdict.code === "invalid_key"
        ? "That licence key is not valid."
        : verdict.code === "wrong_product"
          ? "This key does not cover that pack."
          : "That licence key is not active. It may be expired, refunded or out of activations.";
    return fail(verdict.code, 403, message);
  }

  const head = {
    "cache-control": "no-store",
    "x-nuvoraos-pack": meta.name,
    "x-nuvoraos-pack-version": meta.version,
    "x-nuvoraos-pack-sha256": meta.sha256,
  };

  if (request.method === "HEAD") {
    return new Response(null, {
      status: 200,
      headers: { ...head, "content-length": String(meta.size) },
    });
  }

  const bytes = await env.PACKS.get(`packs/${pack}`, "arrayBuffer");
  if (!bytes) return fail("pack_not_found", 404, "That pack file is missing.");

  return new Response(bytes, {
    status: 200,
    headers: {
      ...head,
      "content-type": "application/octet-stream",
      "content-length": String(bytes.byteLength),
      "content-disposition": `attachment; filename="${pack}.ktm"`,
    },
  });
}

async function adminUpload(request: Request, env: any): Promise<Response> {
  const url = new URL(request.url);
  const pack = (url.searchParams.get("pack") ?? "").trim();
  const product = (url.searchParams.get("product") ?? url.searchParams.get("benefit") ?? "").trim();
  const name = (url.searchParams.get("name") ?? pack).trim();
  const version = (url.searchParams.get("version") ?? "1").trim();

  if (!PACK_ID.test(pack)) return fail("bad_pack", 400, "Pack ids are lowercase letters, digits and dashes.");
  if (!product) return fail("bad_product", 400, "The product slug is required (lifetime, pets or a theme id).");

  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) return fail("empty", 400, "The request body is the pack file.");
  if (bytes.byteLength > MAX_BYTES) return fail("too_large", 413, "Packs are limited to 20 MB.");

  const meta: PackMeta = {
    product,
    name,
    version,
    sha256: await sha256Hex(bytes),
    size: bytes.byteLength,
    updatedAt: new Date().toISOString(),
  };

  await env.PACKS.put(`packs/${pack}`, bytes);
  await env.PACKS.put(`meta/${pack}`, JSON.stringify(meta));

  return json({ ok: true, pack, ...meta });
}

async function adminList(env: any): Promise<Response> {
  const listed = await env.PACKS.list({ prefix: "meta/" });
  const packs = [];
  for (const entry of listed.keys) {
    const meta = await readMeta(env, entry.name.slice(5));
    if (meta) packs.push({ pack: entry.name.slice(5), ...meta });
  }
  return json({ packs });
}

async function adminDelete(request: Request, env: any): Promise<Response> {
  const pack = (new URL(request.url).searchParams.get("pack") ?? "").trim();
  if (!PACK_ID.test(pack)) return fail("bad_pack", 400, "Unknown pack id.");
  await env.PACKS.delete(`packs/${pack}`);
  await env.PACKS.delete(`meta/${pack}`);
  return json({ ok: true, pack, removed: true });
}

export default {
  async fetch(request: Request, env: any): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (path === "/health") {
      return json({ ok: true, service: "nuvoraos-pack-gate" });
    }

    if (path === "/") {
      return json({
        service: "nuvoraos-server",
        purpose: "Delivers NuvoraOS theme packs and manages licences.",
        routes: ["/health", "/v1/download", "/v1/license/activate", "/v1/license/validate", "/v1/license/deactivate"],
      });
    }

    const licence = await licenseRoute(request, env);
    if (licence) return licence;

    if (path === "/v1/download") {
      if (request.method === "POST" || request.method === "HEAD") {
        return download(request, env);
      }
      return fail("method", 405, "Use POST with { key, pack }, or HEAD.");
    }

    if (path === "/v1/admin/packs" && request.method === "GET") {
      if (!adminAuthorised(request, env.ADMIN_TOKEN)) return fail("unauthorised", 401, "Admin token required.");
      return adminList(env);
    }

    if (path === "/v1/admin/upload") {
      if (!adminAuthorised(request, env.ADMIN_TOKEN)) return fail("unauthorised", 401, "Admin token required.");
      if (request.method === "POST" || request.method === "PUT") return adminUpload(request, env);
      if (request.method === "DELETE") return adminDelete(request, env);
      return fail("method", 405, "Use POST to upload or DELETE to remove.");
    }

    return fail("not_found", 404, "No such route.");
  },
};
