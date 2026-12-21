#!/usr/bin/env python3
"""Underdog Picks (paper test, separate app): the NBA players our Parlay Radar picks, played as OVER points on Underdog.

Why: on Kalshi the parlay legs are high alt lines (e.g. 30+ points at 30c) that win too rarely. The same players on
Underdog get the normal line (e.g. 24.5). Backtest Dec 3-19 (our legs matched to the Underdog line of that day):
OVER hit 25 of 42 (60%; 60% / 59% in the two halves); points only 17 of 27 (63%). An Underdog 2-pick pays x3, so each
pick must hit 57.7% (3-pick x6: 55.0%; 5-pick x20: 54.9%). 42 picks is far too few: record only.

Inputs: today's parlay legs (cache/parlays.json + cache/parlays_seen.json), Underdog lines from cache/lines/<day>.json
(fetch_lines.py: snapshots 4-8 h and 30-100 min before tip), results from ESPN box scores (lines.box).
Output: site/underdog/data/underdog.json; paper record in cache/underdog_picks.json.
"""
from __future__ import annotations

import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import lines as LS

HERE = Path(__file__).parent
BOOK = HERE / "cache" / "underdog_picks.json"
OUT = HERE / "site" / "underdog" / "data" / "underdog.json"
STATS = {"pts": ("player_points", "points")}
BACKTEST = dict(days="Dec 3–19", n=42, won=25, pts_n=27, pts_won=17)
PAYS = [(2, 3), (3, 6), (5, 20)]   # Underdog standard pick'em payouts (all picks must hit)


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%MZ")


def ud_line(day_files, leg):
    """(line, game, snapshot) of the Underdog OVER line for this leg's player, or None."""
    st = datetime.fromisoformat(leg["start"].replace("Z", "+00:00"))
    day = (st - timedelta(hours=10)).strftime("%Y-%m-%d")
    D = day_files.get(day)
    if D is None:
        f = LS.DIR / f"{day}.json"
        D = day_files[day] = json.loads(f.read_text()) if f.exists() else {}
    name = LS.norm(re.match(r"(.+?) \d+\+", leg["label"]).group(1))
    market = STATS[leg["stat"]][0]
    for g in D.values():
        if abs((datetime.fromisoformat(g["start"].replace("Z", "+00:00")) - st).total_seconds()) > 5400:
            continue
        for which in ("late", "early"):
            s = g["snaps"].get(which)
            if not s:
                continue
            for pl, pt, side, _ in (s.get("props") or {}).get("underdog", {}).get(market, []):
                if side == "Over" and LS.norm(pl) == name and pt is not None:
                    return dict(day=day, player=pl, line=pt, home=g["home"], away=g["away"], start=g["start"], snap=which)
    return None


def main():
    now = datetime.now(timezone.utc)
    try:
        book = json.loads(BOOK.read_text())
    except Exception:  # noqa: BLE001
        book = {}
    try:
        res = json.loads(LS.RES.read_text())
    except Exception:  # noqa: BLE001
        res = {}
    # today's parlay legs (every card version of the last 2 days), NBA points only
    legs = {}
    for f in ("parlays.json", "parlays_seen.json"):
        try:
            C = json.loads((HERE / "cache" / f).read_text())
        except Exception:  # noqa: BLE001
            continue
        for c in C.values():
            if c.get("day", "") < (now - timedelta(days=2)).strftime("%Y-%m-%d"):
                continue
            for l in c["legs"]:
                if l.get("sport") == "NBA" and l.get("stat") in STATS and re.match(r".+? \d+\+", l.get("label", "")):
                    legs.setdefault(l["t"], dict(l, card=c["kind"]))
    files = {}
    for l in legs.values():
        st = datetime.fromisoformat(l["start"].replace("Z", "+00:00"))
        if st <= now:
            continue
        u = ud_line(files, l)
        if not u:
            continue
        k = f"{u['day']}|{LS.norm(u['player'])}|{l['stat']}"
        b = book.get(k)
        if b is None:
            b = book[k] = dict(u, stat=l["stat"], first=iso(now), kalshi=[], cards=[])
        elif "won" not in b:
            b.update(line=u["line"], snap=u["snap"])   # keep the latest Underdog line before tip
        if l["label"] not in b["kalshi"]:
            b["kalshi"].append(l["label"])
        if l["card"] not in b["cards"]:
            b["cards"].append(l["card"])
    # settle with ESPN box scores (3 h after tip)
    for b in book.values():
        if "won" in b or now < datetime.fromisoformat(b["start"].replace("Z", "+00:00")) + timedelta(hours=3):
            continue
        r = (LS.box(b["day"], res) or {}).get("|".join(sorted([b["home"], b["away"]])))
        if not r:
            continue
        v = r["players"].get(LS.norm(b["player"]))
        if v is None:
            b["won"], b["actual"] = None, None   # did not play: void
            continue
        x = v[b["stat"]]
        b["actual"] = x
        b["won"] = None if x == b["line"] else x > b["line"]
    LS.RES.write_text(json.dumps(res, separators=(",", ":")))
    cut = (now - timedelta(days=60)).strftime("%Y-%m-%d")
    book = {k: v for k, v in book.items() if v["day"] >= cut}
    BOOK.parent.mkdir(parents=True, exist_ok=True)
    BOOK.write_text(json.dumps(book, separators=(",", ":")))

    done = sorted([b for b in book.values() if b.get("won") in (True, False)], key=lambda b: b["start"])
    # paper entries: each day, picks in tip-off order grouped into 2-, 3- and 5-pick entries ($1 each)
    entries = {}
    for n, pay in PAYS:
        e = []
        for day in sorted({b["day"] for b in done}):
            xs = [b for b in done if b["day"] == day]
            for i in range(0, len(xs) - n + 1, n):
                w = all(b["won"] for b in xs[i:i + n])
                e.append(w)
        entries[str(n)] = dict(pay=pay, n=len(e), won=sum(e), pnl=round(sum(pay - 1 if w else -1 for w in e), 2))
    byday = {}
    for b in done:
        d = byday.setdefault(b["day"], dict(n=0, won=0))
        d["n"] += 1
        d["won"] += b["won"]
    picks = sorted([b for b in book.values() if "won" not in b and datetime.fromisoformat(b["start"].replace("Z", "+00:00")) > now],
                   key=lambda b: b["start"])
    recent = sorted([b for b in book.values() if "won" in b], key=lambda b: b["start"], reverse=True)[:60]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=iso(now), picks=picks, record=dict(n=len(done), won=sum(b["won"] for b in done)),
                                   entries=entries, byday=byday, recent=recent, backtest=BACKTEST, breakeven={"2": 0.577, "3": 0.550, "5": 0.549}),
                              separators=(",", ":")))
    print(f"OK underdog: {len(picks)} open picks · record {sum(b['won'] for b in done)} of {len(done)}")


if __name__ == "__main__":
    main()
