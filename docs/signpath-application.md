# SignPath Foundation application

Everything needed to apply for the free code-signing subscription at
<https://signpath.org/apply>, plus what to do once it is approved. The technical
steps live in [SIGNING.md](SIGNING.md); this file is the paperwork.

Apply **before** the README or the release notes claim that NuvoraOS is signed. The
Foundation requires the download page to state that the project uses them for code
signing, and the honest order is: approval, signing step in CI, first signed build,
then the wording switches to "signed".

## Form fields

| Field | Value |
| --- | --- |
| Project name | `NuvoraOS` |
| Homepage URL * | `https://github.com/botnyro-afk/NuvoraOS` |
| Download URL | `https://github.com/botnyro-afk/NuvoraOS/releases` |
| Privacy Policy URL | `https://github.com/botnyro-afk/NuvoraOS/blob/main/PRIVACY.md` |
| Wikipedia URL | leave empty |
| Tagline * | `A Windows desktop shell: a dynamic-island notch, a dock, seasonal themes, AI in the notch, and a game layer that steps aside.` |
| Category * | `Other` — the list has no desktop/shell category (Accessibility, Audio, Developer tools, Educational, Gaming, Graphics, Productivity, Science, Other). |
| Maintainer Type | `Individual` |
| Build System * | `GitHub Actions` |
| First Name / Last Name * | the name for the SignPath account, e.g. `Furkan` / `Akkose` |
| Email * | `furknn.jpg@gmail.com` — the address in `COMMERCIAL.md`. **Not** `fruyorsan@users.noreply.github.com`: commit addresses are a privacy alias, not a mailbox, and the approval mail has to arrive somewhere. |
| Company Name | leave empty — the project is maintained by one person, not a company. |
| Primary Discovery Channel * | answer honestly. The options are roughly: search engine, AI assistant, GitHub repository, Reddit, blog article, conference, other. If it was another project's release notes or README that mentioned SignPath, that is "GitHub repository". |
| Please specify the exact source | the query you used, the project you saw it in, or the URL. Optional, but a specific answer reads better than none. |

## Description

> NuvoraOS is a desktop shell for Windows 10 and 11. It replaces the taskbar with two
> pieces of furniture: a dynamic-island style notch that holds music, system
> controls, a calendar, notes and a file shelf, and a dock that mirrors the apps
> the user actually runs. It is themed rather than skinned: four surface styles
> and four seasonal effects that can follow the calendar, with the accent colour,
> opacity and mascot under the user's control. AI lives in the notch — Claude,
> ChatGPT and Gemini answer there, and a coding agent running in a terminal can
> report its state to the notch, so the user sees when it needs input. A
> performance layer steps aside at the OS level when a fullscreen game starts, so
> the game keeps its direct-to-screen flip. GPLv3, no telemetry, no account, no
> paid tier. Also on Linux.

## Reputation

> First release 7 November 2026: 15 releases in 19 days on a weekly cadence, all
> built and published by GitHub Actions. GitHub's release counters show 975 asset
> downloads in that period, including 492 Windows installers and portable builds
> and 29 Linux packages; the updater manifest alone is fetched over 400 times,
> which is installed copies checking for updates. The repository has 10 stars and
> 3 open issues from users. NuvoraOS is distributed directly through GitHub releases
> and has no press coverage yet.

Reputation is the weakest field on the form: the project is three weeks old. The
numbers above are the real ones, and they are the honest best case — do not inflate
them. If the application is rejected, the reply usually says why, and the same form
can be sent again once winget and a few thousand installs exist.

## Build system

> GitHub Actions. `.github/workflows/release.yml` builds the Windows NSIS installer
> and the Linux AppImage and `.deb` with `tauri build`, then publishes them to the
> GitHub release for the tag. Windows artifacts are unsigned today; the AppImage
> and `.deb` carry a Tauri updater signature (minisign), which is a different thing
> and does not affect SmartScreen.

## What needs signing, and why

> The Windows artifacts: `NuvoraOS_<version>_x64-setup.exe` (the NSIS installer) and
> the `NuvoraOS.exe` it contains. Without Authenticode, Windows SmartScreen shows
> "unknown publisher" on every install, and a program that replaces the taskbar is
> exactly the kind of software users are told to be suspicious of, so the warning
> costs real installs. Linux builds do not need signing.

## Anything else we should know

