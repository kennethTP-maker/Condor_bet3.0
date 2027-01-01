#!/usr/bin/env python3
"""
Sportsbook soccer player props (The Odds API) for the Soccer Props Radar.

* Markets: anytime goalscorer, first goalscorer, shots, shots on target, assists.
* Which books: the first run (and every 7 days) probes 20 books on one match and keeps the (up to) 10 that really
  list soccer player props, so each call costs like one region.
* When: one snapshot ~24 h before kickoff and one in the last ~3 h, for leagues that have props (a league that returns
  nothing is skipped for 7 days). Daily credit cap SOCCER_PROPS_DAILY (default 300); stops below MIN_LEFT credits.
* Fair probability per book: Over/Under pairs are de-vigged as a pair. Yes-only lists (goalscorers) are de-vigged with
  the match goal model: the listed players' goal shares may add up to at most 97 % of the goals. Over-only ladders
  (shots, shots on target, assists) lose an assumed 12 % margin; few books list them, so a paper bet there also needs
  our ESPN player model to agree. A best price is judged against the OTHER books' median.
Needs ODDS_API_KEY; without it nothing is bought and the last snapshots are re-used.
"""
from __future__ import annotations

import json
import math
import os
import statistics
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fetch_odds import keep

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "soccer_books.json"
ODDS = "https://api.the-odds-api.com/v4"
MARKETS = ["player_goal_scorer_anytime", "player_first_goal_scorer", "player_shots_on_target", "player_shots", "player_assists"]
STAT_OF = {"player_goal_scorer_anytime": "g", "player_first_goal_scorer": "first", "player_shots_on_target": "sot",
           "player_shots": "sh", "player_assists": "a"}
PROBE_BOOKS = [
    "draftkings,fanduel,betmgm,williamhill_us,fanatics,betrivers,espnbet,bovada,betonlineag,hardrockbet",
    "williamhill,paddypower,skybet,betfair_sb_uk,unibet_uk,betvictor,ladbrokes_uk,coral,pinnacle,onexbet",
]
BOOK_NAME = {"draftkings": "DraftKings", "fanduel": "FanDuel", "betmgm": "BetMGM", "williamhill_us": "Caesars", "fanatics": "Fanatics",
             "betrivers": "BetRivers", "espnbet": "ESPN Bet", "bovada": "Bovada", "betonlineag": "BetOnline", "hardrockbet": "Hard Rock",
             "williamhill": "William Hill", "paddypower": "Paddy Power", "skybet": "Sky Bet", "betfair_sb_uk": "Betfair",
             "unibet_uk": "Unibet", "betvictor": "BetVictor", "ladbrokes_uk": "Ladbrokes", "coral": "Coral", "pinnacle": "Pinnacle",
             "onexbet": "1xBet"}
MIN_LEFT = max(3000, keep(datetime.now(timezone.utc)))   # Jan 1: leaves Line Shop its credits for the month
DAILY = int(os.environ.get("SOCCER_PROPS_DAILY", "300"))
YES_MARGIN = 1.07
OUTLIER = 1.30
LADDER_MARGIN = 1.12   # Over-only ladders (shots, SOT, assists): assumed margin; bets there also need our ESPN model


def _get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "radar-soccer/1.0", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read().decode()), r.headers.get("x-requests-remaining"), r.headers.get("x-requests-last")


def load():
    try:
        return json.loads(CACHE.read_text())
    except Exception:  # noqa: BLE001
        return {}


