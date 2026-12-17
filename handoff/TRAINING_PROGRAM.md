# Sticker Training Program — EYE MINI + Fairway hub

**Start date: 2026-12-17.** This is the program to run until the DIY launch
monitor (`luanch-monitor`) is hitting balls. Everything here uses the EYE MINI
through the Fairway hub, which reads the Mini directly over the LAN without
Uneekor software.

## What the stickers add

Without stickers the Mini measures the ball, plus club speed, **path** and
**attack angle**. Its other club channels come back with assurance 0, which
the decoder stores as null and never as 0. With Uneekor club stickers on the
face, these become measurable:

| Channel | Hub column | Engine metric | What it tells you |
|---|---|---|---|
| Face angle at impact | Face | `faceAngleDeg` | Where the ball **starts** |
| Face − path | F2P | `faceToPathDeg` | Which way and how much it **curves** (+ fades, − draws, right-handed) |
| Dynamic loft | Loft | `dynamicLoftDeg` | Loft delivered at impact |
| Loft − attack | — | `spinLoftDeg` | Spin and compression |
| Strike location | Strike | `strikeHMm` / `strikeVMm` | Heel/toe, low/high, in mm |

Path (Path) and attack angle (AoA) are shown with or without stickers.

**First check, every session:** hit one ball and look at the Face, Loft and
Strike columns. A `—` there means the Mini did not read the stickers.
Re-stick them, clean the face, or check the Mini's alignment before going
on. A session full of `—` still teaches the engine about the ball, but
nothing about the face.

With stickers, the great-shot test also gains a **strike** criterion: the
ball has to be within 12 mm of face centre. Expect your great-shot rate to
drop when the stickers go on. That is the test getting more honest, not
your swing getting worse.

## How the hub turns this into a program

This is already built and runs on its own:

1. Every session has **one focus club** and an intent (stock, draw or fade).
   Statistics are kept per (club, intent) bucket.
2. The engine works out what your great shots look like for that bucket,
   on every metric, now including face, path, face-to-path, attack angle and
   spin loft.
3. When a miss pattern (pull, push, over-curve, under-curve, low smash,
   short, long) separates cleanly from your great shots on some metric, it
   raises a **finding**. Example: "on 7-iron stock pushes, face is 2.1°
   more open than on great shots."
4. If that metric's **variance** is driving your dispersion (and it isn't
   just a constant offset, which is an aim or setup note), the hub
   **prescribes a drill**. The drill comes with a tolerance band centred on
   your own great shots. It shows in the Training panel.
5. After the drill's re-measure window (25–30 shots in that bucket), the
   block **graduates** only if both the metric moved into the band **and**
   the miss got rarer. Otherwise it **escalates**.

**Cold start:** the engine won't say anything it can't back up.
Findings need at least 2 sessions and 8 great plus 8 bad shots in the
bucket. Certification needs 30 shots, 20 of them great. So week 1 is
about building those baselines, and you pick drills by hand from the table
below until the hub starts prescribing.

## The four weeks

Pick **two clubs** to train, say a 7-iron and a pitching wedge, and keep them
for all four weeks. A third club spreads the shots too thin for the gates to
clear in a month. Three or four sessions a week. One focus club per
session; if you do both clubs in one range trip, end the session and start a
new one when you switch. The hub's `Change focus…` does exactly that.

### Week 1: Baseline (no fixing)

Every session, on one focus club, intent **stock**:

- 5 warmup balls. The hub tags the first 5 as warmup automatically, and
  they never count.
- **40 balls with no swing thoughts.** Pick a target, run your normal
  routine, and leave the screen alone between balls. This is the sample
  that tells the engine what your swing is doing right now. Fixing things
  mid-sample bends the baseline.
- After the 40, read the session in the hub: Face, Path and F2P on your
  best and worst shots. Write down one sentence on what the misses have in
  common. That's all for week 1.

By the end of week 1 each club should have 2+ sessions and 80+ shots, which
is enough for the first findings.

### Weeks 2–4: Train what the numbers say

Every session, same three blocks:

| Block | Balls | What |
|---|---|---|
| 1. Check | 15 | Stock, no thoughts, same as week 1. This keeps the baseline moving with you. |
| 2. Drill | 20–30 | The drill: from the Training panel if the hub prescribed one, otherwise from the table below. |
| 3. Transfer | 10 | Stock, full routine, one target per ball. Did the drill feel carry over to normal swings? |

