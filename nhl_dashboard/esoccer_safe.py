#!/usr/bin/env python3
"""eSoccer pattern filters (paper test only).

  list80  "wins or draws" (NO on the rival) priced 80-90c: right 80%+ of the time, but the price already knows it
  lotta   Lotta beats Demi: the best filter of the scan, ahead of its price in both the old and the new matches

From the Dec 29, 2026 study: ~2,500 filters over 10,426 priced matches, old = before Dec 19, new = after. Of the filters
that made 3%+ on the old matches, only 4 in 10 made anything on the new ones, so `lotta` can be luck too.
Tested and dropped: taking turns (10,249 rematches, same as chance), draws after draws, streaks, revenge after a big loss.

Inputs: cache/esoccer_matches.json. Output: site/esoccer/data/safe.json; record in cache/esoccer_safe.json.
`--replay` prints both filters over the cached price log and writes nothing.
"""
from __future__ import annotations

import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache"
BOOK = CACHE / "esoccer_safe.json"
OUT = HERE / "site" / "esoccer" / "data" / "safe.json"
MIN_GP = 20
SPLIT = "2026-12-19T01:11"
# filled from --replay on Dec 29
BACKTEST = dict(
    list80=dict(old=dict(n=914, won=734, cost=0.838, roi=-0.053), new=dict(n=401, won=337, cost=0.836, roi=-0.006)),
    lotta=dict(old=dict(n=128, won=85, cost=0.522, roi=0.232), new=dict(n=58, won=44, cost=0.664, roi=0.117)))


def load(p, default):
    try:
        return json.loads(p.read_text())
    except Exception:  # noqa: BLE001
        return default


def fee(p):
    return 0.07 * p * (1 - p)


def book_ok(q):
    qs = [q.get(k) or {} for k in ("pa", "pt", "pb")]
    if any(not x.get("ask") or not x.get("bid") or x["bid"] <= 0.01 or x["ask"] >= 0.99 or x["ask"] - x["bid"] > 0.0601 for x in qs):
        return False
    return 0.97 <= sum(x["ask"] for x in qs) <= 1.15


def picks(m, q, gp):
    """Filters met by match m at prices q; win = results that pay."""
    if not book_ok(q) or min(gp[m["a"]], gp[m["b"]]) < MIN_GP:
        return []
    out = []
    base = dict(id=m["id"], start=m["start"], tour=m.get("tour"))
    for me, opp, side, mine, rival in ((m["a"], m["b"], "A", q["pa"], q["pb"]), (m["b"], m["a"], "B", q["pb"], q["pa"])):
        no = round(1 - rival["bid"], 2)
        if 0.80 <= no < 0.90:
            out.append(dict(base, rule="list80", player=me, opp=opp, win=side + "T", ask=no))
        if me == "Lotta" and opp == "Demi" and 0.35 <= mine["ask"] < 0.95:
            out.append(dict(base, rule="lotta", player=me, opp=opp, win=side, ask=mine["ask"]))
    return out


def result(p, res):
    won = res in p["win"]
    c = p["ask"] + fee(p["ask"])
    return won, round(((1 if won else 0) - c) / c, 3)


def summary(xs):
    n = len(xs)
    return dict(n=n, won=sum(x["won"] for x in xs), cost=round(sum(x["ask"] for x in xs) / n, 3) if n else None,
                roi=round(sum(x["pnl"] for x in xs) / n, 3) if n else None)


def settled(M):
    return sorted((m for m in M.values() if m.get("res")), key=lambda m: (m["start"], m["id"]))


def replay():
    M, P, gp, out = load(CACHE / "esoccer_matches.json", {}), load(CACHE / "esoccer_prices.json", {}), Counter(), []
    for m in settled(M):
        for p in picks(m, P.get(m["id"]) or {}, gp):
            p["won"], p["pnl"] = result(p, m["res"])
            out.append(p)
        gp.update((m["a"], m["b"]))
    print({r: dict(old=summary([p for p in out if p["rule"] == r and p["start"] < SPLIT]),
                   new=summary([p for p in out if p["rule"] == r and p["start"] >= SPLIT])) for r in ("list80", "lotta")})


def main():
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()[:16]
    M, book, live = load(CACHE / "esoccer_matches.json", {}), load(BOOK, {}), []
    gp = Counter(x for m in settled(M) for x in (m["a"], m["b"]))
    for m in sorted(M.values(), key=lambda m: m["start"]):
        if m.get("res") or m["status"] != "open" or m["start"] <= now_iso:
            continue
        for p in picks(m, m, gp):
            live.append(p)
            k = f'{p["rule"]}|{p["id"]}'
            book[k] = dict(p, last=now_iso)   # the last price seen before kick-off is the one on record
    for b in book.values():
        r = (M.get(b["id"]) or {}).get("res")
        if "won" not in b and r:
            b["won"], b["pnl"] = result(b, r)
    BOOK.write_text(json.dumps(book, separators=(",", ":")))
    done = [b for b in book.values() if "won" in b]
    OUT.write_text(json.dumps(dict(generatedAt=now.isoformat(timespec="seconds"), picks=live, backtest=BACKTEST,
                                   record={r: summary([b for b in done if b["rule"] == r]) for r in ("list80", "lotta")}),
                              separators=(",", ":")))
    print(f"OK eSoccer filters: {len(live)} open, {len(done)} settled")


if __name__ == "__main__":
    replay() if "--replay" in sys.argv else main()
