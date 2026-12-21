/**
 * NuvoraOS pack gate
 *
 * The one thing the source code cannot protect: the pack files themselves.
 * Theme and pet packs are a separate work from the GPLv3 app, so they are
 * never committed here. This Worker is the only way to get one, and it hands
 * the file over only when Polar says the caller's licence key is real.
 *
 * Routes
 *   GET    /health                        liveness, for uptime checks
 *   POST   /v1/download   { key, pack }   the pack bytes, licence checked
 *   HEAD   /v1/download?pack=&key=        availability and size only
 *   GET    /v1/admin/packs                list stored packs      (admin)
 *   POST   /v1/admin/upload?pack=&benefit=&name=&version=
 *                                         store a pack file      (admin)
 *   DELETE /v1/admin/upload?pack=         remove a pack          (admin)
 *
 * Nothing is served by URL alone. There is no public path a crawler could
 * find, and no signed link that outlives the request.
 *
 * Bindings
 *   PACKS        KV namespace holding `meta/<pack>` and `packs/<pack>`
 *   POLAR_ORG_ID the Polar organisation the keys belong to
 *   ADMIN_TOKEN  bearer token for the admin routes
 */

const MAX_BYTES = 20 * 1024 * 1024;
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const POLAR_VALIDATE = "https://api.polar.sh/v1/customer-portal/license-keys/validate";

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

function hashed(value: string): string {
  // FNV-1a is enough: this only keys an in-memory cache, nothing is stored.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(value)) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16);
}

/**
 * A small per-isolate limiter. It is not a global rate limit (Workers run in
 * many isolates), but it stops one client from hammering Polar through us.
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

interface Claim {
  benefit: string;
  status: string;
  checkedAt: number;
}

/** Polar is asked at most once per minute per key per isolate. */
const claims = new Map<string, Claim>();
const CLAIM_TTL = 60_000;

interface LicenseKey {
  benefit_id?: string;
  status?: string;
  expires_at?: string | null;
}

interface ValidateReply {
  license_key?: LicenseKey;
  benefit_id?: string;
  status?: string;
  expires_at?: string | null;
}

function unwrap(reply: ValidateReply): LicenseKey {
  return reply.license_key ?? (reply as LicenseKey);
}

type Verdict =
  | { kind: "ok"; benefit: string }
  | { kind: "denied"; code: string }
  | { kind: "upstream" };

async function verifyKey(
  key: string,
  organizationId: string,
  conditions: unknown,
): Promise<Verdict> {
  const cacheKey = `${organizationId}:${hashed(key)}`;
  const cached = claims.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < CLAIM_TTL) {
    if (cached.status !== "granted") return { kind: "denied", code: "not_active" };
    return { kind: "ok", benefit: cached.benefit };
  }

  const body: Record<string, unknown> = { key, organization_id: organizationId };
  if (conditions && typeof conditions === "object") body.conditions = conditions;

  let response: Response;
  try {
    response = await fetch(POLAR_VALIDATE, {
      method: "POST",
      // Pin the API version: Polar switches the default to 2027-01 on
      // 2027-01-11 and retires 2026-04, so an unpinned call would silently
      // change behaviour. 2026-10 is the version this body shape was tested on.
      headers: { accept: "application/json", "content-type": "application/json", "polar-version": "2026-10" },
      body: JSON.stringify(body),
    });
  } catch {
    return { kind: "upstream" };
  }

  if (response.status === 404) return { kind: "denied", code: "invalid_key" };
  if (response.status === 403 || response.status === 422) {
    return { kind: "denied", code: "not_active" };
  }
  if (!response.ok) return { kind: "upstream" };

  let reply: ValidateReply;
  try {
    reply = (await response.json()) as ValidateReply;
  } catch {
    return { kind: "upstream" };
  }

  const license = unwrap(reply);
  const benefit = String(license.benefit_id ?? "");
  const status = String(license.status ?? "");
  claims.set(cacheKey, { benefit, status, checkedAt: Date.now() });
  if (claims.size > 2048) claims.clear();
  if (status !== "granted") return { kind: "denied", code: "not_active" };
  return { kind: "ok", benefit };
}

interface PackMeta {
  benefit: string;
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
    return JSON.parse(raw) as PackMeta;
  } catch {
    return null;
  }
}

async function download(request: Request, env: any): Promise<Response> {
  const url = new URL(request.url);
  let pack = (url.searchParams.get("pack") ?? "").trim();
  let key = (url.searchParams.get("key") ?? "").trim();
  let conditions: unknown = null;

  if (request.method === "POST") {
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      return fail("bad_request", 400, "Send JSON: { key, pack }.");
    }
    pack = String(body.pack ?? pack).trim();
    key = String(body.key ?? key).trim();
    conditions = body.conditions ?? null;
  }

  if (!PACK_ID.test(pack)) return fail("bad_pack", 400, "Unknown pack id.");
  if (!key) return fail("missing_key", 401, "A licence key is required.");

  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  if (!allowed(ip)) return fail("rate_limited", 429, "Too many requests. Try again in a minute.");

  const meta = await readMeta(env, pack);
  if (!meta) return fail("pack_not_found", 404, "That pack does not exist.");

  const verdict = await verifyKey(key, env.POLAR_ORG_ID ?? "", conditions);
  if (verdict.kind === "upstream") {
    return fail("upstream", 503, "The licence check is unavailable. Try again shortly.");
  }
  if (verdict.kind === "denied") {
    const message =
      verdict.code === "invalid_key"
        ? "That licence key is not valid."
        : "That licence key is not active. It may be expired, refunded or out of activations.";
    return fail(verdict.code, 403, message);
  }
  if (!verdict.benefit || verdict.benefit !== meta.benefit) {
    return fail("wrong_product", 403, "This key does not cover that pack.");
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
  const benefit = (url.searchParams.get("benefit") ?? "").trim();
  const name = (url.searchParams.get("name") ?? pack).trim();
  const version = (url.searchParams.get("version") ?? "1").trim();

  if (!PACK_ID.test(pack)) return fail("bad_pack", 400, "Pack ids are lowercase letters, digits and dashes.");
  if (!benefit) return fail("bad_benefit", 400, "The Polar benefit id is required.");

  const bytes = await request.arrayBuffer();
  if (bytes.byteLength === 0) return fail("empty", 400, "The request body is the pack file.");
  if (bytes.byteLength > MAX_BYTES) return fail("too_large", 413, "Packs are limited to 20 MB.");

  const meta: PackMeta = {
    benefit,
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
        service: "nuvoraos-pack-gate",
        purpose: "Delivers NuvoraOS theme packs to licence holders.",
        routes: ["/health", "/v1/download"],
      });
    }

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
