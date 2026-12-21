# Launch copy

Paste-ready text for reaching people outside Turkey. Nothing here is clever for
its own sake: every block is short, specific and ends with one action.

Rules that matter more than the wording:

- One link per message, and never in the first message of a cold DM.
- Personalise the first line every time. A message that could have been sent to
  anyone reads as spam and gets reported as spam.
- 10–15 DMs a day from one account, not 100. The limit is the ban threshold.
- Comment on a post before DMing the account. A real comment first, the DM the
  next day.
- Send the 15-second clip, not a wall of text. People share what is already made.

## Cold DM, English

The one that works best is the one that sounds like a person, not a launch. Three
things make the difference: a first line that could only have been sent to that
account, a reason the thing exists (a small frustration, not a feature list), and
no ask beyond a reply. Nothing about growth, reach or collaboration.

> hey — your Windows 11 redesign reels are genuinely good; they are the reason i
> follow you.
>
> a few weeks ago my taskbar was eating frames in games, so i built a replacement.
> it became a free open-source Windows shell: notch + dock instead of the taskbar,
> twelve seasonal themes, AI in the notch, and it steps aside when a game goes
> fullscreen. no telemetry, no account, no subscription.
>
> i am not asking you to sell anything. i made a 28-second vertical clip and
> thought you would enjoy it — use it, cut it, or ignore it, all fine.
>
> github.com/botnyro-afk/NuvoraOS
>
> if it is useful, say the word and i will send the file. either way, thanks for
> the desktop content — it is what made me want to build this.

Why this shape and not the shorter one: the shorter version reads like a press
release. "i am not asking you to sell anything" is the sentence that earns the
rest of the message, because it answers the question every creator asks before
reading a DM from a stranger — what does this cost me. The last sentence gives
the message a reason to exist beyond the link.

Follow-up, only if they reply, never as a second cold message:

> The core is free and GPLv3; optional premium themes and pets are sold through
> Shopier. Screenshots and a press kit are here:
> github.com/botnyro-afk/NuvoraOS/blob/main/PRESS.md

## Cold DM, Turkish

> Selam, [şu video]'nuz çok iyi olmuş.
>
> Windows için NuvoraOS diye açık kaynak bir shell yaptım: çentik, dock,
> mevsim temaları, çentikte yapay zekâ, oyunlarda kendi kendine kenara çekilen
> bir katman. Çekirdek ücretsiz; premium temalar ve petler isteğe bağlı.
>
> 10 saniyelik hazır klip: [link]
>
> Repo: github.com/botnyro-afk/NuvoraOS
>
> İşinize yararsa kullanın, hiçbir şart yok.

## Cold DM with the link in it

The message without a link is the one that survives the spam filter, so use it
when the account matters. When the link has to be in the first message anyway,
put it on its own line at the end, as plain text with no `https://`: Instagram
links a bare `github.com/...` by itself, and a message that is mostly text with
one line of address reads less like an advert than a message built around a URL.

> hey — your "this app changed my desktop forever" reel is the best format in
> this niche.
>
> i built a free open-source Windows shell: notch + dock instead of the taskbar,
> twelve seasonal themes, AI in the notch, and it hides itself when a game goes
> fullscreen. GPLv3, no telemetry, no account.
>
> 28-second vertical clip ready to post, no credit needed. github.com/botnyro-afk/NuvoraOS
>
> want it? say the word and i'll send the file.

The last line is the point of the message. It asks for a one-word reply, which is
the only thing a cold DM can realistically get.

## X / Twitter

> I replaced the Windows taskbar with a notch.
>
> Rust + Tauri, GPLv3, no telemetry.
>
> Seasonal themes, Claude/ChatGPT/Gemini in the notch, and it hides itself when a
> game goes fullscreen.
>
> github.com/botnyro-afk/NuvoraOS

Second variant, for a quote-tweet of your own clip:

> every time a game goes fullscreen, this thing removes itself from the compositor
> so the game keeps its direct-to-screen flip.
>
> that was the whole reason I built it. everything else — notch, dock, seasons, AI
> — came after.

## Reddit

Read each subreddit's self-promotion rule before posting; r/Windows11 removes
most project posts, r/desktopmods and r/software are friendlier. Post the video
first, put the link in a comment if the rules demand it.

**r/desktopmods**

