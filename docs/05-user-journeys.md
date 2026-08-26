# User journeys

Wireframes as annotated flows rather than pictures — the annotations are the
part that carries the design decisions, and they stay true when the pixels change.

---

## A. Customer — first booking

The goal is a night wash booked in under 90 seconds by someone who has never
used the app. Onboarding is folded into the booking rather than gating it.

```
┌─ 1. PHONE ──────────────────────────────┐
│                                          │
│      ✦  Washy Washy                            │
│      We wash overnight between 12        │
│      and 6 AM — you wake up to a         │
│      clean car                           │
│                                          │
│   ┌────────────────────────────────┐    │
│   │ 🇯🇴 +962 │ 79 123 4567         │    │
│   └────────────────────────────────┘    │
│   ┌────────────────────────────────┐    │
│   │         Send code              │    │
│   └────────────────────────────────┘    │
└──────────────────────────────────────────┘
```
- No email. No password. No "sign in vs sign up" fork — the server treats an
  unknown number as a signup and a known one as a login, so the user never has
  to know which they are.
- Country code is fixed. Washy Washy operates in Jordan only; a country picker would
  be three taps of pure friction.
- The night pitch is on screen **before** the user commits anything.

```
┌─ 2. CODE ───────────────────────────────┐
│   We sent a code to 0791234567           │
│                                          │
│         │4│8│2│9│1│5│                    │
│                                          │
│         Resend in 47s                    │
└──────────────────────────────────────────┘
```
- `autofillHints: oneTimeCode` — iOS and Android offer the code from the
  notification, so most users never type it.
- Submits automatically on the 6th digit. Nobody wants to reach for a button
  after typing a 6-digit code.
- A wrong code clears the field rather than making them select-all and retype.

```
┌─ 3. HOME ───────────────────────────────┐
│   Hello                                  │
│   A car wash that comes to your spot     │
│                                          │
│   ╔══════════════════════════════════╗  │
│   ║ [NIGHT SHIFT]            🌙      ║  │  ← hero, not a menu item
│   ║ 12 – 6 AM                        ║  │
│   ║ We do it while you sleep.        ║  │
│   ║ You never move the car.          ║  │
│   ║ Book a wash →                    ║  │
│   ╚══════════════════════════════════╝  │
│   ┌──────────────┐ ┌──────────────┐    │
│   │ One-time     │ │ Monthly plan │    │
│   │ wash         │ │ Save up to   │    │
│   │              │ │ 15%          │    │
│   └──────────────┘ └──────────────┘    │
└──────────────────────────────────────────┘
```

### The booking flow — 5 steps, one route

Kept in a single `PageView` rather than a navigation stack, so "back" never
loses state and the user can jump between visited steps freely.

```
 1 VEHICLE ──▶ 2 PACKAGE ──▶ 3 LOCATION ──▶ 4 TIME ──▶ 5 CONFIRM
    │              │              │             │           │
 no car?      priced for      spot number   NIGHT first,  itemised
 → Add        THIS car's      required      reasons       price +
   Vehicle    size class      to proceed    shown for     utilities
                                            closed slots  question
```

**Step 3 — the one that matters operationally**

```
┌──────────────────────────────────────────┐
│  [map, centre pin, coverage checked live]│
│  ⚠ We do not cover this area yet         │  ← appears as the pin moves
├──────────────────────────────────────────┤
│  Building name  [ Zara Tower B         ] │
│  Floor  [ B2 ]   Spot number * [ 14    ] │
│  ⓘ Without the spot number our cleaner   │
│    may not find your car in the garage   │
│                                          │
│  Access instructions                     │
│  [ Gate code 4471, tell the guard…     ] │
│  🔒 Encrypted, shown only to the         │
│     assigned cleaner                     │
└──────────────────────────────────────────┘
```
- A fixed centre pin the map moves *under* — far easier one-handed than
  dragging a marker.
- Coverage is checked (debounced 500 ms) as the pin moves, so someone outside a
  serviceable zone finds out **before** filling in the form.
- The spot-number helper text explains *why*, not just *what*. People skip
  fields they think are bureaucratic.
- The encryption note is reassurance — people hesitate to type a gate code into
  an app, and rightly so.

**Step 4 — where the USP sells itself**

