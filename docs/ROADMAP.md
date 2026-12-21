# Distribution roadmap

Where NuvoraOS ships today, where else it can ship, and what the Microsoft Store
actually requires for a free listing with Polar licences.

Written after v1.10.15. Everything here was checked against Microsoft's current
documentation (late 2026) and against this repository; the places where a fact
still needs confirming in Partner Center are marked **verify**.

## TL;DR

- **Licences do not involve GitHub at all.** Keys are issued by Polar when an
  order completes and checked by `nuvoraos.exe` against `api.polar.sh`. GitHub only
  hosts the installer. No scopes, tokens or repository permissions are needed.
- **Microsoft Store is free to enter** and the listing itself can be free. The
  blockers are technical, not bureaucratic: a **code-signing certificate** is
  mandatory for EXE/MSI submissions, the installer must be **silent**, and the
  taskbar replacement is the one thing certification might object to.
- **The certificate is gated on visibility.** SignPath Foundation, the free
  option, rejected the first application for lack of stars and outside mentions.
  So the real next step is marketing, not packaging — see section 8.
- **The Store does not update EXE/MSI apps.** Existing users update through the
  app's own updater, which NuvoraOS already has. "A GitHub release also reaches
  Store users" therefore works by itself; the Store submission only decides what
  *new* customers download.
- Beyond GitHub the cheap wins are **winget** (already in the repo), **Scoop**
  (the portable zip is a perfect fit) and **itch.io**.

## 1. Licences have nothing to do with GitHub

| Step | Who does it | GitHub involved? |
| --- | --- | --- |
| Issue a key | Polar, when an order completes | no |
| Show the key | Polar customer portal | no |
| Activate a key | `nuvoraos.exe` → `https://api.polar.sh/v1/customer-portal/license-keys/activate` | no |
| Validate a key | same host, `.../validate` | no |
| Survive an outage | local cache in `src/store/entitlements.ts` | no |
| Deliver the app | GitHub Releases + `latest.json` | yes, already working |

The customer-portal endpoints are public (no API key), so the desktop app talks
to Polar directly. `src-tauri/src/commands.rs:5584` is the only place the URL is
built. Nothing about licensing changes when the app is installed from the Store.

The one thing that *is* tied to GitHub is the **updater signature**: the public
key is compiled into the binary and the private key signs every release. A Store
build must be built from the same source and signed with the same updater key,
otherwise its updates fail to verify. That is a build-time concern, not a
permission.

## 2. Where NuvoraOS stands today

| Piece | State |
| --- | --- |
| Windows installer | NSIS, `installMode: currentUser`, 40 languages, custom GUI installer (`NuvoraOS-Setup-<v>.exe`) |
| Windows portable | `nuvoraos-<v>-portable-windows-x64.zip` |
| Linux | AppImage (self-updating) + `.deb` |
| Auto-update | `tauri-plugin-updater`, GitHub `latest.json`, 24 h rollout gate |
| Code signing | **unsigned** — no Authenticode certificate yet (see `docs/SIGNING.md`) |
| winget | manifests for 1.10.7, 1.10.10, 1.10.12 in `packaging/winget` |
| Store | not submitted, no Partner Center account |
| Licence | Polar, 9 benefits, offline cache, `NuvoraOSGift24` discount |

## 3. Channel matrix

| Channel | Platform | Cost | One-off work | Per release | Audience | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| GitHub Releases | Win, Linux | free | done | automatic | existing + technical users | primary, keep |
| Microsoft Store | Windows | free | 2–3 weeks | 5 min or automated | mainstream Windows users | **do it** |
| winget | Windows | free | 1 PR | `bun run winget` + PR | devs, IT, power users | **do it now** |
| Scoop | Windows | free | ~2 h | 5 min | devs | **do it** |
| itch.io | Win, Linux | free | ~1 h | upload zip | themes/pets crowd | **do it** |
| Chocolatey | Windows | free (community repo) | ~3 h + moderation | 15 min | sysadmins | later |
| Flathub | Linux | free | 2–4 days + review | automatic | Linux desktop | later |
| Snap Store | Linux | free | ~1 day + classic review | 10 min | Ubuntu | later |
| AUR | Arch | free | ~2 h | 10 min | Arch users | later |
| PortableApps | Windows | free | ~1 h | 10 min | portable users | optional |
| AlternativeTo, Softpedia, MajorGeeks | web | free | ~1 h each | — | search traffic | optional |
| Homebrew Cask | macOS | free | n/a | — | — | no macOS build |
| Steam, Epic | — | $100 / invite | — | — | gamers | no |