> The project is a fork-friendly GPLv3 codebase; part of the Windows shell
> integration is adapted from two other GPLv3 projects (Bloom and Nectar), and
> their notices are kept in `NOTICE.md`. There is no proprietary version: every
> feature ships in the GPLv3 build, and there is no paid tier.

## If they ask about the commercial licence in `COMMERCIAL.md`

> A commercial licence is **not** available. `COMMERCIAL.md` says so plainly: the
> codebase still contains Bloom-derived work whose author declined proprietary
> licensing, and the Nectar code needs a signed agreement that does not exist.
> No commercial, OEM or white-label licence has ever been sold. The only paid
> items are the separately licensed theme and pet packs, which are not part of the
> GPLv3 build.

## Before submitting

The Download URL has to be a page that says the project uses the SignPath
Foundation for code signing. Two places carry that sentence: the "Code signing"
paragraph in `README.md` (the homepage) and the footer the release workflow appends
to every release note (the releases page). Both say that signing is still being set
up, which is true until the first signed build ships.

Push those two changes before submitting: the reviewer reads the live pages, not the
local files.

## After approval

1. In the SignPath dashboard create a project for the repository, a signing policy
   (`release-signing`) and artifact configurations for `NuvoraOS.exe` and
   `*-setup.exe`.
2. Add `SIGNPATH_API_TOKEN` as a repository secret, and the organization/project/
   policy/artifact IDs as secrets or variables.
3. Add the signing step to `.github/workflows/release.yml` before `tauri-action`
   publishes, following the order in [SIGNING.md](SIGNING.md): build, sign,
   regenerate the updater `.sig`, then publish. Signing after the `.sig` was
   generated breaks every installed copy with `signature verification failed`.
4. Verify the first signed build:

   ```powershell
   Get-AuthenticodeSignature .\NuvoraOS_<version>_x64-setup.exe | Format-List Status, SignerCertificate
   ```

   `Status` must be `Valid`.
5. Only then change the claim in two places:
   - the "Code signing" paragraph in `README.md`
   - the `SIGNING=` line in `.github/workflows/release.yml`, which currently says
     that signing is being set up
6. Update the antivirus section of `README.md` and the VirusTotal block, as noted
   at the end of [SIGNING.md](SIGNING.md).

## Result: declined, 28 November 2026

The Foundation declined the application. The reply said the program is meant for
projects that already have a level of public trust and visibility, and that it
looks for community adoption (stars, forks, contributors), external articles,
independent references or discussion (Reddit, Stack Overflow, YouTube) and
corporate backing. NuvoraOS had none of those at three weeks old, so the application
was declined on visibility, not on quality — the reply says so explicitly and
invites another application once the project is better known.

The rejection is also the clearest specification of what to build next, because
it lists the signals that count. Reapply when most of these are true:

| Signal | Target | Where it comes from |
| --- | --- | --- |
| Stars | 150+ | a launch post that lands, not a slow trickle |
| Forks | 10+ | people running their own builds |
| Outside contributors | 3+ merged PRs from other accounts | good-first-issue labels, the AI agent docs |
| External writing | 2+ independent articles or videos | a press kit in `PRESS.md` makes this cheap |
| Discussion | a Reddit or HN thread with real comments | r/desktopmods, Show HN |
| Distribution | `winget install fruyorsan.NuvoraOS` works | the open winget PR |
| Install base | 2,000+ Windows downloads | follows from the above |

Do not reapply on a schedule; reapply when the table is mostly filled. A second
rejection with the same numbers wastes the strongest argument available, which is
that the project grew after being told what it lacked.

## Alternative: buy a certificate

The paid SignPath subscription is sold through a demo call and is priced for
companies, so it is not an option here. The cheaper route is a code-signing
certificate bought directly:

- **Certum Open Source Code Signing**, about €69 including the card and reader.
  The certificate is issued to a natural person with the `Open Source Developer`
  prefix, is trusted by SmartScreen, and removes the "unknown publisher" prompt.
  It lives on a hardware card, so signing happens on the maintainer's machine
  rather than in GitHub Actions, and the SmartScreen reputation starts from zero
  on a new certificate — the warning fades with downloads, it does not vanish on
  day one.
- **Azure Trusted Signing** is cheaper still but requires a verifiable business
  history, which an individual maintainer does not have.

Neither route is required to keep shipping. Unsigned builds cost conversions, not
users: the download page says plainly that the installers are unsigned and links
the checksums, which is the honest version of the same trade-off.
