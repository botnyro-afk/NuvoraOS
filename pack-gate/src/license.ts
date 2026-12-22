/**
 * NuvoraOS licence API
 *
 * Licences are sold outside the app (Shopier) and created by hand through the
 * admin routes. A licence key is stored as a SHA-256 hash, never in clear text.
 * Each activation belongs to one device, and a licence has a device limit, so a
 * key cannot be used on ten machines at once. Removing the licence in the app
 * (or an admin reset) frees the slot for a new PC or a fresh format.
 *
 * Routes
 *   POST /v1/license/activate    { key, deviceId, label }   -> activation
 *   POST /v1/license/validate    { key, activationId, deviceId }
 *   POST /v1/license/deactivate  { key, activationId, deviceId }
 *   GET  /v1/admin/licenses                     list licences     (admin)
 *   POST /v1/admin/licenses     { product, count, maxDevices, note, expiresAt }
 *   POST /v1/admin/licenses/revoke     { key }                    (admin)
 *   POST /v1/admin/licenses/unrevoke   { key }                    (admin)
 *   POST /v1/admin/licenses/reset      { key }  drop activations  (admin)
 *   GET  /v1/admin/licenses/activations?key=                      (admin)
 *
 * Product slugs: "lifetime" (everything), "pets", or a theme id such as
 * "venom". The pack gate uses the same value to decide what a key may download.
 */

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

function adminAuthorised(request: Request, token: string | undefined): boolean {
  if (!token) return false;
  const header = request.headers.get("authorization") ?? "";
  const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
  return bearer.length > 0 && constantTimeEqual(bearer, token);
}

/** No I, L, O, U, 0 or 1: a key read over the phone or Discord cannot be mistyped. */
const KEY_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";

