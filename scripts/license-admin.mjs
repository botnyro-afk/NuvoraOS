#!/usr/bin/env node
/**
 * NuvoraOS licence admin CLI
 *
 * Talks to the licence server (the Cloudflare Worker in pack-gate) with the
 * admin token. Nothing secret is written to disk: both values come from the
 * environment.
 *
 *   $env:NUVORAOS_SERVER_URL = "https://nuvoraos-server.<subdomain>.workers.dev"
 *   $env:NUVORAOS_ADMIN_TOKEN = "..."
 *
 * Usage:
 *   node scripts/license-admin.mjs create --product lifetime --count 3 [--max-devices 1] [--note "Shopier #123"] [--discord-id 123456789012345678]
 *   node scripts/license-admin.mjs list
 *   node scripts/license-admin.mjs assign --key NUVORAOS-XXXX-XXXX-XXXX --discord-id 123456789012345678
 *   node scripts/license-admin.mjs activations --key NUVORAOS-XXXX-XXXX-XXXX
 *   node scripts/license-admin.mjs reset --key NUVORAOS-XXXX-XXXX-XXXX
 *   node scripts/license-admin.mjs revoke --key NUVORAOS-XXXX-XXXX-XXXX
 *   node scripts/license-admin.mjs unrevoke --key NUVORAOS-XXXX-XXXX-XXXX
 */

const serverUrl = (process.env.NUVORAOS_SERVER_URL ?? "").trim().replace(/\/+$/, "");
const adminToken = (process.env.NUVORAOS_ADMIN_TOKEN ?? "").trim();

if (!serverUrl || !adminToken) {
  console.error("Set NUVORAOS_SERVER_URL and NUVORAOS_ADMIN_TOKEN first.");
  process.exit(1);
}

const [command, ...rest] = process.argv.slice(2);

function option(name, fallback = "") {
  const index = rest.indexOf(`--${name}`);
  if (index === -1) return fallback;
  return rest[index + 1] ?? fallback;
}

async function call(path, { method = "GET", body } = {}) {
  const response = await fetch(`${serverUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${adminToken}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  if (!response.ok) {
    console.error(`HTTP ${response.status}:`, typeof data === "string" ? data : data?.message ?? data);
    process.exit(1);
  }
  return data;
}

switch (command) {
  case "create": {
    const data = await call("/v1/admin/licenses", {
      method: "POST",
      body: {
        product: option("product", "lifetime"),
        count: Number(option("count", "1")),
        maxDevices: Number(option("max-devices", "1")),
        note: option("note", ""),
        discordId: option("discord-id", ""),
      },
    });
    for (const entry of data.created ?? []) console.log(`${entry.key}  (${entry.product})`);
    break;
  }
  case "list": {
    const data = await call("/v1/admin/licenses");
    for (const row of data.licenses ?? []) {
      const state = row.revoked ? "revoked" : "active";
      console.log(
        `${row.key_prefix}...  ${row.product.padEnd(12)} ${state.padEnd(8)} devices=${row.activations}/${row.max_devices}  ${row.note ?? ""}`
      );
    }
    break;
  }
  case "activations": {
    const data = await call(`/v1/admin/licenses/activations?key=${encodeURIComponent(option("key"))}`);
    console.log(`${data.key}... (${data.product})`);
    for (const row of data.activations ?? []) {
      console.log(
        `  ${row.id}  ${row.label ?? "unknown"}  created=${new Date(row.created_at).toISOString()}  seen=${new Date(row.last_seen).toISOString()}`
      );
    }
    break;
  }
  case "assign": {
    const key = option("key");
    if (!key) {
      console.error("--key is required");
      process.exit(1);
    }
    const data = await call("/v1/admin/licenses/assign", {
      method: "POST",
      body: { key, discordId: option("discord-id", "") },
    });
    console.log(JSON.stringify(data));
    break;
  }
  case "reset":
  case "revoke":
  case "unrevoke": {
    const key = option("key");
    if (!key) {
      console.error("--key is required");
      process.exit(1);
    }
    const data = await call(`/v1/admin/licenses/${command}`, { method: "POST", body: { key } });
    console.log(JSON.stringify(data));
    break;
  }
  default:
    console.error("Unknown command. Try: create, list, assign, activations, reset, revoke, unrevoke.");
    process.exit(1);
}
