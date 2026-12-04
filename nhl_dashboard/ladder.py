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
import os
import time
import urllib.parse
import urllib.request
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
# Dec 4: each step is priced at Kalshi's live price when the app showed it as the next step (the user buys right away and
# never skips one), not at the price the Analyst saw when the pick was made (e.g. Elmatador seen at 72¢ while it was 55¢).
WIN = {"esoccer": (3, 35), "ebasketball": (15, 180), "cs2": (30, 1440)}   # minutes before the start, as the alerts
ENTRY = CACHE / "ladder_entry.json"
API = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
HDR = json.loads(os.environ.get("KALSHI_HDR", "{}"))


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


def kget(path, **q):
    for i in range(3):
        try:
            req = urllib.request.Request(f"{API}/{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "ladder/1.0", "Accept": "application/json", **HDR})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            time.sleep(1.5 * (i + 1))
    return None


class Entry:
    """Real entry price of a step, as the user plays the ladder: they buy as soon as the app shows the pick as the next
    step (when the previous game is over, or when the pick appears), at Kalshi's live price then, and never skip one.
    Price = the first Kalshi trade from that moment until the start (+1¢ for the spread); no trade = the Analyst's price.
    Cached in cache/ladder_entry.json."""
    def __init__(self):
        try:
            self.c = json.loads(ENTRY.read_text())
        except Exception:  # noqa: BLE001
            self.c = {}
        if "v" not in self.c:
            self.c = {"v": 3, "tk": {}, "q": {}}
        self.calls = 0

    def ticker(self, p):
        k = f'{p["key"]}|{p["label"]}'
        if k not in self.c["tk"]:
            ev = str(p["key"])
            mk = kget("markets", event_ticker=ev) if ev.startswith("KX") else {"markets": []}
            self.calls += 1
            if mk is None:
                return None
            name = p["label"].replace(" wins", "").lower()
            ms = [m for m in mk.get("markets", []) if name in (m.get("yes_sub_title") or "").lower()]
            self.c["tk"][k] = ms[0]["ticker"] if len(ms) == 1 else ""
        return self.c["tk"][k] or None

    def price(self, p, shown):
        st = T(p["start"])
        shown = max(shown, T(p["at"])) if p.get("at") else shown
        k = f'{p["key"]}|{p["label"]}|{shown.isoformat()[:16]}'
        if k in self.c["q"]:
            return self.c["q"][k]
        tk = self.ticker(p)
        if not tk:
            return None
        tr = kget("markets/trades", ticker=tk, min_ts=int(shown.timestamp()), max_ts=int(st.timestamp()), limit=1000)
        self.calls += 1
        if tr is None:
            return None
        ts = sorted(tr.get("trades") or [], key=lambda t: t["created_time"])
        q = round(float(ts[0]["yes_price_dollars"]) + 0.01, 2) if ts else None
        self.c["q"][k] = q
        time.sleep(0.1)
        return q

    def save(self):
        ENTRY.write_text(json.dumps(self.c, separators=(",", ":")))
        print(f"ladder: {self.calls} Kalshi calls for entry prices")


def step(p, bank_before, entry=None):
    entry = entry if isinstance(entry, float) else None
    q = entry if entry is not None else p["ask"]
    return dict(sport=p["sp"], label=p["label"], game=p.get("game", ""), start=p["start"], ask=q, seen=p["ask"], live=entry is not None,
                top=max_price(p["p"], BAND[p["sp"]][1]), p=round(p["p"], 4), won=p.get("won"), before=round(bank_before, 2))


def gain(q, won):
    c = q + fee(q)
    return (1 / c - 1) if won else -1.0


def main():
    now = datetime.now(timezone.utc)
    ps = picks()
    runs, cur, bank, free = [], [], START, T(SINCE)
    pending = None
    E = Entry()
    for p in ps:
        if p.get("status") != "settled" or p.get("won") is None:
            continue
        s = T(p["start"])
        if s < free:
            continue
        q = E.price(p, free)   # the live price when the app showed it as the next step
        free = s + timedelta(minutes=DUR[p["sp"]])
        st = step(p, bank, q)          # no trade from then to the start: the Analyst's price
        bank = bank * (1 + gain(st["ask"], p["won"])) if p["won"] else 0.0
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
            pending = step(p, bank, E.price(p, free))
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
    E.save()
    done = len(runs)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(
        generatedAt=now.isoformat(timespec="seconds"), start=START, goal=GOAL, since=SINCE, priced="live",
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