```
┌──────────────────────────────────────────┐
│  Today  Tue  Wed  Thu  Fri  Sat  Sun     │
│  ▔▔▔▔▔                                   │
│  ╔══════════════════════════════════╗    │
│  ║ 🌙 Night  [NIGHT SHIFT]      ✓  ║    │  ← purple accent, listed first
│  ║ 12 – 6 AM                        ║    │
│  ║ We do it while you sleep.        ║    │
│  ╚══════════════════════════════════╝    │
│  ┌──────────────────────────────────┐    │
│  │ ☀ Morning   8 AM – 12 PM         │    │
│  │ Only 2 left                      │    │  ← honest scarcity, from real capacity
│  └──────────────────────────────────┘    │
│  ┌──────────────────────────────────┐    │
│  │ 🌆 Evening  5 – 10 PM            │    │
│  │ Fully booked                     │    │  ← greyed, reason shown, not hidden
│  └──────────────────────────────────┘    │
└──────────────────────────────────────────┘
```
- Night is sorted first and given its own accent colour. It is the reason the
  product exists; burying it under three daytime rows would make it look like
  an afterthought.
- The pitch line appears **only on the night row and only when it is actually
  bookable**. Selling a slot you cannot have is worse than not selling it.
- Closed slots stay visible with a reason. "Fully booked" teaches the customer
  something about demand; a missing row just looks broken.

**Step 5 — confirm**

```
┌──────────────────────────────────────────┐
│  🌙 We do it while you sleep.            │
│                                          │
│  Is water or power available on site?    │
│  ⓘ If they are, we send a lighter van    │
│    and pass you the saving               │
│  💧 Water available          [  ●─ ]     │
│  ⚡ Power available          [ ─○  ]     │
│  ○ Neither — bring everything            │
│                                          │
│  Foam Wash                     7.000 JD  │
│  SUV surcharge                 1.500 JD  │
│  🌙 Night shift (12–6 AM)      1.275 JD  │
│  On-site water discount       −0.750 JD  │
│  Promo NIGHT25                −2.256 JD  │
│  ────────────────────────────────────    │
│  GST (16%)                     1.084 JD  │
│  Total                         7.853 JD  │
└──────────────────────────────────────────┘
```
- Every line the server computed is shown, **including the ones that raise the
  price**. Hiding a night surcharge behind a single "Total" is how you train
  customers to distrust the number.
- Re-quoting dims the panel rather than swapping in a spinner — the layout stays
  put and it reads as "updating", not "broken".
- "Neither" is an explicit, guilt-free option, because a wrong "yes" is far more
  expensive than a "no": the van arrives unequipped.

---

## B. Customer — the night, and the morning after

This is the emotional core of the product and it happens while the customer is
asleep. It has to feel effortless in retrospect.

```
21:00  ─── routes built, van loaded ──── (customer sees nothing)
        │
01:47  ─── cleaner arrives, BEFORE photo ─── (silent)
        │
02:12  ─── wash done, AFTER photo ────── (silent)
        │
07:30  ─── 🔔 "Good morning ☀️ your car is clean"
                "We washed your white Toyota Camry overnight
                 while you slept. Photos inside."
```

- The completion push uses a **silent notification channel** (`washy_night_quiet`).
  Waking someone at 03:00 to tell them their car is clean would undermine the
  entire proposition.
- Tapping it deep-links straight to the before/after gallery. That gallery is
  the whole product: it turns "we washed your car while you were asleep" from a
  claim into a fact.

**When the night cannot run** (fewer than 3 jobs in the zone, or no van):

```
🔔  Moved to the morning
    We couldn't run the night shift in your area. You're now
    booked for Tuesday 8 AM – 12 PM, and the night fee has
    been removed.
```
Being explicit here is the difference between a rescheduled customer and a
refund request at 06:30.

---

## C. Customer — managing a plan

```
┌──────────────────────────────────────────┐
│  Premium VIP            [ACTIVE]          │
│  2 of 4 washes left this month            │
│  ▓▓▓▓▓▓▓▓▓▓░░░░░░░░░░                    │
│  Renews on 2 Oct                          │
├──────────────────────────────────────────┤
│  Upcoming washes         2 free changes   │
│                                           │
│  ┌────────────────────────────────────┐  │
│  │ 🌙 Friday 5 Sep      12 – 6 AM     │  │
│  │ ┌────────────────────────────────┐ │  │
│  │ │ 🕐 You can still change this   │ │  │  ← live countdown, ticks every 30 s
│  │ │    for 4h 12m                  │ │  │
│  │ └────────────────────────────────┘ │  │
│  │ [ Reschedule ]  [ Skip this week ] │  │
│  └────────────────────────────────────┘  │
│  ┌────────────────────────────────────┐  │
│  │ 🌙 Friday 12 Sep     12 – 6 AM     │  │
│  │ ┌────────────────────────────────┐ │  │
│  │ │ 🔒 Changes close 6 hours before│ │  │
│  │ │    a wash — the van is already │ │  │
│  │ │    loaded for this run         │ │  │
│  │ └────────────────────────────────┘ │  │
│  └────────────────────────────────────┘  │
└──────────────────────────────────────────┘
```