def snapshot(sports, same_team, kalshi_games):
    """Buy the due snapshots. sports = {league code: odds sport key}; kalshi_games = [(league, home, away, start iso)]."""
    C = load()
    C.setdefault("ev", {})
    C.setdefault("meta", {})
    meta = C["meta"]
    key = os.environ.get("ODDS_API_KEY", "").strip()
    now = datetime.now(timezone.utc)
    if not key:
        print("books: no ODDS_API_KEY, re-using saved snapshots", file=sys.stderr)
        return C
    day = now.date().isoformat()
    if meta.get("day") != day:
        meta.update(day=day, spent=0)
    left = None

    def buy(eid, sport, books):
        nonlocal left
        d, rem, last = _get(f"{ODDS}/sports/{sport}/events/{eid}/odds?" + urllib.parse.urlencode(
            {"apiKey": key, "bookmakers": books, "markets": ",".join(MARKETS), "oddsFormat": "decimal"}))
        left = rem or left
        meta["spent"] = meta.get("spent", 0) + int(float(last or 0))
        return d

    def books_of(d):
        out = {}
        for b in d.get("bookmakers", []):
            n = sum(len(m.get("outcomes", [])) for m in b.get("markets", []))
            if n:
                out[b["key"]] = n
        return out

    if meta.get("npv") != 2:   # v1 skipped whole leagues when one match had no props yet
        meta.update(noProps={}, npv=2)
    no_props = meta.setdefault("noProps", {})   # sport -> until (iso): the 20-book probe found nothing
    for lg, sport in sports.items():
        if no_props.get(sport, "") > now.isoformat():
            continue
        if meta["spent"] >= DAILY or (left is not None and int(float(left)) < MIN_LEFT):
            break
        wanted = [(h, a, s) for (l, h, a, s) in kalshi_games if l == lg]
        if not wanted:
            continue
        try:
            evs, _, _ = _get(f"{ODDS}/sports/{sport}/events?" + urllib.parse.urlencode({"apiKey": key}))   # free
        except Exception as e:  # noqa: BLE001
            print(f"books events {sport}: {e}", file=sys.stderr)
            continue
        for ev in evs:
            st = datetime.fromisoformat(ev["commence_time"].replace("Z", "+00:00"))
            hrs = (st - now).total_seconds() / 3600
            if not 0 < hrs < 26:
                continue
            if not any(same_team(ev["home_team"], h) and same_team(ev["away_team"], a) for h, a, _ in wanted):
                continue   # only matches Kalshi also lists
            rec = C["ev"].get(ev["id"]) or {}
            which = "late" if hrs <= 3 else "early"
            if which in rec.get("snaps", {}):
                continue
            if meta["spent"] >= DAILY or (left is not None and int(float(left)) < MIN_LEFT):
                break
            try:
                probe_due = not meta.get("books") or meta.get("probed", "") < (now - timedelta(days=7)).isoformat()
                if probe_due:   # find the books that list soccer player props
                    found, data = {}, {"bookmakers": []}
                    for grp in PROBE_BOOKS:
                        d = buy(ev["id"], sport, grp)
                        found.update(books_of(d))
                        data["bookmakers"] += d.get("bookmakers", [])
                    if found:
                        meta["books"] = sorted(found, key=lambda b: -found[b])[:10]
                        meta["probed"] = now.isoformat(timespec="minutes")
                    print(f"books probe: {found}", file=sys.stderr)
                    if not found:
                        no_props[sport] = (now + timedelta(days=7)).isoformat()
                        print(f"books: no player props for {sport} at any of 20 books, skipped 7 days", file=sys.stderr)
                        break
                else:
                    data = buy(ev["id"], sport, ",".join(meta["books"]))
            except Exception as e:  # noqa: BLE001
                print(f"books odds {ev['id']}: {e}", file=sys.stderr)
                continue
            if not books_of(data):
                continue   # props not posted yet for this match: try again next run
            lines = {}
            for b in data.get("bookmakers", []):
                for m in b.get("markets", []):
                    for o in m.get("outcomes", []):
                        pl = o.get("description") or ""
                        if pl and o.get("price"):
                            lines.setdefault(b["key"], []).append([m["key"], pl, o["name"], o.get("point"), o["price"]])
            rec.update(league=lg, sport=sport, home=ev["home_team"], away=ev["away_team"], start=ev["commence_time"])
            rec.setdefault("snaps", {})[which] = dict(t=now.isoformat(timespec="minutes"), books=lines)
            C["ev"][ev["id"]] = rec
    cut = (now - timedelta(days=10)).isoformat()
    C["ev"] = {k: v for k, v in C["ev"].items() if v["start"] >= cut}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(C, separators=(",", ":")))
    print(f"books: spent today {meta['spent']}/{DAILY} · {len(C['ev'])} matches saved · credits left {left}", file=sys.stderr)
    return C


