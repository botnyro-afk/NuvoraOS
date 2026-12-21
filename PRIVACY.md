# Privacy policy

NuvoraOS has no telemetry. There is no analytics service, no crash reporter, no
account, no advertising identifier and no "phone home" call. The only service the
project runs is a small licence server on Cloudflare Workers, and the source code
is public so every claim here can be checked.

This page describes the only network requests the app can make, and what stays on
your machine.

Last updated: 20 December 2026.

## What stays on your machine

Everything under the app's configuration directory, which is
`%APPDATA%\com.fruyorsan.nuvoraos` on Windows and
`~/.config/com.fruyorsan.nuvoraos` on Linux:

- `settings.json` — your preferences, including **API keys you entered yourself**.
  Keys are stored in this file in plain text, so treat the file like any other
  credential file.
- `pinned_apps.json`, `custom_icons/` — your dock.
- The calendar cache, notes, the shelf's temporary files, downloaded `.nuvoraospack`
  theme packs (`packs/`) and the log.
- Any **licence record** you activate in the store is stored in the **OS keychain**
  (Windows Credential Manager on Windows, Secret Service on Linux), with a local
  fallback file (`licenses.json` in the configuration directory) used only if the
  OS keychain is unavailable. It is sent only to the NuvoraOS licence server (to
  validate or deactivate the key) and to the same server for the packs your key
  covers.

Interface fonts (`Inter`, `Plus Jakarta Sans` and `Playfair Display`) are bundled
locally with the app; no external font CDN is contacted.

Uninstalling NuvoraOS does not send anything anywhere. Delete the directory (and any
keychain entry for `com.fruyorsan.nuvoraos.licenses`) and the data is gone.

## Payments and licence keys

Themes and pets are sold through **Shopier** (<https://www.shopier.com>), which
processes the payment. NuvoraOS never sees your card: the purchase happens on
Shopier's checkout page in your browser.

- Purchases are made on our Shopier page; the in-app buy buttons are currently disabled.
- When you paste a licence key into the store (or when NuvoraOS refreshes a saved key),
  NuvoraOS contacts the NuvoraOS licence server
  (`nuvoraos-server.botnyro.workers.dev` on Cloudflare Workers) with: the licence
  key, a non-reversible hashed device label (`Desktop-<8-hex-hash> · <os>`), and a
  non-reversible hashed device identifier (`FNV-1a` hash of your computer name,
  username and OS) used solely to enforce the per-device activation limit. No
  plaintext hostname, username, email or name is sent.
- To download external `.nuvoraospack` theme and pet bundles covered by your key,
  NuvoraOS sends your licence key and activation id to the same NuvoraOS licence
  server, which checks them against its licence database and returns the entitled
  pack files without storing personal data.
- Shopier handles the payment details, invoices and any refund requests under its
  own buyer terms and privacy policy.

Nothing about a purchase is reported back automatically: no order id, email or
name is ever stored by NuvoraOS.

## Network requests NuvoraOS can make

Each one happens only because of a feature you turned on or an action you took.

| When | Where | What is sent |
| --- | --- | --- |
| You ask the notch or pet AI a question | `api.anthropic.com`, `api.openai.com`, `generativelanguage.googleapis.com`, `openrouter.ai`, `api.groq.com`, `api.deepseek.com`, `api.mistral.ai` or `www.codebuff.com`, whichever provider you selected | Your prompt, any images you attached, the conversation context and **your own API key** |
| You open Synced Lyrics in the music panel | `lrclib.net` | The currently playing track title, artist, album and duration |
| Weather is on | `api.open-meteo.com` | An approximate location (coordinates) |
| The Air Quality widget is placed on a side | `air-quality-api.open-meteo.com` | An approximate location (coordinates) |
| Weather is on and you have not set a city | `get.geojs.io` or `ipwho.is` | Your IP address, to estimate a city. Only used to fill in the location |
| You search a city for weather or a second clock | `geocoding-api.open-meteo.com` | The text you typed |
| You add a calendar | The ICS or CalDAV address **you** supplied (Google, iCloud, Outlook, Proton, Nextcloud, your own server) | A standard calendar request, with your credentials if you set an account |
| You activate, refresh or deactivate a licence key | `nuvoraos-server.botnyro.workers.dev` (Cloudflare Workers) | The licence key you typed, a hashed device label (`Desktop-<hash> · <os>`) and a non-reversible hashed device identifier |
| You download entitled `.nuvoraospack` theme/pet packs | `nuvoraos-server.botnyro.workers.dev` (Cloudflare Workers) | Your licence key and activation id |
| You open Settings › Store | `botnyro-afk.github.io` | A request for the public price list (`prices.json`). No identifier is attached, and the answer is cached for a day |
| NuvoraOS checks for or downloads updates | `api.github.com`, `github.com` | A request for the public release list or release asset. No identifier is attached |

Nothing else is contacted. There is no background upload, no usage statistics and
no diagnostic submission: **Settings › About › Copy Diagnostics** puts a report on
your clipboard and lets you paste it into a bug report yourself, if you choose to.

## Third parties

Third-party services you configure are governed by their own policies: Anthropic,
OpenAI, Google, OpenRouter, Groq, DeepSeek, Mistral, Codebuff, LRCLIB, Open-Meteo,
your calendar provider, Cloudflare, Shopier and GitHub. NuvoraOS only talks to them on
your behalf or for the features described above.

The **Claude Code CLI** option is different: NuvoraOS runs the `claude` command that is
already installed and logged in on your machine, and that program's own terms and
privacy policy apply.

## Data controller and your rights (KVKK / GDPR)

- **Data controller (for app/support emails and licence validation initiated by the app):** Furkan Taha Akkose (`NuvoraOStaskbar@outlook.com`).
- **Independent data controller (for checkout, billing, invoices and tax):** Shopier (<https://www.shopier.com>), under its own privacy policy.

NuvoraOS itself does not maintain user accounts or a personal-data database. For any
support email you send, or under **Turkish KVKK (Law No. 6698, Art. 11)** and **EU
GDPR (Arts. 15–22)**, you may request access, correction, deletion, objection or
information about your personal data by emailing **NuvoraOStaskbar@outlook.com**. For
payment, billing or invoice records, please contact Shopier directly through its
site or privacy policy.

## Children

NuvoraOS is a desktop customisation tool with no user accounts and no data collection.
It is not directed at children and it does not knowingly receive personal data
from anyone, because it collects none.

## Changes

This policy is part of the repository, so every change is visible in the commit
history of `PRIVACY.md`.

## Contact

Questions or a correction: open an issue at
<https://github.com/botnyro-afk/NuvoraOS/issues> or email **NuvoraOStaskbar@outlook.com**.