> **I built a taskbar replacement that hides itself when a game goes fullscreen**
>
> Three weeks ago I got tired of the Windows taskbar eating frames in fullscreen
> games, so I wrote a replacement in Rust. It grew into a notch and a dock.
>
> - notch: music, Wi-Fi/Bluetooth/volume/brightness, calendar, notes, file shelf
> - dock: mirrors the real taskbar, same pinned apps and order
> - themes: four surface styles, twelve seasonal themes, custom accent and mascot
> - AI: Claude/ChatGPT/Gemini answer inside the notch
> - fullscreen: raises the game's priority, mutes toasts, hides its own windows at
>   the OS level, reverts on exit. No injection, anti-cheat processes untouched.
>
> Free, GPLv3, no telemetry, no account. Windows 10/11 and Linux.
> github.com/botnyro-afk/NuvoraOS

**r/software**

> **NuvoraOS – open-source Windows shell replacement (notch + dock + seasonal themes)**
>
> Free, GPLv3, no telemetry. Replaces the taskbar with a dynamic-island notch and
> a dock, ships four surface styles and twelve seasonal themes, and puts Claude,
> ChatGPT and Gemini in the notch. It steps aside automatically for fullscreen
> games.
>
> Windows 10/11, Linux. Source and installers: github.com/botnyro-afk/NuvoraOS

## Hacker News (Show HN)

Title: `Show HN: NuvoraOS – a Windows shell replacement written in Rust`

> I wanted the taskbar to stop costing frames in fullscreen games, so I replaced
> it. NuvoraOS is a Tauri app with a Rust backend: a notch and a dock instead of the
> taskbar, four surface styles and twelve seasonal themes, and an AI panel that
> talks to Claude, ChatGPT or Gemini.
>
> The part I care about is the fullscreen path. When a game goes fullscreen, NuvoraOS
> raises the game's process and memory priority, clears EcoQoS throttling, mutes
> toast notifications, and hides its own always-on-top windows at the OS level so
> the game keeps its direct-to-screen flip. All of it reverts on exit. It never
> injects a DLL and never opens the game's memory, so anti-cheat processes are
> left alone.
>
> GPLv3, no telemetry. Windows 10/11, Linux.
>
> github.com/botnyro-afk/NuvoraOS

## Product Hunt

Tagline (60 chars max):

> A Windows shell with a notch, seasons and AI

Description:

> NuvoraOS replaces the Windows taskbar with a dynamic-island notch and a dock, ships
> four surface styles and twelve seasonal themes, and puts Claude, ChatGPT and
> Gemini inside the notch. When a game goes fullscreen it hides itself at the OS
> level so the game keeps its frames. Free, open source, no telemetry.

## Reels / TikTok / Shorts captions

> I deleted my Windows taskbar.
>
> notch + dock, twelve seasonal themes, AI in the notch, and it disappears when you launch a
> game. free and open source.

Hashtags: `#windows11 #desksetup #windowsdesktop #opensource #rust #techtok`

## First OEM email — on hold

The OEM/white-label outreach that used to live here is paused. NuvoraOS cannot be
shipped as a closed-source or white-label build: the Bloom-derived code stays
GPLv3, and the Nectar code has no signed agreement ([COMMERCIAL.md](../COMMERCIAL.md)).
Do not send a venue mail that offers a white-label build or quotes a price — there
is nothing to sell, and quoting one would misrepresent what the project can do.

What can still be pitched is the GPLv3 app itself: gaming cafés, kiosk and
digital-signage integrators and esports venues can deploy it for free as long as
they keep the name and logo rules in [TRADEMARK.md](../TRADEMARK.md) and, if they
modify it, publish their source under the GPLv3.

Subject: `A free open-source shell for your venue PCs`

> Hi [name],
>
> I make NuvoraOS, an open-source Windows shell that replaces the taskbar with a notch
> and a dock (30-second clip attached). It is GPLv3, so it is free to use and
> deploy on as many machines as you like.
>
> For venues it solves a specific problem: the taskbar is the one piece of Windows
> your customers can rearrange, and NuvoraOS keeps the screen clean and consistent.
> It also steps out of the way when a game is launched.
>
> There is no white-label or closed-source build available — the project's
> licensing does not allow one — so a deployment keeps the NuvoraOS name and icon.
> Happy to answer questions, and there is a downloadable installer for one machine
> so you can see it before deciding.
>
> Furkan
> github.com/botnyro-afk/NuvoraOS