Two things not worth doing: a **paid** Store listing (Microsoft commerce takes a
cut, needs tax/payout paperwork, and the Polar stack would be bypassed) and
republishing on game stores (NuvoraOS is not a game and the audience is not there).

## 4. Microsoft Store

### 4.1 What the Store is and is not

Confirmed from Microsoft's docs:

- Registration is **free** for both individual and company accounts, but only
  through <https://storedeveloper.microsoft.com>. Any other entry point still
  shows the legacy paid flow.
- Individual accounts verify with a government ID + selfie, usually minutes.
  Company accounts need a DUNS number or business documents, 2–5 working days.
- Traditional **EXE/MSI submissions are accepted**, not only MSIX.
- Certification takes **up to 3 business days**; once it passes the app appears
  in about 15 minutes.
- **The Store does not push updates to existing EXE/MSI users.** In Microsoft's
  words: *"The Store does not provide these updates automatically or manually to
  existing users. The Store allows existing users to install in-app updates
  through your app, if your installer supports it."*
- Win32 package versioning is not tracked by the Store; the version lives in the
  installer.
- The CLI (`msstore`) can publish updates for **free products only**, and only
  **after** the first submission has gone through Partner Center.

That last pair is the good news: because the Store leaves updates to the app,
NuvoraOS's existing updater stays on, and Store users get every GitHub release the
same day as everyone else.

### 4.2 Hard requirements for an EXE/MSI submission

Microsoft's package requirements, verbatim in substance:

1. **HTTPS, versioned, immutable download URL.** The binary behind it must not
   change after submission; a new build means a new URL.
   GitHub release asset URLs satisfy this — they are HTTPS, contain the version,
   and are immutable once uploaded. Never re-upload a release asset in place.
2. **Every PE file must be Authenticode-signed** with a certificate chaining to
   the Microsoft Trusted Root Program. Unsigned is rejected, not warned about.
3. **Silent install.** Starting the installer must show no UI. A UAC prompt is
   allowed; our per-user install does not even need one.
4. **Standalone installer**, not a web/downloader stub.
5. Clean uninstall with a normal ARP entry (NSIS already writes one).
6. Privacy policy URL, support URL, age-rating questionnaire, screenshots.

Requirement 2 is the current blocker: the installer is unsigned.

### 4.3 Signing

`docs/SIGNING.md` covers the mechanics. The economics are the problem, and the
first answer from SignPath Foundation already came back:

> Your project does not currently show enough signals for us to issue a
> Foundation certificate on our behalf. Foundation acceptance depends on public
> visibility: GitHub stars, forks, contributors, external articles, independent
> references or discussions (Reddit, Stack Overflow, YouTube) or corporate
> backing.

That is a **visibility** rejection, not a code-quality one, and it is the whole
story of this section: the certificate is gated on people knowing about NuvoraOS.

| Option | Cost | Eligible from Turkey? | Notes |
| --- | --- | --- | --- |
| SignPath Foundation | free | yes, but rejected | needs stars + outside mentions; reapply later |
| SignPath paid (Starter) | **$500/year** | yes | same platform, no visibility bar; overkill for one app |
| Azure Artifact Signing | ~$10/month | **no** | individual must be in US/CA; org list excludes TR |
| Certum open-source | cheap, token may cost | yes | **verify** current offer and price on certum.store |
| OV certificate | €200–400/year | yes | SmartScreen reputation builds slowly |
| EV certificate | €300–600/year | yes | reputation from day one |
| **MSIX through the Store** | free | yes | Microsoft signs Store packages; no certificate of our own |

Two of those are worth thinking about, and they pull in opposite directions.

**Certum (or any OV cert)** keeps the current architecture: NSIS installer, our
updater, GitHub releases, one purchase. It costs money every year.

**MSIX** is free and signed by Microsoft, but it changes everything else: MSIX
installs are updated by the Store, not by `tauri-plugin-updater`, so the "GitHub
release reaches Store users" property that the EXE path gives for free has to be
rebuilt as a Store submission per release. MSIX also needs a full-trust
(`runFullTrust`) desktop-bridge package, which Tauri does not produce out of the
box. More work, less money.

Recommendation: **do not buy anything yet.** Run the visibility plan in section
8 first. If it works, SignPath Foundation is free and the EXE path stays. If it
does not, Certum is the cheap fallback and MSIX is the free-but-fiddly one.

The order of operations matters and is documented in `docs/SIGNING.md`: sign the
binaries **before** regenerating `*.sig`, or every installed copy fails to update.

### 4.4 The silent installer