export function normalizeKey(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

function randomKey(): string {
  const groups: string[] = [];
  for (let group = 0; group < 3; group += 1) {
    let part = "";
    for (const byte of crypto.getRandomValues(new Uint8Array(4))) {
      part += KEY_ALPHABET[byte % KEY_ALPHABET.length];
    }
    groups.push(part);
  }
  return `NUVORAOS-${groups.join("-")}`;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

interface LicenseRow {
  id: string;
  key_hash: string;
  key_prefix: string;
  product: string;
  max_devices: number;
  revoked: number;
  note: string | null;
  created_at: number;
  expires_at: number | null;
  discord_id: string | null;
  discord_name: string | null;
}

interface ActivationRow {
  id: string;
  license_id: string;
  device_id: string;
  label: string | null;
  created_at: number;
  last_seen: number;
}

function publicLicense(row: LicenseRow) {
  return {
    product: row.product,
    status: row.revoked ? "revoked" : "granted",
    maxDevices: row.max_devices,
    expiresAt: row.expires_at ? new Date(row.expires_at).toISOString() : null,
  };
}

function expired(row: LicenseRow): boolean {
  return !!row.expires_at && row.expires_at <= Date.now();
}

async function findLicense(env: any, key: string): Promise<LicenseRow | null> {
  if (!key) return null;
  const hash = await sha256Hex(key);
  return await env.DB.prepare("SELECT * FROM licenses WHERE key_hash = ?1").bind(hash).first();
}

function usable(row: LicenseRow | null): row is LicenseRow {
  return !!row && !row.revoked && !expired(row);
}

async function activate(request: Request, env: any): Promise<Response> {
  const body = await readJson(request);
  const key = normalizeKey(body?.key);
  const deviceId = String(body?.deviceId ?? "").trim();
  const label = String(body?.label ?? "").trim().slice(0, 120);
  const discordId = String(body?.discordId ?? "").trim();
  if (!key || !deviceId) return fail("bad_request", 400, "key and deviceId are required.");

  const license = await findLicense(env, key);
  if (!usable(license)) return fail("not_found", 404, "That licence key is not valid.");

  // A licence assigned to a Discord account only works for that account.
  if (license.discord_id && license.discord_id !== discordId) {
    return fail("discord_mismatch", 403, "This licence belongs to another Discord account.");
  }

  const known = await env.DB.prepare(
    "SELECT * FROM activations WHERE license_id = ?1 AND device_id = ?2"
  )
    .bind(license.id, deviceId)
    .first<ActivationRow>();
  if (known) {
    await env.DB.prepare("UPDATE activations SET last_seen = ?1, label = ?2 WHERE id = ?3")
      .bind(Date.now(), label || known.label, known.id)
      .run();
    return json({ activationId: known.id, label: label || known.label, ...publicLicense(license) });
  }

  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM activations WHERE license_id = ?1")
    .bind(license.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= license.max_devices) {
    return fail("usage_limit", 403, "This licence is already active on the maximum number of devices.");
  }

  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO activations (id, license_id, device_id, label, created_at, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?5)"
  )
    .bind(id, license.id, deviceId, label || null, now)
    .run();
  return json({ activationId: id, label, ...publicLicense(license) });
}

async function validate(request: Request, env: any): Promise<Response> {
  const body = await readJson(request);
  const key = normalizeKey(body?.key);
  const activationId = String(body?.activationId ?? "").trim();
  const deviceId = String(body?.deviceId ?? "").trim();
  if (!key || !activationId) return fail("bad_request", 400, "key and activationId are required.");

  const license = await findLicense(env, key);
  if (!license) return fail("not_found", 404, "That licence key is not valid.");
  const activation = await env.DB.prepare(
    "SELECT * FROM activations WHERE id = ?1 AND license_id = ?2"
  )
    .bind(activationId, license.id)
    .first<ActivationRow>();
  if (!activation || (deviceId && activation.device_id !== deviceId)) {
    return fail("activation_invalid", 401, "That activation no longer exists.");
  }
  if (!usable(license)) return fail("not_found", 404, "That licence key is not valid.");

  await env.DB.prepare("UPDATE activations SET last_seen = ?1 WHERE id = ?2").bind(Date.now(), activation.id).run();
  return json({ activationId: activation.id, label: activation.label, ...publicLicense(license) });
}

async function deactivate(request: Request, env: any): Promise<Response> {
  const body = await readJson(request);
  const key = normalizeKey(body?.key);
  const activationId = String(body?.activationId ?? "").trim();
  const deviceId = String(body?.deviceId ?? "").trim();
  if (!key || !activationId) return fail("bad_request", 400, "key and activationId are required.");

  const license = await findLicense(env, key);
  if (!license) return fail("not_found", 404, "That licence key is not valid.");
  const result = await env.DB.prepare(
    "DELETE FROM activations WHERE id = ?1 AND license_id = ?2 AND (?3 = '' OR device_id = ?3)"
  )
    .bind(activationId, license.id, deviceId)
    .run();
  return json({ ok: (result.meta?.changes ?? 0) > 0 });
}

/**
 * The pack gate calls this before handing over a pack file. A key is good for a
 * pack when it is active and its product is the pack's product, or when it is
 * the Lifetime product.
 */
export async function verifyPackAccess(
  env: any,
  key: string,
  packProduct: string,
  activationId: string
): Promise<{ ok: true; product: string } | { ok: false; code: string }> {
  const license = await findLicense(env, normalizeKey(key));
  if (!license) return { ok: false, code: "invalid_key" };
  if (!usable(license)) return { ok: false, code: "not_active" };
  if (activationId) {
    const activation = await env.DB.prepare(
      "SELECT id FROM activations WHERE id = ?1 AND license_id = ?2"
    )
      .bind(activationId, license.id)
      .first();
    if (!activation) return { ok: false, code: "not_active" };
  }
  const covers = license.product === "lifetime" || license.product === packProduct;
  if (!covers) return { ok: false, code: "wrong_product" };
  return { ok: true, product: license.product };
}

async function readJson(request: Request): Promise<any> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/**
 * Admin actions can address a licence either by its full key (the CLI) or by
 * its id (the admin panel, which never sees full keys).
 */
async function licenseFromRequest(env: any, body: any, url: URL): Promise<LicenseRow | null> {
  const id = String(body?.id ?? url.searchParams.get("id") ?? "").trim();
  if (id) {
    return await env.DB.prepare("SELECT * FROM licenses WHERE id = ?1").bind(id).first<LicenseRow>();
  }
  return await findLicense(env, normalizeKey(body?.key ?? url.searchParams.get("key")));
}

async function adminRoutes(request: Request, env: any, path: string, url: URL): Promise<Response> {
  if (!adminAuthorised(request, env.ADMIN_TOKEN)) {
    return fail("unauthorised", 401, "Admin token required.");
  }

  if (path === "/v1/admin/licenses" && request.method === "GET") {
    const rows = await env.DB.prepare(
      `SELECT l.id, l.key_prefix, l.product, l.max_devices, l.revoked, l.note, l.created_at, l.expires_at,
              l.discord_id, l.discord_name,
              (SELECT COUNT(*) FROM activations a WHERE a.license_id = l.id) AS activations
       FROM licenses l ORDER BY l.created_at DESC LIMIT 200`
    ).all();
    return json({ licenses: rows.results ?? [] });
  }

  if (path === "/v1/admin/licenses" && request.method === "POST") {
    const body = (await readJson(request)) ?? {};
    const product = String(body.product ?? "").trim();
    const count = Math.max(1, Math.min(Number(body.count ?? 1) || 1, 100));
    const maxDevices = Math.max(1, Math.min(Number(body.maxDevices ?? 1) || 1, 10));
    const note = body.note ? String(body.note).slice(0, 200) : null;
    const expiresAt = body.expiresAt ? Number(body.expiresAt) : null;
    const discordId = body.discordId ? String(body.discordId).trim().slice(0, 40) : null;
    const discordName = body.discordName ? String(body.discordName).trim().slice(0, 80) : null;
    if (!product) return fail("bad_request", 400, "product is required (lifetime, pets or a theme id).");

    const created: { key: string; id: string; product: string; discordId: string | null }[] = [];
    for (let i = 0; i < count; i += 1) {
      const key = randomKey();
      const id = crypto.randomUUID();
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO licenses (id, key_hash, key_prefix, product, max_devices, note, created_at, expires_at, discord_id, discord_name)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
      )
        .bind(id, await sha256Hex(key), key.slice(0, 12), product, maxDevices, note, now, expiresAt, discordId, discordName)
        .run();
      created.push({ key, id, product, discordId });
    }
    return json({ created }, 201);
  }

  if (path === "/v1/admin/licenses/assign" && request.method === "POST") {
    const body = (await readJson(request)) ?? {};
    const license = await licenseFromRequest(env, body, url);
    if (!license) return fail("not_found", 404, "No such licence.");
    const discordId = body.discordId ? String(body.discordId).trim().slice(0, 40) : null;
    const discordName = body.discordName ? String(body.discordName).trim().slice(0, 80) : null;
    await env.DB.prepare("UPDATE licenses SET discord_id = ?1, discord_name = ?2 WHERE id = ?3")
      .bind(discordId, discordName, license.id)
      .run();
    return json({ ok: true, discordId, discordName });
  }

  if (path === "/v1/admin/licenses/revoke" || path === "/v1/admin/licenses/unrevoke") {
    const body = (await readJson(request)) ?? {};
    const license = await licenseFromRequest(env, body, url);
    if (!license) return fail("not_found", 404, "No such licence.");
    const revoked = path.endsWith("revoke") && !path.endsWith("unrevoke") ? 1 : 0;
    await env.DB.prepare("UPDATE licenses SET revoked = ?1 WHERE id = ?2").bind(revoked, license.id).run();
    return json({ ok: true, revoked: !!revoked });
  }

  if (path === "/v1/admin/licenses/reset" && request.method === "POST") {
    const body = (await readJson(request)) ?? {};
    const license = await licenseFromRequest(env, body, url);
    if (!license) return fail("not_found", 404, "No such licence.");
    const result = await env.DB.prepare("DELETE FROM activations WHERE license_id = ?1").bind(license.id).run();
    return json({ ok: true, removed: result.meta?.changes ?? 0 });
  }

  if (path === "/v1/admin/licenses/activations" && request.method === "GET") {
    const license = await licenseFromRequest(env, {}, url);
    if (!license) return fail("not_found", 404, "No such licence.");
    const rows = await env.DB.prepare(
      "SELECT id, device_id, label, created_at, last_seen FROM activations WHERE license_id = ?1 ORDER BY created_at"
    )
      .bind(license.id)
      .all();
    return json({ key: license.key_prefix, product: license.product, activations: rows.results ?? [] });
  }

  return fail("not_found", 404, "No such admin route.");
}

/** Returns null when the request is not a licence route. */
export async function licenseRoute(request: Request, env: any): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path.startsWith("/v1/admin/licenses")) return adminRoutes(request, env, path, url);
  if (path === "/v1/license/activate" && request.method === "POST") return activate(request, env);
  if (path === "/v1/license/validate" && request.method === "POST") return validate(request, env);
  if (path === "/v1/license/deactivate" && request.method === "POST") return deactivate(request, env);
  return null;
}