The countdown is the flexibility promise made visible. Framing it as a live
allowance rather than a warning matters: the customer sees what they *can* do,
and because they can see it, the `SLOT_FROZEN` rejection almost never fires.

The lock message explains the operational reason. "Locked" alone reads as
arbitrary; "the van is already loaded for this run" reads as a real constraint,
which it is.

**Cancellation** presents cancel-at-period-end **first**, with immediate
cancellation second and its consequence spelled out. The customer has already
paid for this month's washes, and quietly voiding them is the fastest route to
a chargeback.

---

## D. Cleaner — a night route

Designed for one thumb, in the dark, wearing wet gloves. One large primary
action that advances the job exactly one step; everything else out of the way.

```
┌─ SHIFT ──────────────────────────────────┐
│  ● On shift                     [ ●─ ]   │
│  💧 340 L of 400 L    ≈ 18 washes left   │
│  ▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓▓░░░                     │  ← water, the real constraint
├──────────────────────────────────────────┤
│  🌙 NR-20260905-VAN01          3 / 7     │
│  ▓▓▓▓▓▓▓▓░░░░░░░░░░░░                    │
│  Route must finish by 6:00 AM            │  ← the hard wall, stated plainly
├──────────────────────────────────────────┤
│  Tonight's stops                          │
│  ④  White Toyota Camry                    │
│     B2 · Spot 14              ASSIGNED    │
│  ⑤  Grey Nissan Patrol                    │
│     B1 · Spot 33              ASSIGNED    │
└──────────────────────────────────────────┘
```

```
┌─ JOB ────────────────────────────────────┐
│  WHERE THE CAR IS                         │
│                                           │
│  B2  ·  14                                │  ← displaySmall. Biggest thing on screen.
│                                           │
│  Zara Tower B                             │
│  Abdoun, Al-Sa'ada St                     │
│  ┌─────────────────────────────────────┐ │
│  │ 🔑 Gate code 4471. Tell the guard   │ │  ← fetched separately, only while assigned
│  │    it's for the car wash.           │ │
│  └─────────────────────────────────────┘ │
├──────────────────────────────────────────┤
│  Vehicle   White Toyota Camry             │
│  Plate     21-45678                       │
│  On-site water  Yes — customer has a tap  │
│  Note      Behind the black Kia           │
├──────────────────────────────────────────┤
│  [ Navigate ]          [ Call ]           │
│  ▓▓▓▓  ▓▓▓▓  ░░░░  ░░░░  ░░░░            │
│  Assigned Driving On site Washing  Done   │
├──────────────────────────────────────────┤
│  ┌─────────────────────────────────────┐ │
│  │   Take BEFORE photo & start         │ │  ← 64 dp tall
│  └─────────────────────────────────────┘ │
└──────────────────────────────────────────┘
```

The parking spot is rendered at display size because at 02:00 in a badly lit
basement, that is the only information that matters. Everything else is
reference.

**Completion gate**

```
┌──────────────────────────────────────────┐
│  ✓ Before photo                           │
│  ○ After photo                            │
│  ☐ Parking spot left dry and clean        │
│    Required before you can finish         │
│                                           │
│  [ Take AFTER photo & finish ]  (disabled)│
└──────────────────────────────────────────┘
```

The dry-spot tick is not a formality. A wet floor in an underground garage is a
genuine liability and the single most common complaint in this business. The
server refuses `COMPLETED` without it, so the button is disabled rather than
letting the cleaner hit a wall.

**Photos are captured in-app only.** No gallery picker exists — a gallery pick
would let someone submit yesterday's photo, or a photo of a different car,
which defeats the entire point of proof-of-completion. Flash defaults to auto
because most of these are taken in an unlit basement.

**Car not there**

```
Wait 10 minutes  →  call the customer  →  photograph the empty spot
                 →  write what happened  →  report
```
All four are enforced server-side. The customer is charged 50%; the evidence
photo is what makes that defensible if they dispute it.

---

## E. Dispatcher — the exception queue

The dashboard is built around the assumption that automation handles the normal
case and a human only ever sees what broke.

```
┌──────────────────────────────────────────────────────────┐
│  ⚠ NEEDS ATTENTION (2)                                    │
│  WSH-8F3K2M  Abdoun  NIGHT  unassigned 6 min              │
│  WSH-2P9XQ4  Khalda  EVENING  all rounds exhausted        │
├───────────────────────────┬──────────────────────────────┤
│  [live map: vans + jobs]  │  ON SHIFT (4)                 │
│                           │  Omar Haddad  VAN-01  340 L   │
│                           │  Yousef N.    VAN-02  120 L ⚠ │
└───────────────────────────┴──────────────────────────────┘
```

A job that exhausts all three dispatch rounds escalates here rather than
silently rotting in the queue. Low water is flagged before it strands a van
mid-route.