`NuvoraOS-Setup-<v>.exe` is a GUI installer (a Tauri app of its own) and can never be
the Store package. `NuvoraOS_<v>_x64-setup.exe` is NSIS: it accepts `/S`, but run
with no arguments it shows the wizard, which requirement 3 forbids.

Plan: build a **third** Windows artifact for the Store only.

- copy Tauri's NSIS template into `installer/store.nsi` and set
  `SilentInstall silent` at the top;
- add `src-tauri/tauri.store.conf.json` (a merge patch, like
  `tauri.linux.conf.json`) that points `bundle.windows.nsis.template` at it and
  renames the output;
- build it in `release.yml` with
  `bunx tauri build --config src-tauri/tauri.store.conf.json`;
- the URL submitted to the Store is
  `https://github.com/botnyro-afk/NuvoraOS/releases/download/v<version>/NuvoraOS-Store-<version>.exe`.

The updater keeps using the normal NSIS installer, which is already silent when
given `/S`. No change there.

### 4.5 The taskbar question

This is the only part that is genuinely uncertain. NuvoraOS hides the Windows
taskbar and registers itself with `SHAppBarMessage`, i.e. it replaces a shell
component rather than decorating it. The Store policies do not forbid shell
utilities, and similar tools exist in the Store, but certification does run the
app and could flag it. **verify** against the current policy text before
submitting.

Cheapest path, in order:

1. **Submit as-is first.** It costs one certification cycle (≤3 days) to find
   out, and a rejection is not a ban — it comes with a reason.
2. If rejected, ship a **Store build** behind a flag:
   `NUVORAOS_STORE=1` at compile time → the dock runs as an ordinary always-on-top
   window, `set_taskbar_visibility` and the appbar registration are compiled out,
   and the settings page says the taskbar replacement is not available in the
   Store version. Everything else — themes, pets, calendar, AI agents — is
   unaffected.
3. Only if both fail: drop the Store as a channel. Nothing else in this
   document depends on it.

One detail worth fixing regardless: if the dock hides the taskbar on first run
without asking, add an explicit first-run confirmation. It reads better to a
reviewer and it is the right behaviour for a shell replacement.

### 4.6 Payments are allowed

Store policy 10.8.1, current text:

> Non-game products made available on PC devices may either use a secure
> third-party purchase API or the Microsoft Store in-product purchase API for
> in-app purchases of digital items or services that are consumed or used within
> the product.

NuvoraOS is a non-game PC product, and Polar (via Stripe) is a secure third-party
purchase API. So:

- the Store listing is **free**;
- themes and pets are still sold on Polar at the current prices;
- Microsoft takes no commission and there are no payout/tax forms;
- `src/store/entitlements.ts` and the Polar benefits stay exactly as they are.

Do not build a bare "Buy" button that silently opens a browser: policy 10.8.2
wants the commerce provider identified at the point of payment. Polar's checkout
page does that itself, so linking straight to it is fine.

### 4.7 First submission (manual, one afternoon)

1. Reserve the name `NuvoraOS` in Partner Center. **verify** that it is free — the
   AWS IDE uses the same display name, and name reservations are global.
2. Fill Properties: category (Personalisation or Utilities), privacy policy URL,
   support URL, system requirements.
3. Age rating questionnaire. Mention in the description that "Blood" and "Venom"
   are cosmetic themes, so the names are not read as content.
4. Screenshots (1920×1080 or 1366×768), store logo, description in EN + TR.
5. Packages: the signed, silent, versioned installer URL from 4.4.
6. Submit. Certification ≤3 business days.

The privacy policy needs a public URL. The simplest is GitHub Pages on this
repository (`PRIVACY.md` rendered), or a page on the project site if one exists.

### 4.8 Updates after launch

```
git tag v1.11.0
   └─ release.yml
        ├─ build + sign + publish GitHub release   → every existing user
        │                                            (Store users included,
        │                                             through the app updater)
        └─ msstore submission update               → new Store customers
             (new versioned installer URL)            (1–3 days later, fine)
```

Because the Store only decides what new customers download, the Store step is
**not** time-critical. It can run automatically from `release.yml` or manually
once a month; users are already up to date either way.

Worth one manual check on the first Store install: that the app's own updater can
replace a copy the Store installed. The NSIS installer is per-user and writes to
`%LocalAppData%\NuvoraOS`, which the Store does not lock or redirect for MSI/EXE
apps, so it should — but relying on it without testing it once would be a bad
trade.

Automating it needs an Entra ID tenant linked to Partner Center, an app
registration with the Partner Center API permission, and the seller/tenant/client
credentials as repository secrets. `microsoft-store-apppublisher` only installs
the CLI; the work is done by `msstore` itself, which for MSI/EXE takes the
submission JSON, replaces the installer URL and publishes:

