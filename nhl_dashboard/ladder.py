"""Challenge ladder: start with $5, put the whole bank on one pick at a time, stop at $100 (a win) or at the first loss.

The ladder only uses the safest picks of the Radars (the alert bot's rules, the likely side only):
  eSoccer / eBasketball 🔥 picks at 60–80¢ and CS2 picks at 55–65¢.
One bet at a time: the next step is the first pick that starts after the previous game is over.
It replays every settled pick since Nov 28 (when 🔥 started being saved) at the price the Analyst saw,
and shows the run in progress and the next pick to bet. Writes site/ladder/data/ladder.json.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache"
OUT = HERE / "site" / "ladder" / "data" / "ladder.json"
START, GOAL = 5.0, 100.0
SINCE = "2026-11-28T22:00"
DUR = {"esoccer": 20, "ebasketball": 45, "cs2": 180}        # minutes until the result is in (CS2: a best-of-3)
BAND = {"esoccer": (0.60, 0.80), "ebasketball": (0.60, 0.80), "cs2": (0.55, 0.65)}
NAME = {"esoccer": "eSoccer", "ebasketball": "eBasketball", "cs2": "CS2"}
SLUG = {"esoccer": "kxesoccergame/esoccer-game", "ebasketball": "kxebasketballgame/ebasketball-game", "cs2": "kxcs2game/counter-strike-2-game"}
MIN_EDGE = 0.03


def load(p):
    try:
        return json.loads(Path(p).read_text())
    except Exception:  # noqa: BLE001
        return None


def T(s):
    s = s if ("Z" in s or "+" in s) else s + "Z"
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def max_price(p, hi):
    c = round(hi * 100)
    while c > 1 and p - c / 100 - fee(c / 100) < MIN_EDGE:
        c -= 1
    return c


def ok(p):
    lo, hi = BAND[p["sp"]]
    if p["sp"] != "cs2" and not p.get("fire"):
        return False
    return p.get("ask") is not None and lo <= p["ask"] <= hi


def picks():
    rows = []
    for sp, f in (("esoccer", "esoccer"), ("ebasketball", "ebasketball"), ("cs2", "cs2"), ("cs2", "cs2_dog")):
        for key, p in (load(CACHE / f"picks_{f}.json") or {}).items():
            if p.get("start") and p.get("ask") is not None:
                rows.append(dict(p, sp=sp, key=p.get("key") or key))
    seen, out = set(), []
    for p in sorted(rows, key=lambda p: p["start"]):
        k = (p["sp"], p["label"], p["start"][:16])
        if k not in seen:
            seen.add(k)
            out.append(p)
    return [p for p in out if ok(p) and p["start"][:16] >= SINCE]


def step(p, bank_before):
    return dict(sport=p["sp"], label=p["label"], game=p.get("game", ""), start=p["start"], ask=p["ask"], p=round(p["p"], 4),
                won=p.get("won"), before=round(bank_before, 2))


def main():
    now = datetime.now(timezone.utc)
    ps = picks()
    runs, cur, bank, free = [], [], START, T(SINCE)
    pending = None
    for p in ps:
        if p.get("status") != "settled" or p.get("won") is None:
            continue
        s = T(p["start"])
        if s < free:
            continue
        free = s + timedelta(minutes=DUR[p["sp"]])
        st = step(p, bank)
        bank = bank * (1 + p["pnl"]) if p["won"] else 0.0
        st["after"] = round(bank, 2)
        cur.append(st)
        if not p["won"] or bank >= GOAL:
            runs.append(dict(steps=cur, goal=bank >= GOAL, wins=sum(1 for x in cur if x["won"]),
                             best=round(max([START] + [x["after"] for x in cur]), 2), end=cur[-1]["start"]))
            cur, bank = [], START
    # a pick of the run already bet but not settled yet
    for p in ps:
        if p.get("status") == "settled" or T(p["start"]) < free:
            continue
        if T(p["start"]) <= now:
            pending = step(p, bank)
            free = T(p["start"]) + timedelta(minutes=DUR[p["sp"]])
        break
    nxt = []
    for p in ps:
        if p.get("status") == "settled" or T(p["start"]) <= now or T(p["start"]) < free:
            continue
        k = str(p.get("key") or "")
        link = f"https://kalshi.com/markets/{SLUG[p['sp']]}/{k.lower()}" if k.startswith("KX") else None
        nxt.append(dict(step(p, bank), top=max_price(p["p"], BAND[p["sp"]][1]), link=link))
        if len(nxt) >= 5:
            break
    done = len(runs)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(
        generatedAt=now.isoformat(timespec="seconds"), start=START, goal=GOAL, since=SINCE,
        rules={k: list(v) for k, v in BAND.items()}, dur=DUR,
        summary=dict(attempts=done, goal=sum(1 for r in runs if r["goal"]), spent=round(done * START, 2),
                     won=round(sum(r["best"] for r in runs if r["goal"]), 2),
                     best=max([r["best"] for r in runs] + [round(bank, 2)]),
                     bestWins=max([r["wins"] for r in runs] + [sum(1 for x in cur if x["won"])]),
                     avgWins=round(sum(r["wins"] for r in runs) / done, 1) if done else 0),
        current=dict(bank=round(bank, 2), steps=cur, pending=pending), next=nxt, runs=runs[::-1],
    ), separators=(",", ":")))
    print(f"ladder: {done} attempts, {sum(1 for r in runs if r['goal'])} reached ${GOAL:.0f}, current ${bank:.2f} after {len(cur)} steps")


if __name__ == "__main__":
    main()
