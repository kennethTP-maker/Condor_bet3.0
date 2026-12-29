#!/usr/bin/env python3
"""eBasketball pattern rule "rebound" (paper test): the player who LOST the previous meeting with the same rival.

Rule: same two players, previous meeting under 4 h ago and already settled, our player lost it, is not on 3+ straight losses
(against anyone), and costs 35-65c. Kalshi's price moves too far toward the player who just won.

Dec 30, 2026 study (2,783 matches, last price before the start). The winner of a meeting repeats less than chance (51.8% vs
54.9%, 2,141 rematches). Of 1,000 runs with results redrawn at random from Kalshi's prices, 2 gave a filter this good.
Still a backtest: paper only until the live record holds.

Inputs: cache/ebasketball_matches.json. Output: site/ebasketball/data/patterns.json; record in cache/ebasketball_patterns.json.
`--replay` runs the rule over the cached price log and writes nothing.
"""
from __future__ import annotations

import json
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache"
BOOK = CACHE / "ebasketball_patterns.json"
OUT = HERE / "site" / "ebasketball" / "data" / "patterns.json"
LO, HI, SESSION, MIN_GP, ENDED = 0.35, 0.65, 240, 20, 25   # ENDED: minutes after the start when a meeting is surely over
SPLIT = "2026-12-19T06:52"
BACKTEST = dict(old=dict(n=568, won=310, cost=0.491, roi=0.076), new=dict(n=366, won=207, cost=0.501, roi=0.097))


def load(p, default):
    try:
        return json.loads(p.read_text())
    except Exception:  # noqa: BLE001
        return default


def mins(iso):
    return datetime.fromisoformat(iso[:16]).replace(tzinfo=timezone.utc).timestamp() / 60


def fee(p):
    return 0.07 * p * (1 - p)


def book_ok(q):
    return all(x and x.get("ask") and x.get("bid") and x["bid"] >= 0.02 and x["ask"] - x["bid"] <= 0.0601 for x in (q.get("pa"), q.get("pb")))


class State:
    """Winner of each pair's previous meeting and every player's results, fed in time order."""

    def __init__(self):
        self.res, self.last = defaultdict(list), {}

    def add(self, m):
        w, l = (m["a"], m["b"]) if m["res"] == "A" else (m["b"], m["a"])
        self.res[w].append(1)
        self.res[l].append(0)
        self.last[frozenset((w, l))] = (mins(m["start"]), w, l)

    def who(self, m, seen_at):
        """The player to back in match m (or None), knowing only what had ended at minute seen_at."""
        l = self.last.get(frozenset((m["a"], m["b"])))
        if not l or not 0 < mins(m["start"]) - l[0] < SESSION or seen_at < l[0] + ENDED:
            return None
        if min(len(self.res[m["a"]]), len(self.res[m["b"]])) < MIN_GP or not any(self.res[l[2]][-3:]):
            return None
        return l[2]

    def pick(self, m, q, seen_at):
        me = self.who(m, seen_at)
        if not me or not book_ok(q):
            return None
        side = "A" if me == m["a"] else "B"
        ask = q["p" + side.lower()]["ask"]
        if not LO <= ask <= HI:
            return None
        return dict(id=m["id"], start=m["start"], player=me, opp=m["b"] if side == "A" else m["a"], side=side, ask=ask)


def result(p, res):
    c = p["ask"] + fee(p["ask"])
    won = res == p["side"]
    return won, round(((1 if won else 0) - c) / c, 3)


def summary(xs):
    n = len(xs)
    return dict(n=n, won=sum(x["won"] for x in xs), cost=round(sum(x["ask"] for x in xs) / n, 3) if n else None,
                roi=round(sum(x["pnl"] for x in xs) / n, 3) if n else None)


def settled(M):
    return sorted((m for m in M.values() if m.get("res") in ("A", "B")), key=lambda m: (m["start"], m["id"]))


def replay():
    M, P, S, out = load(CACHE / "ebasketball_matches.json", {}), load(CACHE / "ebasketball_prices.json", {}), State(), []
    for m in settled(M):
        q = P.get(m["id"])
        p = S.pick(m, q, mins(q["t"])) if q else None
        if p:
            p["won"], p["pnl"] = result(p, m["res"])
            out.append(p)
        S.add(m)
    print(dict(old=summary([p for p in out if p["start"] < SPLIT]), new=summary([p for p in out if p["start"] >= SPLIT])))
    return out


def main():
    now = datetime.now(timezone.utc)
    now_iso, t = now.isoformat()[:16], now.timestamp() / 60
    M, S, book, live, seen = load(CACHE / "ebasketball_matches.json", {}), State(), load(BOOK, {}), [], set()
    for m in settled(M):
        S.add(m)
    for m in sorted((m for m in M.values() if not m.get("res")), key=lambda m: m["start"]):
        k = frozenset((m["a"], m["b"]))
        if k in seen or mins(m["start"]) < t - SESSION:
            continue
        seen.add(k)   # only the pair's next match: a match on now, or an earlier one to come, changes who lost last
        if m["status"] != "open" or m["start"] <= now_iso:
            continue
        p = S.pick(m, m, t)
        if p:
            live.append(p)
            book[p["id"]] = dict(p, last=now_iso)
        elif m["id"] in book and "won" not in book[m["id"]]:
            del book[m["id"]]   # no longer fits at the last look before the start
    for b in book.values():
        r = (M.get(b["id"]) or {}).get("res")
        if "won" not in b and r in ("A", "B"):
            b["won"], b["pnl"] = result(b, r)
    BOOK.write_text(json.dumps(book, separators=(",", ":")))
    done = sorted((b for b in book.values() if "won" in b), key=lambda b: b["start"], reverse=True)
    OUT.write_text(json.dumps(dict(generatedAt=now.isoformat(timespec="seconds"), picks=live, record=summary(done), recent=done[:30],
                                   backtest=BACKTEST, lo=LO, hi=HI), separators=(",", ":")))
    print(f"OK eBasketball rebound: {len(live)} open, {len(done)} settled")


if __name__ == "__main__":
    replay() if "--replay" in sys.argv else main()