```yaml
  store:
    needs: release
    if: startsWith(github.ref, 'refs/tags/v')
    runs-on: windows-latest
    steps:
      - uses: microsoft/microsoft-store-apppublisher@v1.4
      - run: >
          msstore reconfigure
          --tenantId ${{ secrets.PARTNER_CENTER_TENANT_ID }}
          --sellerId ${{ secrets.PARTNER_CENTER_SELLER_ID }}
          --clientId ${{ secrets.PARTNER_CENTER_CLIENT_ID }}
          --clientSecret ${{ secrets.PARTNER_CENTER_CLIENT_SECRET }}
      - shell: pwsh
        run: |
          $version = "${{ github.ref_name }}".TrimStart("v")
          $url = "https://github.com/botnyro-afk/NuvoraOS/releases/download/${{ github.ref_name }}/NuvoraOS-Store-$version.exe"
          $pkg = msstore submission get ${{ vars.STORE_PRODUCT_ID }} | ConvertFrom-Json
          # The installer URL is one field of $pkg. Run `submission get` once by hand,
          # set it here, then push the whole JSON back:
          #   $pkg.<path to installer url> = $url
          $json = $pkg | ConvertTo-Json -Depth 32
          msstore submission update ${{ vars.STORE_PRODUCT_ID }} $json
          msstore submission publish ${{ vars.STORE_PRODUCT_ID }}
```

**verify** the JSON field that carries the installer URL (`submission get` on a
real MSI/EXE product prints it) and keep the CLI on a pinned version: it is
still in preview and flags have changed between releases.

### 4.9 Timeline

The right-hand column is the honest answer to "how long": the Store itself is
fast, and the certificate is the thing that is not.

| When | What | Blocking? |
| --- | --- | --- |
| Now | Partner Center account, privacy URL, Store build (silent installer) | no |
| Now | winget / Scoop / itch.io, visibility plan (section 8) | no |
| — | Certificate: SignPath free after enough visibility, or Certum/OV for money | **yes** |
| +2 days | Sign, test the signed installer, smoke test | no |
| +2 days | First submission in Partner Center | no |
| +3 days | Certification | **yes** |

Once the certificate exists, the Store is about a week of calendar time. Until
then, everything above the certificate line is still worth doing, because none
of it needs a signature.

## 5. The other channels

### winget — do this release

The manifests and the script already exist (`packaging/winget/README.md`).
For 1.10.15:

```powershell
bun run winget
winget validate --manifest packaging/winget/manifests/f/botnyro-afk/NuvoraOS/1.10.15
```

then copy the folder into a fork of `microsoft/winget-pkgs` and open the PR.
After the first merge, `vedantmgoyal2009/winget-releaser` can open that PR
automatically from `release.yml` on every tag.

### Scoop — the easiest win

Scoop is built for exactly the artifact we already publish: a portable zip.
Create a bucket repository (`fruyorsan/scoop-nuvoraos`) with:

```json
{
  "version": "1.10.15",
  "url": "https://github.com/botnyro-afk/NuvoraOS/releases/download/v1.10.15/nuvoraos-1.10.15-portable-windows-x64.zip",
  "hash": "<sha256>",
  "bin": "nuvoraos.exe",
  "shortcuts": [["nuvoraos.exe", "NuvoraOS"]]
}
```

Users then run `scoop bucket add nuvoraos https://github.com/fruyorsan/scoop-nuvoraos`
and `scoop install nuvoraos`. Updating the manifest is a two-line edit per release.

### itch.io

Free hosting, no review, and the audience (themes, pets, desktop toys) overlaps
with NuvoraOS's. Upload the portable zip as a Windows build and the AppImage as a
Linux build, price it as "free / pay what you want" and keep the real sales on
Polar. The release workflow already produces both files.

### Chocolatey

A `.nupkg` wrapping the NSIS installer with
`chocolateyInstall.ps1` running it with `/S`. Free, but the community repository
is moderated and can take days to weeks. Worth doing after the Store, when the
installer is signed — an unsigned package tends to attract moderation questions.

### Flathub

The biggest Linux store, but the most work: a Flatpak manifest that builds from
source in Flathub's sandbox, plus review. Hiding the panel is the awkward part:
under X11 a sandboxed app can only do it with X11 access, and under Wayland no
app can do it at all, so the Flatpak build would be a dock without the taskbar
replacement. Budget 2–4 days and expect review comments.

### Snap

Straightforward packaging, but the taskbar work almost certainly needs
`confinement: classic`, and classic confinement is manually reviewed by Canonical
(weeks, and not always granted for desktop toys). Lower priority than Flathub.

