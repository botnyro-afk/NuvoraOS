# NuvoraOS theme pack licence

This licence covers a **NuvoraOS theme pack** — a pack file distributed separately from
the app, together with the licence key that unlocks it. It does not cover NuvoraOS
itself, which stays under the [GPLv3](LICENSE) and free forever.

A theme pack is a **separate work**: colours, a particle description, a stylesheet
and images. It contains no NuvoraOS source code, is not linked into the NuvoraOS binary and
is not distributed inside the GPLv3 build. That separation is deliberate, and it is
why the app can stay GPL while packs are sold.

## What this licence does not cover

Everything that ships **inside** the GPLv3 build stays under the GPLv3. That
includes the themes and pets built into NuvoraOS up to and including 1.10.10 — Toxic
Vine (formerly Venom), Blood, Black Tentacles and the pet set. This licence does
not reach back and take anything away from them, and it never will.

It applies to packs released from here on, which are delivered as separate files
rather than compiled into the app.

## What you get

When you buy a pack you get a **personal, non-exclusive, non-transferable licence**
to use it on the machines your key is activated on, as set out in
[TERMS.md](TERMS.md).

You may:

- use the pack in NuvoraOS on as many of your own machines as your key allows;
- publish screenshots, videos and streams showing your desktop with the pack on it;
- keep using it forever, including in future versions of NuvoraOS that support it;
- write and share your **own** packs. The pack format is free to implement, with no
  fee and no approval needed.

You may not:

- give your licence key, your downloaded pack file, or an extracted copy of its
  contents to someone else;
- re-host, resell or bundle a pack, free or paid;
- publish a pack's stylesheet or images in a way that lets others install them
  without buying it;
- remove or work around the activation for the purpose of distributing the pack.

This is not a technical boast: anything on your machine can be read by someone
determined enough. What the licence says is simple — **buy it, use it, don't hand
it round.**

## Delivery, activation and privacy

Packs are sold through [Polar](https://polar.sh), which acts as the merchant of
record. The key is emailed when the payment clears and is pasted in
**Settings → Store**. Activation contacts Polar once and stores the verified record
in the system keychain (with a local fallback file if the keychain is unavailable);
it sends your licence key, Polar's public organisation id, a hashed device label
(`Desktop-<hash> · <os>`), and a non-reversible hashed device identifier — no
plaintext hostname, username, email or name. Downloading entitled `.nuvoraospack` files
sends your licence key and Polar activation id to the NuvoraOS pack server
(`nuvoraos-packs-worker.furknn-jpg.workers.dev`) solely for validation against Polar.
Details in [PRIVACY.md](PRIVACY.md).

## Refunds

In addition to statutory consumer rights, we offer a voluntary 14-day goodwill
refund guarantee: write within 14 days of purchase and you get a full refund as
long as the pack was not activated on more than one machine. Beyond that, if a
pack stops working in a NuvoraOS update and is not fixed, ask — that is a refund too.
The full terms are in [TERMS.md](TERMS.md).

## The NuvoraOS name

Packs are covered by this licence; the **NuvoraOS** name, logo and mascot are covered by
[TRADEMARK.md](TRADEMARK.md). A pack of your own is welcome — just do not call it
"NuvoraOS".

## The GPL boundary

Buying a pack transfers no rights over NuvoraOS's source, and the GPL gives you no right
to redistribute a pack: the two are separate works. The app's pack loader is
deliberately generic — it can read any pack with the same shape — so nothing in the
GPLv3 build is specific to a paid pack, and removing the loader would leave the app
unchanged except for one feature that has nothing to sell.

---

Questions: **NuvoraOStaskbar@outlook.com** with the subject `NuvoraOS theme pack`.
