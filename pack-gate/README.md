# Pack gate

The Worker that delivers paid theme and pet packs. Separate from the GPLv3 app:
the app never links it, never bundles it, and works without it.

Its job is one sentence long — **hand a pack file to someone only when Polar says
their licence key is good.** The pack files are never in this repository, so a
fork has nothing to unlock.

## What it holds

Two keys per pack in Workers KV:

| Key | Value |
| --- | --- |
| `meta/<pack>` | `{ benefit, name, version, sha256, size, updatedAt }` |
| `packs/<pack>` | the pack bytes |

The `benefit` is the Polar benefit id. A key that validates but belongs to a
different product gets `403 wrong_product`, so buying one theme does not open the
bundle and vice versa.

## Routes

| Route | Who | What |
| --- | --- | --- |
| `GET /health` | anyone | liveness |
| `POST /v1/download` | licence holder | `{ key, pack }` → the file |
| `HEAD /v1/download?pack=&key=` | licence holder | size and sha256, no body |
| `GET /v1/admin/packs` | admin | what is stored |
| `POST /v1/admin/upload?pack=&benefit=&name=&version=` | admin | store a pack |
| `DELETE /v1/admin/upload?pack=` | admin | remove a pack |

No route serves a file by path alone. There is no public bucket, no guessable URL
and no signed link that outlives the request, so a leaked link is a leaked link
for one download at most — and it still needs a working key.

The key travels in the POST body, never the URL, so it does not land in access
logs or a Referer header.

## Setup

```bash
npx wrangler kv namespace create PACKS     # already done, id is in wrangler.jsonc
npx wrangler secret put POLAR_ORG_ID       # the Polar organisation id
npx wrangler secret put ADMIN_TOKEN        # openssl rand -hex 32
npx wrangler deploy
```

## Publishing a pack

```bash
# 1. store it, pointing at the Polar benefit it belongs to
curl -X POST "https://nuvoraos-pack-gate.<subdomain>.workers.dev/v1/admin/upload?pack=nebula&benefit=<benefit-id>&name=Nebula&version=1" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  --data-binary @nebula-1.ktm

# 2. confirm
curl "https://nuvoraos-pack-gate.<subdomain>.workers.dev/v1/admin/packs" \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# 3. check the gate refuses a bad key
curl -X POST "https://nuvoraos-pack-gate.<subdomain>.workers.dev/v1/download" \
  -H "content-type: application/json" \
  -d '{"pack":"nebula","key":"NUVORAOS-0000-0000-0000"}'
```

## Limits worth knowing

- **20 MB per pack.** KV allows 25 MB per value; the Worker refuses anything
  larger with `413`.
- **One Polar call per key per minute, per isolate.** Workers run in many
  isolates, so this is a courtesy cache rather than a hard guarantee.
- **A working key is a working key.** Anyone who buys and shares their key can
  download, until they use up their Polar activations or you revoke it. The gate
  raises the cost of sharing; it does not make it impossible, and nothing running
  on someone else's machine could.
- **Deleting the Worker deletes nothing from Polar.** Removing the deployment
  leaves buyers with a dead download link, so keep it up for as long as packs are
  sold.