### AUR

A `PKGBUILD` that installs the AppImage (or builds from source) plus a
`.desktop` file. No review, high credibility with Arch users, ~2 hours.

### Direct download page

**Done.** <https://botnyro-afk.github.io/NuvoraOS/> — one page, two buttons. It is
`docs/index.html` (English and Turkish, a language toggle) served by GitHub Pages
through `.github/workflows/pages.yml`. The buttons ask the GitHub API for the
newest release and point at the exact asset, so a release needs no site edit; if
the request fails they fall back to `releases/latest`. This is the URL to use in
bios, READMEs, the Store listing's support field and the SignPath form's
homepage field.

The screenshots live in `docs/screenshots/` and are shared with the README; when
one is replaced, both pages update.

## 6. Order of work

1. ~~The download site~~ — done, <https://botnyro-afk.github.io/NuvoraOS/>.
2. **Visibility next** (section 8). It gates the free certificate, and the free
   certificate gates the Store. Nothing in this document is more urgent, and the
   site exists so a post has somewhere to send people.
3. winget PR for 1.10.15, Scoop bucket, itch.io page — none of them needs a
   signature, all of them produce the traffic that the reapplication needs.
4. Store build in the repo (`installer/store.nsi`, `tauri.store.conf.json`,
   release job) — ready and unshipped, waiting for the certificate.
5. Partner Center account, name reservation, privacy policy URL.
6. Reapply to SignPath Foundation once the numbers in section 8 are met; if the
   answer is still no, buy a Certum/OV certificate instead.
7. Sign, submit, certify.
8. `msstore` automation once the app is live.
9. Flathub / Snap / AUR afterwards, Linux first where the effort is lowest.

## 7. Open questions

- **Is the display name `NuvoraOS` available in the Store?** The AWS IDE uses it.
  If not, `NuvoraOS Dock` or `NuvoraOS Themes` works, but it should be decided before
  the listing copy is written.
- **Does certification accept a taskbar replacement?** Only a submission
  answers this; the fallback in 4.5 is cheap to build but should not be built
  before it is needed.
- **Individual or company account?** Individual is free and instant but
  publishes under a personal name; company needs DUNS and shows the business
  name as publisher, which looks better for a paid product.
- **Certum's current open-source offer.** The old product page is gone; check
  certum.store before assuming a price.

## 8. Visibility, which is the actual bottleneck

SignPath Foundation rejected the first application for lack of public signals.
That single fact reorders the whole roadmap, so the target has to be concrete.

Where NuvoraOS stands (checked before writing this):

| Signal | Now | Enough for a reappearance? |
| --- | --- | --- |
| GitHub stars | 12 | no |
| Forks | 0 | no |
| Release downloads | 2,119 (1,150 for v1.10.7 alone) | downloads are fine |
| External articles / videos | 0 | **no — this is the gap** |
| Reddit / HN / Stack Overflow mentions | 0 | **no — this is the gap** |

Stars are a proxy; **independent mentions are what the rejection actually
names.** The realistic target before reapplying:

- 2–3 external mentions that NuvoraOS did not write itself: a subreddit post with
  real discussion, a YouTube clip, a Turkish tech blog or newsletter
- 50+ stars, 3+ forks
- one visible issue or PR from someone who is not the maintainer

Ordered by effort per unit of signal:

1. **r/Windows11 and r/desktop post.** Screenshots are already in
   `docs/screenshots`; the README's opening paragraph is the copy. One post, one
   day, and it either lands or it does not. This is the highest-variance item on
   the list and should go first.
2. **A 15–30 second vertical clip.** It already exists for the outreach in
   `docs/outreach-log.md`; post it on the same day as the Reddit thread, from the
   project's own account, so the thread has motion in it.
3. **Turkish tech communities**, where the language is an advantage rather than
   a barrier: r/Turkey, Ekşi Sözlük, a Donanım Haber thread. Lower reach, much
   higher reply rate than cold DMs.
4. **winget and Scoop listings.** A package in a package manager is an
   independent reference: someone else's index links to NuvoraOS.
5. **itch.io page.** A second independent listing, and a different audience.
6. **The outreach in `docs/launch-copy.md`**, but only after there is something
   to point at. Cold DMs with no coverage behind them got 0 replies out of 11
   and are the slowest signal per hour spent.

What not to do: buying stars, star-exchange threads, or a paid "featured on"
post. SignPath reads the repository, and a spike of empty accounts is worse than
12 honest ones.

Reapply when two of the three targets above are met, and say in the form what
changed since the first attempt — the same application twice with no new signals
gets the same answer.