def fair_lines(rec, lam_total, norm):
    """Consensus fair probability per (player, stat, line) from the latest snapshot of a match, with the best price.
    Returns {(norm player, stat, line): dict(p, books, best=(book, price), name)} where line = threshold count (1 = 1+)."""
    snaps = rec.get("snaps", {})
    snap = snaps.get("late") or snaps.get("early")
    if not snap:
        return {}, None
    per_book = {}   # (player, stat, n) -> {book: fair p}
    best = {}
    names = {}
    prices = {}     # (player, stat, n) -> {book: Over/Yes price}
    for book, rows in snap["books"].items():
        ou = {}
        yes = {}
        for mk, pl, side, pt, price in rows:
            st = STAT_OF.get(mk)
            if not st:
                continue
            n = 1 if pt is None else int(math.floor(pt) + 1)
            k = (norm(pl), st, n)
            names[k] = pl
            if side in ("Over", "Under"):
                ou.setdefault(k, {})[side] = price
            elif side in ("Yes",) or side == pl:
                yes[k] = price
            if side in ("Over", "Yes") or side == pl:
                prices.setdefault(k, {})[book] = price
                if k not in best or price > best[k][1]:
                    best[k] = (book, price)
        for k, v in ou.items():
            if "Over" in v and "Under" in v:
                a, b = 1 / v["Over"], 1 / v["Under"]
                per_book.setdefault(k, {})[book] = a / (a + b)
            elif "Over" in v:
                yes[k] = v["Over"]
        # yes-only: goalscorers through the match goal model, the rest a flat margin
        sc = {k: 1 / p for k, p in yes.items() if k[1] == "g" and k[2] == 1}
        if sc and lam_total:
            shares = {k: -math.log(max(1e-6, 1 - min(0.99, p))) / lam_total for k, p in sc.items()}
            tot = sum(shares.values())
            scale = min(1.0, 0.97 / tot) if tot > 0.97 * 0.8 else 1 / YES_MARGIN   # incomplete list: flat margin
            for k, s in shares.items():
                per_book.setdefault(k, {})[book] = 1 - math.exp(-s * scale * lam_total)
        fs = {k: 1 / p for k, p in yes.items() if k[1] == "first"}
        tot_first = sum(fs.values())
        for k, p in fs.items():
            per_book.setdefault(k, {})[book] = p / max(tot_first / 0.92, YES_MARGIN)   # ~8 % no-goal / own goals
        for k, p in yes.items():   # Over-only ladders (shots, SOT, assists): margins are big and unknown, so keep the
            if k not in sc and k not in fs and not (k in ou and "Under" in ou[k]):   # vig in: conservative fair %
                per_book.setdefault(k, {})[book] = min(0.99, (1 / p) / LADDER_MARGIN)
    out = {}
    for k, ps in per_book.items():
        b = best.get(k)
        others = [v for bk, v in ps.items() if not b or bk != b[0]]   # judge the best price against the OTHER books
        oprice = [v for bk, v in prices.get(k, {}).items() if not b or bk != b[0]]
        out[k] = dict(p=round(statistics.median(ps.values()), 4), books=len(ps), best=b, name=names.get(k),
                      pOther=round(statistics.median(others), 4) if others else None, nOther=len(others),
                      # a price 30 %+ above the other books is almost always different rules or a stale line
                      out=bool(b and oprice and b[1] / statistics.median(oprice) > OUTLIER))
    return out, snap["t"]
