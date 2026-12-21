# NuvoraOS server (pack gate + licences)

The Worker that runs the paid side of NuvoraOS. Separate from the GPLv3 app: the
app never links it, never bundles it, and works without it.

Two jobs:

1. **Licences** - stores licence keys (hashed), device activations and limits in
   D1. Keys are sold outside the app (Shopier) and created by hand through the
   admin routes.
2. **Pack delivery** - hands a theme or pet pack to someone only when their
   licence covers that pack. The pack files are never in this repository, so a
   fork has nothing to unlock.

## What it holds

Workers KV, two keys per pack:

| Key | Value |
| --- | --- |
| `meta/<pack>` | `{ product, name, version, sha256, size, updatedAt }` |
| `packs/<pack>` | the pack bytes |

`product` is `lifetime`, `pets` or a theme id (`venom`, `sakura`, ...). A
`lifetime` key covers every pack; any other key only covers its own product, so
buying one theme does not open the bundle and vice versa.

D1 (`schema.sql`):

| Table | What |
| --- | --- |
| `licenses` | `key_hash` (SHA-256), `product`, `max_devices`, `revoked`, `expires_at` |
| `activations` | one row per device that activated a licence |

The plain key is never stored, only its hash and a short prefix for support.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `GET /health` | anyone | liveness |
| `POST /v1/license/activate` | key holder | `{ key, deviceId, label }` → activation |
| `POST /v1/license/validate` | key holder | `{ key, activationId, deviceId }` |
| `POST /v1/license/deactivate` | key holder | `{ key, activationId, deviceId }` frees the slot |
| `POST /v1/download` | licence holder | `{ key, pack }` → the file |
| `HEAD /v1/download?pack=&key=` | licence holder | size and sha256, no body |
| `GET /v1/admin/packs` | admin | what is stored |
| `POST /v1/admin/upload?pack=&product=&name=&version=` | admin | store a pack |
| `DELETE /v1/admin/upload?pack=` | admin | remove a pack |
| `GET /v1/admin/licenses` | admin | list licences |
| `POST /v1/admin/licenses` | admin | `{ product, count, maxDevices, note }` → keys |
| `POST /v1/admin/licenses/revoke` | admin | `{ key }` |
| `POST /v1/admin/licenses/unrevoke` | admin | `{ key }` |
| `POST /v1/admin/licenses/reset` | admin | `{ key }` drop all activations |
| `GET /v1/admin/licenses/activations?key=` | admin | devices on a licence |

No route serves a file by path alone. There is no public bucket, no guessable URL
and no signed link that outlives the request, so a leaked link is a leaked link
for one download at most - and it still needs a working key.

The key travels in the POST body, never the URL, so it does not land in access
logs or a Referer header.

## Setup

```bash
npx wrangler login                          # or CLOUDFLARE_API_TOKEN in the env
npx wrangler kv namespace create PACKS       # put the id in wrangler.jsonc
npx wrangler d1 create nuvoraos-licenses     # put the id in wrangler.jsonc
npx wrangler d1 execute nuvoraos-licenses --remote --file=./schema.sql
npx wrangler secret put ADMIN_TOKEN          # long random string, e.g. openssl rand -hex 32
npx wrangler deploy
```

The deployed URL (for example
`https://nuvoraos-server.<subdomain>.workers.dev`) is the app's server URL:
put it in `DEFAULT_PACK_SERVER_URL` in `src/store/catalog.ts` (or override it
in the app with the `nuvoraos-pack-server-url` localStorage key).

## Creating a licence after a sale

The easiest way is the local admin panel:

```bash
npm run license:ui     # then open http://127.0.0.1:8848
```

It binds to this machine only, and the admin token never reaches the browser.

With `NUVORAOS_SERVER_URL` and `NUVORAOS_ADMIN_TOKEN` in the environment, the
CLI does the same thing:

```bash
node scripts/license-admin.mjs create --product lifetime --count 1 --note "Shopier #12345"
node scripts/license-admin.mjs list
node scripts/license-admin.mjs activations --key NUVORAOS-XXXX-XXXX-XXXX
node scripts/license-admin.mjs reset --key NUVORAOS-XXXX-XXXX-XXXX   # format / new PC
node scripts/license-admin.mjs revoke --key NUVORAOS-XXXX-XXXX-XXXX  # refund
```

## Publishing a pack

```bash
# 1. store it, pointing at the product it belongs to
curl -X POST "https://nuvoraos-server.<subdomain>.workers.dev/v1/admin/upload?pack=nebula&product=lifetime&name=Nebula&version=1" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  --data-binary @nebula-1.ktm

# 2. confirm
curl "https://nuvoraos-server.<subdomain>.workers.dev/v1/admin/packs" \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# 3. check the gate refuses a bad key
curl -X POST "https://nuvoraos-server.<subdomain>.workers.dev/v1/download" \
  -H "content-type: application/json" \
  -d '{"pack":"nebula","key":"NUVORAOS-0000-0000-0000"}'
```

## Limits worth knowing

- **20 MB per pack.** KV allows 25 MB per value; the Worker refuses anything
  larger with `413`.
- **A working key is a working key.** Anyone who buys and shares their key can
  activate and download, until they use up the device limit or you revoke it.
  The gate raises the cost of sharing; it does not make it impossible, and
  nothing running on someone else's machine could.
- **Deleting the Worker deletes nothing from D1 automatically.** Keep both the
  deployment and the database for as long as licences are sold.