**Picking the drill until the hub does (and checking what it picks):**

| Your miss | Look at | If… | Drill (in the library) |
|---|---|---|---|
| Starts left or right of target | **Face** | face is moving around with the start line | `face-control-gate`: call the face before you read it |
| Starts offline AND curves a lot | **Path** | path is far out-to-in or in-to-out | `path-rails`: headcover on the side the misses come from |
| Curves too much / wrong way | **F2P** | F2P is big or flips sign | `face-to-path-dial`: hit 0, +2, −2 on purpose |
| Thin / fat / low smash (irons) | **AoA**, **Strike** (vertical) | AoA is jumping around, strike is low on the face | `low-point-line` |
| Heel / toe, low smash | **Strike** (horizontal) | strike is scattered heel to toe | `strike-centering` |
| High, weak, short; ballooning | **Loft**, spin loft | dynamic loft is high, or full swings add loft | `shaft-lean-ladder` |
| Carry gaps all over | club speed | speed swings by more than ~2 mph | `tempo-ladder` |

The ball-flight rules behind the table: the ball **starts** mostly where the
face points (around three-quarters face, a quarter path, with irons; more
face with the driver), and it **curves** away from the path toward the
face, so face-to-path is the curve. That's why start-line misses route to
face work and curve misses to path or F2P work, and why the stickers matter.
Without face angle, a push could be the face or the path, and you can't
tell which.

**When a hub prescription shows up, it wins.** Its tolerance band is
centred on your own great shots for that club, and it is tracked until it
graduates or escalates. A drill you pick from this table isn't tracked; it
is just practice.

## Rules for the screen

These come straight from the engine's design and they matter:

- **Read one number per ball, the one you are training.** In a face drill,
  read Face. Reacting to every column after every ball means chasing noise,
  and fifteen shots later you are fixing five things at once.
- **One shot is an observation, not a verdict.** What counts is the count
  over the block, not whether the last ball was in the band.
- **A constant offset is a setup note, not a drill.** If Face is +2° on
  *every* shot, that's aim or grip, so fix it once. The hub refuses to
  prescribe for a pure bias on purpose.
- **Tag the intent honestly.** Hitting draws on purpose? Switch the intent
  to draw first. Otherwise every draw shows up as a stock "pull + over-curve".

## Running it on the MacBook Pro

```bash
git clone https://github.com/TLenahan/Fairway.git && cd Fairway
```

```bash
git checkout claude/zealous-hopper-czsfk7
```

```bash
yarn install
```

```bash
yarn nx run hub:build-ui
```

```bash
./tools/make-hub-app.sh
```

```bash
open apps/hub/dist-app/FairwayHub.app
```

The UI is at http://localhost:4271, and the log at `~/.fairway/hub.log`.
The Mac and the Mini need to be on the same Wi-Fi; the Mini is found by UDP
discovery. Pick the focus club, then `Start session`, then hit. The first
launch shows one Bluetooth prompt, for the HackMotion. If the HackMotion
isn't in use today, it's fine to dismiss it.

## Not verified yet, and what isn't built

- **Nothing in Fairway has touched the real Mini through the hub yet.**
  That is still item 1 under "Waiting on Tim" in INSIGHTS_STATUS.md. Today's
  first session is also that test, so watch the log.
- **Sticker channels decode on assurance > 0, and the decode is
  fixture-tested, but no stickered shot has been captured.** The only real
  capture is bare-club. If face comes through with the opposite sign to
  what you see (an open face reading negative), say so and the projection
  gets flipped. Left-handed signs are also unverified.
- **The tolerance scoreboard is not live.** A prescribed block states its
  band in the Training panel, but the shot log doesn't yet mark each ball
  in or out of the band. That is "the live feedback loop", next build step 1
  in INSIGHTS_STATUS.md. For now, compare the drill's column against the
  band by eye.
- **Impact images are not fetched.** The Mini serves them over HTTP
  (BUILD_SPEC A.9, `/SCAMIMG/CURRENT/`), but nothing pulls them yet, and the
  CURRENT folder is very likely overwritten by the next shot.
