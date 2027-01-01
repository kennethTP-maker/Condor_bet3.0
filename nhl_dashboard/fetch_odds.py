#!/usr/bin/env python3
"""
Sharp-book comparison log: sportsbook moneylines (The Odds API, Pinnacle first) next to Kalshi's game-winner prices.

Every run (each 20 min, GitHub Actions) it stores, for upcoming games:
  * the bookmakers' h2h odds and the no-vig ("fair") probability from Pinnacle (or the book consensus if Pinnacle is missing)
  * Kalshi's open game-winner markets of the same league (ask / bid per team)
Results are added later when Kalshi settles. After a few days this lets us test whether buying on Kalshi when it is
cheaper than the sharp fair price wins money (the backtest decides before anything is shown as a pick).

Credits: 1 per sport per odds call (h2h, bookmakers listed). The free /events list gates the calls (see SPORTS below).
Needs the ODDS_API_KEY secret; without it the script does nothing.
Tests: `python fetch_odds.py --offline` replays the saved copies in cache/odds_raw (no API calls, no credits).
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
LOG = HERE / "cache" / "odds_log.json"
RAW = HERE / "cache" / "odds_raw"   # copy of the last API answer per sport (tests/simulations use it: 0 credits)
ODDS = "https://api.the-odds-api.com/v4"
KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
BOOKS = "pinnacle,lowvig,betonlineag,fanduel,draftkings,betmgm"
SPORTS = {  # The Odds API sport key -> Kalshi game-winner series
    "basketball_nba": "KXNBAGAME",
    "icehockey_nhl": "KXNHLGAME",
    "basketball_ncaab": "KXNCAAMBGAME",
    "basketball_wncaab": "KXNCAAWBGAME",
    "basketball_euroleague": "KXEUROLEAGUEGAME",
    "americanfootball_nfl": "KXNFLGAME",
    "americanfootball_ncaaf": "KXNCAAFGAME",
    "soccer_epl": "KXEPLGAME",
    "soccer_spain_la_liga": "KXLALIGAGAME",
    "soccer_uefa_champs_league": "KXUCLGAME",
    "soccer_uefa_europa_league": "KXUELGAME",
    "soccer_italy_serie_a": "KXSERIEAGAME",
    "soccer_germany_bundesliga": "KXBUNDESLIGAGAME",
    "soccer_france_ligue_one": "KXLIGUE1GAME",
    "soccer_efl_champ": "KXEFLCHAMPIONSHIPGAME",
    "soccer_netherlands_eredivisie": "KXEREDIVISIEGAME",
    "soccer_portugal_primeira_liga": "KXLIGAPORTUGALGAME",
    "soccer_mexico_ligamx": "KXLIGAMXGAME",
    "icehockey_sweden_hockey_league": "KXSHLGAME",
    "mma_mixed_martial_arts": "KXUFCFIGHT",
    "boxing_boxing": "KXBOXING",
}
# credit budget: the /events list is free, so odds (1 credit) are only bought for sports with games in the next 36 h:
# every run (20 min) when a game starts within 3 h, every 2 h otherwise. Stops buying below MIN_LEFT credits.
MIN_LEFT = 1500
# Jan 1: December's 20,000 credits ran out on the 24th and Line Shop went blind for a week. The credits renew on the 1st
# (UTC), so this script leaves SHOP_DAY credits for every day left in the month to fetch_lines.py.
SHOP_DAY = 250


def keep(now):
    nxt = (now.replace(day=28) + timedelta(days=4)).replace(day=1)
    return max(MIN_LEFT, SHOP_DAY * (nxt.date() - now.date()).days)


def get(url, headers=None, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "radar-odds/1.0", "Accept": "application/json", **(headers or {})})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read().decode()), dict(r.headers)
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def fair(outcomes):
    """No-vig probabilities from decimal odds."""
    inv = {o["name"]: 1 / o["price"] for o in outcomes if o.get("price")}
    s = sum(inv.values())
    return {k: round(v / s, 4) for k, v in inv.items()} if s else {}


def main():
    offline = "--offline" in sys.argv or os.environ.get("ODDS_OFFLINE") == "1"
    key = os.environ.get("ODDS_API_KEY", "").strip()
    if not key and not offline:
        print("odds: no ODDS_API_KEY, skipped", file=sys.stderr)
        return
    now = datetime.now(timezone.utc)
    left = None
    try:
        log = json.loads(LOG.read_text()) if LOG.exists() else {}
    except Exception:  # noqa: BLE001
        log = {}
    if offline:   # re-use the saved answers, no API calls, no credits
        active = {f.stem for f in RAW.glob("*.json")}
    else:
        active, hdr = get(f"{ODDS}/sports?" + urllib.parse.urlencode({"apiKey": key}))   # free call
        active = {s["key"] for s in active if s.get("active")}
        left = hdr.get("x-requests-remaining") or hdr.get("X-Requests-Remaining")   # known before the first purchase
    meta = log.setdefault("_meta", {})
    why = {}
    for sport, series in SPORTS.items():
        if sport not in active:
            why[sport] = "off-season"
            continue
        if not offline:
            try:
                evs, _ = get(f"{ODDS}/sports/{sport}/events?" + urllib.parse.urlencode({"apiKey": key}))   # free call
            except Exception as e:  # noqa: BLE001
                print(f"events {sport}: {e}", file=sys.stderr)
                continue
            mins = [(datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00")) - now).total_seconds() / 60 for e in evs]
            mins = [m for m in mins if 0 < m < 36 * 60]
            if not mins:
                why[sport] = f"no games in 36h ({len(evs)} listed)"
                continue
            last = meta.get(sport)
            every = 15 if min(mins) <= 180 else 115
            if last and (now - datetime.fromisoformat(last)).total_seconds() / 60 < every:
                why[sport] = "not due"
                continue
            why[sport] = f"bought ({len(mins)} games in 36h)"
            if left is not None and int(float(left)) < keep(now):
                print(f"odds: only {left} credits left, {keep(now)} kept for Line Shop: stop buying", file=sys.stderr)
                break
        try:
            if offline:
                data = json.loads((RAW / f"{sport}.json").read_text())["data"]
            else:
                data, hdr = get(f"{ODDS}/sports/{sport}/odds?" + urllib.parse.urlencode(
                    {"apiKey": key, "bookmakers": BOOKS, "markets": "h2h,totals" if sport.startswith("soccer_") else "h2h",
                     "oddsFormat": "decimal"}))   # soccer: + totals (1 more credit) to anchor the Soccer Props model
                left = hdr.get("x-requests-remaining") or hdr.get("X-Requests-Remaining") or left
                meta[sport] = now.isoformat(timespec="minutes")
                RAW.mkdir(parents=True, exist_ok=True)
                (RAW / f"{sport}.json").write_text(json.dumps(dict(t=now.isoformat(timespec="minutes"), data=data), separators=(",", ":")))
        except Exception as e:  # noqa: BLE001
            print(f"odds {sport}: {e}", file=sys.stderr)
            continue
        for ev in data:
            if ev["commence_time"][:16] <= now.isoformat()[:16]:
                continue
            books, tots = {}, {}
            for b in ev.get("bookmakers", []):
                for m in b.get("markets", []):
                    if m["key"] == "h2h":
                        books[b["key"]] = {o["name"]: o["price"] for o in m["outcomes"]}
                    elif m["key"] == "totals":   # {line: no-vig P(over)} per book
                        ou = {}
                        for o in m["outcomes"]:
                            ou.setdefault(o.get("point"), {})[o["name"]] = o["price"]
                        tots[b["key"]] = {str(pt): fair([{"name": k, "price": v} for k, v in x.items()]).get("Over")
                                          for pt, x in ou.items() if pt is not None and len(x) == 2}
            if not books:
                continue
            sharp = "pinnacle" if "pinnacle" in books else None
            fp = fair([{"name": k, "price": v} for k, v in books[sharp].items()]) if sharp else {}
            if not fp:   # consensus of the books' no-vig probabilities
                acc = {}
                for o in books.values():
                    for k, v in fair([{"name": a, "price": b} for a, b in o.items()]).items():
                        acc.setdefault(k, []).append(v)
                fp = {k: round(sum(v) / len(v), 4) for k, v in acc.items()}
            e = log.setdefault(ev["id"], dict(sport=sport, series=series, start=ev["commence_time"], home=ev["home_team"],
                                              away=ev["away_team"], first=None))
            snap = dict(t=now.isoformat(timespec="minutes"), fair=fp, src=sharp or "consensus", books=books)
            tsrc = "pinnacle" if tots.get("pinnacle") else next(iter(tots), None)
            if tsrc:
                snap["tot"] = {k: v for k, v in tots[tsrc].items() if v}
                snap["totSrc"] = tsrc
            if not e.get("first"):
                e["first"] = snap
            e["last"] = snap   # the last snapshot before the start = closing sharp line
        # Kalshi game-winner markets of the same league (open)
        if offline:
            continue
        try:
            ks, cur = [], None
            for _ in range(5):
                q = {"series_ticker": series, "status": "open", "limit": 1000}
                if cur:
                    q["cursor"] = cur
                d, _ = get(f"{KALSHI}/markets?" + urllib.parse.urlencode(q))
                ks += d.get("markets", [])
                cur = d.get("cursor")
                if not cur:
                    break
            kal = log.setdefault("_kalshi", {})
            for m in ks:
                k = kal.setdefault(m["ticker"], dict(series=series, ev=m["event_ticker"], team=m.get("yes_sub_title") or m.get("title"),
                                                     title=m.get("title"), close=m.get("close_time"), snaps=[]))
                snap = [now.isoformat(timespec="minutes"), m.get("yes_ask_dollars"), m.get("yes_bid_dollars")]
                if not k["snaps"] or k["snaps"][-1][1:] != snap[1:]:
                    k["snaps"] = (k["snaps"] + [snap])[-40:]
        except Exception as e:  # noqa: BLE001
            print(f"kalshi {series}: {e}", file=sys.stderr)
    # keep 30 days
    cut = (now - timedelta(days=30)).isoformat()[:16]
    log = {k: v for k, v in log.items() if k in ("_kalshi", "_meta") or v.get("start", "")[:16] >= cut}
    log["_kalshi"] = {k: v for k, v in log.get("_kalshi", {}).items() if (v.get("close") or "9")[:16] >= cut}
    if offline:
        print(f"offline test OK: {sum(1 for k in log if not k.startswith('_'))} games (log not written)", file=sys.stderr)
        return
    LOG.parent.mkdir(parents=True, exist_ok=True)
    LOG.write_text(json.dumps(log, separators=(",", ":")))
    n = sum(1 for k in log if not k.startswith("_"))
    print("odds sports: " + "; ".join(f"{k.split('_', 1)[1]}={v}" for k, v in why.items()), file=sys.stderr)
    print(f"OK odds log: {n} games, {len(log['_kalshi'])} Kalshi markets · credits left {left}", file=sys.stderr)


if __name__ == "__main__":
    main()
