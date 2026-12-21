# Outreach log

Who has been contacted, from which account, and what came back. The point is not
bookkeeping for its own sake: the same account should not be messaged twice, and
the reply rate is the only number that says whether the message works.

Account: `nuvoraostaskbarglobal`. Rules are in [launch-copy.md](launch-copy.md).

## Round 1 — template, 27 November 2026

Five paragraphs, a GitHub link in the first message, no clip. Result: 0 replies
out of 6, and every message stayed in the recipient's request folder.

| Account | Niche | Reply |
| --- | --- | --- |
| `bartin.taha` | Turkish tech | no |
| `keremgok.ai` | AI and content marketing | no |
| `overlocked` | AI and tech | no |
| `princ3gupta` | AI engineer | no |
| `rui.fu` | — | no |

## Round 2 — three lines, clip offered, 28 November 2026

No link in the first line, a 28-second vertical clip offered on request, one
question at the end. Targets found through search, all in the Windows
customisation niche.

| Account | Why | Sent | Reply |
| --- | --- | --- | --- |
| `getoptimz` | "this app changed my desktop forever", 2.8k likes, already sells a Windows tool | yes, shorter variant | — |
| `alisan_tech` | liquid glass taskbar reel | yes, link included | — |
| `areyan_daily` | 30-second Windows 11 desktop tips | yes, link included | — |
| `vexo.ig` | animated wallpaper and desktop setup reels | yes, link included | — |
| `rowdy.setup` | setup and wallpaper reels | yes, link included | — |
| `nexusui.official` | redesigned the Windows 11 taskbar | skipped, already had a message from 27 Nov | — |

The message actually sent, after the first draft read like a press release:

> hey — your liquid glass taskbar reel is genuinely good; it's the reason i
> follow you.
>
> a few weeks ago my taskbar was eating frames in games, so i built a replacement.
> it became a free open-source Windows shell: notch + dock instead of the taskbar,
> four seasonal themes, AI in the notch, and it steps aside when a game goes
> fullscreen. no telemetry, no account, nothing to buy.
>
> i'm not asking you to sell anything. i made a 28-second vertical clip and
> thought you'd enjoy it — use it, cut it, or ignore it, all fine.
>
> github.com/botnyro-afk/NuvoraOS
>
> if it's useful, say the word and i'll send the file. either way, thanks for the
> desktop content — it's what made me want to build this.

### What broke on the way

Worth writing down because it cost an hour and would cost it again:

- `ig.me/m/<user>` only opens the right thread in a **new** tab. Reusing a tab
  leaves the previous conversation open, so the message goes to the wrong person.
- The `browse` CLI takes the composer **positionally**: `browse fill <tab> <ref>
  <text>`. `--ref` and `--selector` are rejected, and the error says the flag
  needs a value, which sends you looking in the wrong place.
- A message containing double quotes is split into several arguments on the way
  through PowerShell. Reword instead of escaping.
- Verify with a phrase that only appears in the **new** message. Checking for the
  link proves nothing, because an older message in the same thread already has it.


## What the numbers mean

Six messages and no replies is not a verdict, but it is not noise either. The
first round broke three rules at once: a link in the first message, five
paragraphs, and nothing to look at. Round 2 fixes all three. If round 2 also
returns nothing, the message is not the problem and the channel is: Instagram
DMs are for people who already know the account, and nobody knows this one yet.
At that point the reel posted on the account itself, with the right hashtags,
reaches more people than a hundred cold DMs.

## Do not

- Message the same account twice. A second cold message is how an account gets
  reported.
- Send more than 10–15 a day from one account.
- Paste the same first line to everyone. The first line is the whole message.
