#!/usr/bin/env python3
"""Top 3 of the day: at most three picks a day, one stake each (site/top3).

Rule: the first 3 eBasketball ⭐ picks (🔥 at 65-80c, same band as picks.STAR) the Analyst publishes for matches that start
between 8 am and midnight, UTC-5. First come, first in: nobody knows at noon what the evening brings, so the page never
ranks a day afterwards. A pick keeps its slot once it is in (picks.py never changes a stored pick).

Dec 30, 2026 replay (cache/picks_ebasketball.json, prices the Analyst saw, fee paid): Dec 1-27, 47 of 57 won, +16%; both halves
positive. All ⭐ picks: 127 of 156, +12%. The ⭐ band was chosen on part of these same days, so only LIVE_SINCE on is a clean test.

Input: cache/picks_ebasketball.json, cache/ebasketball_matches.json. Output: site/top3/data/top3.json (derived, no state of its own).
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from picks import STAR, fee

HERE = Path(__file__).parent
OUT = HERE / "site" / "top3" / "data" / "top3.json"
SLOTS, FROM_HOUR, UTC_OFF = 3, 8, -5
LIVE_SINCE = "2026-12-30"


def local(iso):
    d = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(timezone(timedelta(hours=UTC_OFF)))


def max_price(p):
    """Highest price (cents) at which the pick is still worth it after Kalshi's fee, never above the ⭐ band."""
    c = round(STAR[1] * 100)
    while c > 1 and p - c / 100 - fee(c / 100) < -1e-9:
        c -= 1
    return c / 100


def choose(book):
    days = {}
    for key, x in sorted(book.items(), key=lambda kv: (local(kv[1]["at"]), -(kv[1].get("edge") or 0), kv[0])):
        if not x.get("fire") or not STAR[0] <= (x.get("ask") or 0) <= STAR[1]:
            continue
        s = local(x["start"])
        day = days.setdefault(s.date().isoformat(), [])
        if s.hour >= FROM_HOUR and len(day) < SLOTS:
            day.append((key, x))
    return {d: v for d, v in days.items() if v}


def record(rows):
    done = [r for r in rows if r["status"] == "settled"]
    n, pnl = len(done), sum(r["pnl"] for r in done)
    return dict(n=n, won=sum(r["won"] for r in done), days=len({r["day"] for r in done}), pnl=round(pnl, 3), roi=round(pnl / n, 4) if n else None,
                price=round(sum(r["ask"] for r in done) / n, 4) if n else None)


def main():
    book = json.loads((HERE / "cache" / "picks_ebasketball.json").read_text())
    ms = json.loads((HERE / "cache" / "ebasketball_matches.json").read_text())
    rows = []
    for day, v in sorted(choose(book).items()):
        for i, (key, x) in enumerate(v):
            m = ms.get(key) or {}
            a = x["side"] == "A"
            me, opp = x["label"].rsplit(" wins", 1)[0], (m.get("b") if a else m.get("a")) or next((n for n in x["game"].split(" vs ") if n + " wins" != x["label"]), "?")
            sc = m.get("score")
            rows.append(dict(id=key, day=day, slot=i + 1, start=x["start"], player=me, opp=opp, team=m.get("ta" if a else "tb"), oppTeam=m.get("tb" if a else "ta"),
                             p=x["p"], ask=x["ask"], max=max_price(x["p"]), status=x["status"], won=x.get("won"), pnl=x.get("pnl"),
                             score=(sc if a else sc[::-1]) if sc else None))
    out = dict(generatedAt=datetime.now(timezone.utc).isoformat(timespec="seconds"), slots=SLOTS, fromHour=FROM_HOUR, utcOffset=UTC_OFF, liveSince=LIVE_SINCE,
               record=dict(replay=record([r for r in rows if r["day"] < LIVE_SINCE]), live=record([r for r in rows if r["day"] >= LIVE_SINCE])), picks=rows[-120:])
    try:   # second sport, own slots and own record
        import top3_women
        out["women"] = top3_women.update()
    except Exception as e:  # noqa: BLE001
        print(f"top3 women: {e}", file=sys.stderr)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":"), ensure_ascii=False))
    print(f"OK top3: {out['record']} · women: {(out.get('women') or {}).get('record')}", file=sys.stderr)


if __name__ == "__main__":
    main()
