#!/usr/bin/env python3
"""Top 3, second sport: women's college basketball winners on Kalshi, at most three a day, with their own record.

Rule: each game is looked at once, in the first run inside the last 90 minutes before it starts. If one team asks 60-75c with
a bid-ask gap of 5c or less, that team is the pick, at that price. The first three games of the day (UTC-5) get in.

Jan 2, 2027 replay (cache/odds_log.json prices, results from Kalshi, fee paid): Dec 3 - Jan 1, 22 of 26 won, +22%; halves
10 of 13 (+7%) and 12 of 13 (+37%); every entry time from 15 min to 6 h before the start made money. Small sample, and the
sportsbooks priced these teams about 3 points BELOW Kalshi, so luck is not ruled out: only the live record counts.
Tried the same day and left out: soccer team totals (98 bets, -4%) and eBasketball at 50-65c (first come: 9 of 20 lately, -28%).

State: cache/top3_women.json. Read by top3.py, which writes the page's data.
"""
from __future__ import annotations

import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
STORE = HERE / "cache" / "top3_women.json"
API = "https://api.elections.kalshi.com/trade-api/v2/markets?limit=1000&"
SERIES, BAND, GAP, WINDOW, SLOTS, SINCE = "KXNCAAWBGAME", (0.60, 0.75), 0.05, 90, 3, "2027-01-02"
REPLAY = dict(n=26, won=22, days=13, pnl=5.667, roi=0.218, price=0.6815)
MONTHS = "JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split()


def when(s):
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def norm(s):
    return re.sub(r"[^a-z0-9 ]", "", s.lower().replace("&", "and")).strip()


def get(q):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(API + q, headers={"User-Agent": "radar/1.0"}), timeout=25) as r:
                return json.load(r).get("markets", [])
        except Exception:  # noqa: BLE001
            if i == 3:
                raise
            time.sleep(1.5 * (i + 1))


def sides(game, markets):
    """{team: Kalshi market} of one sportsbook game, or None when the two teams are not matched without doubt."""
    st = when(game["start"])
    days = {f"{t:%y}{MONTHS[t.month - 1]}{t:%d}" for t in (st - timedelta(hours=h) for h in (0, 5, 8))}
    evs = {}
    for m in markets:
        if m["event_ticker"].split("-")[1][:7] not in days:
            continue
        sub = norm(m.get("yes_sub_title") or "")
        hit = [t for t in (game["home"], game["away"]) if sub and (norm(t).startswith(sub) or sub.startswith(norm(t)))]
        if len(hit) == 1:
            evs.setdefault(m["event_ticker"], {}).setdefault(hit[0], m)
    full = [v for v in evs.values() if len(v) == 2]
    return full[0] if len(full) == 1 else None


def enter(book, games, now):
    """Look once at every game that starts within WINDOW minutes; store the pick, or the reason there is none."""
    due = sorted((g for g in games if timedelta(0) < when(g["start"]) - now <= timedelta(minutes=WINDOW) and g["id"] not in book), key=lambda g: (g["start"], g["id"]))
    if not due:
        return
    markets = get(f"series_ticker={SERIES}&status=open")
    for g in due:
        day = (when(g["start"]) - timedelta(hours=5)).date().isoformat()
        row = book[g["id"]] = dict(day=day, start=g["start"], game=f'{g["away"]} @ {g["home"]}', at=now.isoformat(timespec="minutes"))
        two = sides(g, markets)
        if not two:
            row["skip"] = "no market"
            continue
        for team, m in two.items():
            ask, bid = float(m.get("yes_ask_dollars") or 0), float(m.get("yes_bid_dollars") or 0)
            if BAND[0] <= ask <= BAND[1] and ask - bid <= GAP + 1e-9:
                if sum(1 for x in book.values() if x["day"] == day and x.get("t")) >= SLOTS:
                    row["skip"] = "day full"
                    break
                opp = next(t for t in two if t != team)
                row.update(t=m["ticker"], ev=m["event_ticker"], player=m.get("yes_sub_title") or team, opp=two[opp].get("yes_sub_title") or opp,
                           ask=ask, status="open", slot=1 + sum(1 for x in book.values() if x["day"] == day and x.get("t")))
                break
        else:
            row["skip"] = "price"


def settle(book, now):
    op = [x for x in book.values() if x.get("status") == "open" and when(x["start"]) < now]
    if not op:
        return
    res = {m["ticker"]: m for m in get("tickers=" + ",".join(x["t"] for x in op))}
    for x in op:
        r = (res.get(x["t"]) or {}).get("result")
        if r in ("yes", "no"):
            x.update(status="settled", won=r == "yes")
            x["pnl"] = round((1 / (x["ask"] + 0.07 * x["ask"] * (1 - x["ask"])) if x["won"] else 0) - 1, 4)
        elif r or when(x["start"]) < now - timedelta(days=4):   # cancelled, or never settled: stake back
            x.update(status="void", won=None, pnl=0)


def update(now=None):
    """Settle, enter, save; returns the block top3.py puts on the page."""
    now = now or datetime.now(timezone.utc)
    book = json.loads(STORE.read_text()) if STORE.exists() else {}
    log = json.loads((HERE / "cache" / "odds_log.json").read_text())
    games = [dict(id=k, **{f: v[f] for f in ("start", "home", "away")}) for k, v in log.items() if k[0] != "_" and v.get("series") == SERIES]
    for step in (lambda: settle(book, now), lambda: enter(book, games, now)):
        try:
            step()
        except Exception as e:  # noqa: BLE001 - one bad answer from Kalshi must not lose the book
            print(f"top3 women: {e}", file=sys.stderr)
    STORE.write_text(json.dumps(book, separators=(",", ":"), ensure_ascii=False))
    rows = sorted((dict(id=x["ev"], max=BAND[1], **{k: x.get(k) for k in ("t", "day", "slot", "start", "player", "opp", "ask", "status", "won", "pnl")})
                   for x in book.values() if x.get("t")), key=lambda x: (x["day"], x["slot"]))
    done = [x for x in rows if x["status"] == "settled"]
    n, pnl = len(done), sum(x["pnl"] for x in done)
    live = dict(n=n, won=sum(x["won"] for x in done), days=len({x["day"] for x in done}), pnl=round(pnl, 3), roi=round(pnl / n, 4) if n else None)
    return dict(slots=SLOTS, since=SINCE, window=WINDOW, band=BAND, record=dict(replay=REPLAY, live=live), picks=rows[-120:])
