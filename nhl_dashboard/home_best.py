#!/usr/bin/env python3
"""Home page ranking: which apps are making money right now, from each app's own live record (real prices, fee included).

An app is listed only while its record is in profit, so apps enter and leave by themselves. Written to
site/home/data/best.json and called at the end of combos.py (the last data script of the run)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "site" / "home" / "data" / "best.json"
FEW = 50        # under this many bets the app is marked "few bets yet" and ranks after the proven ones
SHOW = 10       # fewer than this: not listed


def load(p):
    return json.loads((HERE / p).read_text())


def bets(sport, ok):
    """(won, n, profit per $1 summed) of the settled picks of one radar, fee included."""
    w = n = 0
    u = 0.0
    for x in load(f"cache/picks_{sport}.json").values():
        a = x.get("ask")
        if x.get("status") == "settled" and x.get("won") in (True, False) and a and ok(x, a):
            n += 1
            w += x["won"]
            u += (1 / (a + 0.07 * a * (1 - a)) if x["won"] else 0) - 1
    return w, n, u


def top3():
    d = load("site/top3/data/top3.json")
    rs = [d["record"]["live"]] + ([d["women"]["record"]["live"]] if d.get("women") else [])   # both sports together
    return sum(r["won"] for r in rs), sum(r["n"] for r in rs), sum(r["pnl"] for r in rs)


def cs2():
    r = load("site/cs2/data/fan.json")["record"]["star"]
    return r["won"], r["n"], r["pnl"]


def parlays():
    r = load("site/parlays/data/parlays.json")["track"]["all"]
    return r["won"], r["settled"], r["pnl"]


def ladder():
    r = load("site/ladder/data/ladder.json")["summary"]
    return r["goal"], r["attempts"], (r["won"] - r["spent"]) / 5


def soccer():
    r = load("site/soccer/data/soccer.json")["record"]["all"]
    return r["won"], r["n"], r["roi"] * r["n"]


def totals():
    rs = [x for x in load("site/totals/data/totals.json")["record"].values() if x["n"]]
    return sum(x["won"] for x in rs), sum(x["n"] for x in rs), sum(x["usd5"] for x in rs) / 5


def stars():
    rs = load("site/combos/data/combos.json")["props"]["types"]
    return sum(x["won"] for x in rs), sum(x["n"] for x in rs), sum(x["pnl"] for x in rs)


ROWS = [
    ("top3", "eBasketball + women's college", top3),
    ("ebasketball", "⭐ picks: 🔥 at 65–80¢", lambda: bets("ebasketball", lambda x, a: x.get("fire") and 0.65 <= a <= 0.80)),
    ("esoccer", "only the 🔥 picks", lambda: bets("esoccer", lambda x, a: x.get("fire"))),
    ("cs2", "only the ⭐ picks", cs2),
    ("parlays", "a few big parlays made most of it", parlays),
    ("ladder", "ladders that reached $100", ladder),
    ("nba", "all picks", lambda: bets("nba", lambda x, a: True)),
    ("nhl", "all picks", lambda: bets("nhl", lambda x, a: True)),
    ("soccer", "all picks", soccer),
    ("totals", "all rules", totals),
    ("combos", "⭐ Players", stars),
]


def main():
    apps = []
    for id_, what, fn in ROWS:
        try:
            w, n, u = fn()
        except Exception as e:  # noqa: BLE001
            print(f"home best {id_}: {e}")
            continue
        if id_ == "ladder":
            what = f"{w} of {n} reached $100"
        if n >= SHOW and u > 0:
            apps.append(dict(id=id_, what=what, won=w, n=n, hit=round(w / n, 3), roi=round(u / n, 3), usd5=round(5 * u, 2), few=n < FEW))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc).isoformat(timespec="minutes").replace("+00:00", "Z")
    OUT.write_text(json.dumps(dict(generatedAt=now, few=FEW, apps=apps), separators=(",", ":")))
    print("OK home best:", " · ".join(f"{a['id']} {a['won']}/{a['n']} {a['roi']:+.0%}" for a in apps))


if __name__ == "__main__":
    main()
