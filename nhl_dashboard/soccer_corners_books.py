#!/usr/bin/env python3
"""
Sportsbook corners (The Odds API "alternate_totals_corners") for the Soccer Props Radar.

Kalshi lists corners only for the Premier League, La Liga and the Champions League, a couple of days ahead. The books
(DraftKings, FanDuel, BetMGM, BetRivers, Bovada, Fanatics, Caesars, Pinnacle, Paddy Power, ESPN Bet) list match
corners for every league we follow. One call per match covers all 10 books (= 1 credit): one snapshot within 30 h of
kickoff and one in the last 3 h. Daily cap CORNERS_DAILY (default 120 credits); stops below MIN_LEFT credits.
Needs ODDS_API_KEY; without it the saved snapshots are re-used.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

from soccer_books import ODDS, _get, BOOK_NAME

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "soccer_corners_books.json"
BOOKS = "draftkings,fanduel,betmgm,betrivers,bovada,fanatics,williamhill_us,pinnacle,paddypower,espnbet"
MARKET = "alternate_totals_corners"
DAILY = int(os.environ.get("CORNERS_DAILY", "120"))
MIN_LEFT = 3000
BOOK_NAME = {**BOOK_NAME, "espnbet": "ESPN Bet"}


def load():
    try:
        return json.loads(CACHE.read_text())
    except Exception:  # noqa: BLE001
        return {}


def parse(d):
    """{book: {line: [over price, under price or None]}} (half and whole lines as given)."""
    out = {}
    for b in d.get("bookmakers", []):
        for m in b.get("markets", []):
            if m.get("key") != MARKET:
                continue
            for o in m.get("outcomes", []):
                if o.get("point") is None or not o.get("price"):
                    continue
                x = out.setdefault(b["key"], {}).setdefault(str(float(o["point"])), [None, None])
                x[0 if o["name"].lower().startswith("over") else 1] = float(o["price"])
    return out


def snapshot(sports, hours=30):
    """sports = {league code: odds sport key}. Buys the due snapshots and returns the cache."""
    C = load()
    C.setdefault("ev", {})
    meta = C.setdefault("meta", {})
    key = os.environ.get("ODDS_API_KEY", "").strip()
    now = datetime.now(timezone.utc)
    if not key:
        print("corner books: no ODDS_API_KEY, re-using saved snapshots", file=sys.stderr)
        return C
    if meta.get("day") != now.date().isoformat():
        meta.update(day=now.date().isoformat(), spent=0)
    left, bought = None, 0
    for lg, sport in sports.items():
        try:
            evs, rem, _ = _get(f"{ODDS}/sports/{sport}/events?" + urllib.parse.urlencode({"apiKey": key}))   # free
            left = rem or left
        except Exception as e:  # noqa: BLE001
            print(f"corner books events {sport}: {e}", file=sys.stderr)
            continue
        for ev in evs:
            st = datetime.fromisoformat(ev["commence_time"].replace("Z", "+00:00"))
            hrs = (st - now).total_seconds() / 3600
            if not 0 < hrs < hours:
                continue
            rec = C["ev"].setdefault(ev["id"], dict(league=lg, home=ev["home_team"], away=ev["away_team"], start=ev["commence_time"], snaps={}))
            rec.update(start=ev["commence_time"])
            which = "late" if hrs <= 3 else "early"
            if which in rec["snaps"]:
                continue
            if meta["spent"] >= DAILY or (left is not None and int(float(left)) < MIN_LEFT):
                break
            try:
                d, rem, last = _get(f"{ODDS}/sports/{sport}/events/{ev['id']}/odds?" + urllib.parse.urlencode(
                    {"apiKey": key, "bookmakers": BOOKS, "markets": MARKET, "oddsFormat": "decimal"}))
            except Exception as e:  # noqa: BLE001
                print(f"corner books odds {ev['id']}: {e}", file=sys.stderr)
                continue
            left = rem or left
            meta["spent"] += int(float(last or 0))
            bought += 1
            rec["snaps"][which] = dict(t=now.isoformat(timespec="minutes"), books=parse(d))
    cut = (now - timedelta(days=4)).isoformat()
    C["ev"] = {k: v for k, v in C["ev"].items() if v["start"] >= cut}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(C, separators=(",", ":")))
    print(f"corner books: +{bought} snapshots, {meta['spent']} credits today, {left} left", file=sys.stderr)
    return C


def latest(rec):
    s = rec.get("snaps", {})
    return s.get("late") or s.get("early")
