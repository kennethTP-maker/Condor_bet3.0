#!/usr/bin/env python3
"""
Totals Desk: Kalshi over/under (points, goals, games) of every sport, filtered by the price bands that made money in the
study of ~12,000 settled Kalshi totals (Sep 15 – Dec 11, 2026; real pre-game prices, fee included, one bet per team/game).

Lanes:
  main  — bettable: the one rule that was positive in every month (NFL team total OVER at 40–60¢).
  paper — tracked with a paper record before real money: promising mid-price rules, "almost sure" bands, lottos.
  test  — ideas on trial, shown in their own Test tab only (never in Enter): e.g. college OVER when Kalshi's line is
          1–2 points below the sportsbook line (ESPN / DraftKings).
  avoid — bands that lost clearly; shown as a warning only.
Each run lists the open markets that fall in a rule's band (one per game / team, the line closest to the band's middle),
stores them once (first price seen) in cache/totals_picks.json and settles them from Kalshi's result.
"""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
OUT = HERE / "site" / "totals" / "data" / "totals.json"
BOOK = HERE / "cache" / "totals_picks.json"
KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
HDR = json.loads(os.environ.get("KALSHI_HDR", "{}"))
MAX_SPREAD = 0.06
START_BEFORE_OCC = 3.0   # Kalshi's occurrence time is about the end of the game: start ≈ occurrence − 3 h
ENTER_BEFORE = 0.5       # enter at least 30 min before the start

RULES = [
    dict(id="nflteam_over", lane="main", series="KXNFLTEAMTOTAL", side="yes", lo=0.40, hi=0.60, sport="🏈 NFL",
         name="NFL team total · OVER at 40–60¢",
         ev="Study: 100 of 172 team-games won (58%), +10.9%, positive in Oct, Nov and Dec (50–60¢ alone: +14.5%). Unders lost 17%."),
    dict(id="nfltot_over", lane="paper", group="mid", series="KXNFLTOTAL", side="yes", lo=0.50, hi=0.60, sport="🏈 NFL",
         name="NFL game total · OVER at 50–60¢", ev="Study: 58 of 99 games, +6.5% (Oct +, Nov +, Dec flat)."),
    dict(id="nba1q_under", lane="paper", group="mid", series="KXNBA1QTOTAL", side="no", lo=0.50, hi=0.70, sport="🏀 NBA",
         name="NBA 1st quarter · UNDER at 50–70¢", ev="Study: 198 of 310 games (64%), +5.9%, positive in Oct, Nov and Dec. The OVER lost at every price."),
    dict(id="cbb_over", lane="test", group="mid", series="KXNCAAMBTOTAL", side="yes", lo=0.50, hi=0.60, sport="🏀 College",
         name="College basketball total · OVER at 50–60¢", ev="Moved to Test on Dec 13: the first study (92 games) gave +11%, but the full history (~850 games) gives 54% won, −5%. Live: Dec 11 12 of 16, Dec 12 79 of 146 (54%)."),
    dict(id="cfb_over", lane="paper", group="mid", series="KXNCAAFTOTAL", side="yes", lo=0.30, hi=0.40, sport="🏈 College",
         name="College football total · OVER at 30–40¢", ev="Study: 35 of 76, +25% (both halves +)."),
    dict(id="nba1h_safe", lane="paper", group="safe", series="KXNBA1HTOTAL", side="any", lo=0.85, hi=0.92, sport="🏀 NBA",
         name="NBA 1st half · almost sure (85–92¢)", ev="Study: 76 of 83 games (92%), +2.9%."),
    dict(id="atp_safe", lane="paper", group="safe", series="KXATPGTOTAL", side="any", lo=0.85, hi=0.92, sport="🎾 ATP",
         name="Tennis ATP games · almost sure (85–92¢)", ev="Study: 60 of 66 (91%), +2.1%."),
]
# Test tab (record only, never in Enter): Kalshi's 50c line vs the sportsbook total (ESPN scoreboard, DraftKings).
TESTS = [
    # Dec 20: cbb_book (Dec 12-19: 89 of 155, +5%) narrowed to its winning part -> cbb_fresh. Same 155 picks split in
    # two halves: first seen <=12 h before tip, volume >= $500 and the line >= 1 pt under the book: 33 of 43 (77%), +40%
    # (+31% / +47%); first seen 12 h+ before tip -15%, no volume -24%, line at/above the book 6 of 21.
    dict(id="cbb_fresh", lane="test", kind="book", series="KXNCAAMBTOTAL", side="yes", lo=0.40, hi=0.65, dmin=-2.0, dmax=-0.75,
         maxLead=12, minVol=500, minBelow=1.0, onePerGame=True,
         sport="🏀 College", name="College basketball · OVER when Kalshi is 1–2 pts below the sportsbook (fresh lines only)",
         ev="Only within 12 h of tip, $500+ traded on Kalshi, and the line you buy 1+ pt under the sportsbook. "
            "Dec 12–19 replay: 33 of 43 won (77%), +40%, both halves positive. The same idea without these filters: 89 of 155, +5%. "
            "Few days: record only."),
    dict(id="nba_book", lane="test", kind="book", book="nba", series="KXNBATOTAL", side="yes", lo=0.40, hi=0.65, dmin=-2.0, dmax=-0.75,
         sport="🏀 NBA", name="NBA game total · OVER when Kalshi is 1–2 pts below the sportsbook",
         ev="Study (NBA games matched to the sportsbook line): 20 of 35 won (57%), +10%. Few games: record only."),
    dict(id="nfl_hot_td", lane="test", kind="hot_td", series="KXNFLTD", side="yes", lo=0.20, hi=0.95, streak=3, per_market=True,
         sport="🏈 NFL", name="NFL anytime TD · HOT player (scored in each of his last 3+ games) at 20–95¢",
         ev="Study (2026 season, full ESPN game logs): 78 bets, every price band positive (20–35¢ +4%, 35–50¢ +21%, 50–65¢ +8%, "
            "65–95¢ +7%), about +10% overall. Few bets and December flat: record only. Cheap TDs (<20¢) lose 12–31% in every band."),
    dict(id="soc_tcorners", lane="test", series="KXEPLTCORNERS", multi=["KXEPLTCORNERS", "KXLALIGATCORNERS", "KXUCLTCORNERS"], team=True,
         side="yes", lo=0.40, hi=0.50, sport="⚽ Soccer", name="Soccer team corners · YES at 40–50¢ (EPL, LaLiga, UCL)",
         ev="Study (281 games, Aug–Dec): 233 team-games, 54% won, +13% (40–45¢ +25%, 45–50¢ +7%), positive in Oct, Nov, Dec and in all 3 leagues. "
            "Fragile: on the most-traded lines it drops to +1–16%, and 50–55¢ lost 10%."),
    dict(id="soc_team_under", lane="test", series="KXEPLTEAMTOTAL", team=True,
         multi=["KXEPLTEAMTOTAL", "KXLALIGATEAMTOTAL", "KXSERIEATEAMTOTAL", "KXBUNDESLIGATEAMTOTAL", "KXLIGUE1TEAMTOTAL", "KXUCLTEAMTOTAL", "KXMLSTEAMTOTAL", "KXLIGAMXTEAMTOTAL"],
         side="no", lo=0.60, hi=0.75, sport="⚽ Soccer", name="Soccer team goals · UNDER at 60–75¢",
         ev="Study (752 games, 8 leagues, Aug–Dec): 626 team-games, ~70% won, +4%, positive in Oct, Nov and Dec and in 6 of 8 leagues. Small edge."),
    dict(id="rl_dog", lane="test", series="KXRLGAME", side="yes", lo=0.20, hi=0.40, occ_h=4.0, winner=True,
         sport="🚀 Rocket League", name="Rocket League · UNDERDOG at 20–40¢ (match winner)",
         ev="Kalshi's first 40 Rocket League matches (Dec 9–12): favorites at 60–80¢ won only 8 of 16; their underdogs +41%. "
            "Far too few matches to trust: record only."),
]
TD_LOG = HERE / "cache" / "nfl_td_log.json"
ESPN_NFL = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/"


def td_key(name):
    return " ".join(re.sub(r"\b(jr|sr|ii|iii|iv|v)\b", "", re.sub(r"[^a-z ]", "", name.lower().replace("-", " "))).split())


def nfl_td_streaks(now):
    """Player -> games in a row (most recent first) with a rushing/receiving/return TD, from ESPN box scores (cached)."""
    def espn(u):
        req = urllib.request.Request(ESPN_NFL + u, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    try:
        log = json.loads(TD_LOG.read_text())
    except Exception:  # noqa: BLE001
        log = {"games": {}, "through": "20260901"}
    day = datetime.strptime(log["through"], "%Y%m%d").date() - timedelta(days=3)
    while day <= (now - timedelta(hours=5)).date():
        try:
            for e in espn(f"scoreboard?dates={day:%Y%m%d}").get("events", []):
                if e["id"] in log["games"] or not e["status"]["type"]["completed"] or e["season"]["type"] not in (2, 3):
                    continue
                P = {}
                for t in espn(f"summary?event={e['id']}")["boxscore"].get("players", []):
                    for st in t["statistics"]:
                        if st["name"] not in ("rushing", "receiving", "kickReturns", "puntReturns", "interceptions", "defensive", "fumbles"):
                            continue
                        for a in st["athletes"]:
                            k = td_key(a["athlete"]["displayName"])
                            td = int(fnum(a["stats"][st["labels"].index("TD")]) or 0) if "TD" in st["labels"] else 0
                            P[k] = P.get(k, 0) + td
                log["games"][e["id"]] = {"date": e["date"], "p": P}
            log["through"] = f"{day:%Y%m%d}"
        except Exception as ex:  # noqa: BLE001
            print(f"espn nfl {day}: {ex}", file=sys.stderr)
            break
        day += timedelta(days=1)
    TD_LOG.write_text(json.dumps(log, separators=(",", ":")))
    games = {}
    for g in sorted(log["games"].values(), key=lambda g: g["date"]):
        for k, td in g["p"].items():
            games.setdefault(k, []).append(td > 0)
    out = {}
    for k, h in games.items():
        n = 0
        for x in reversed(h):
            if not x:
                break
            n += 1
        out[k] = n
    return out


def hot_td_candidates(rule, mk, now, streaks):
    ms = [m for m in mk if m["ticker"].endswith("-1") and streaks.get(td_key((m.get("yes_sub_title") or "").split(":")[0]), 0) >= rule["streak"]]
    c = candidates(rule, ms, now)
    for x in c:
        name = x["label"].split(":")[0]
        x["label"] = f"{name} TD · {streaks[td_key(name)]} games in a row"
    return c


ESPN = {"cbb": "https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard?groups=50&limit=500",
        "nba": "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?limit=100"}


def norm_team(s):
    s = s.lower().replace("st.", "state").replace("&", "").replace("'", "")
    return re.sub(r"[^a-z ]", "", s).strip()


def sportsbook_totals(now, league="cbb"):
    """Pre-game sportsbook over/unders from ESPN's scoreboard (today and tomorrow, US Eastern dates)."""
    out = []
    for d in (0, 1):
        day = (now - timedelta(hours=5) + timedelta(days=d)).strftime("%Y%m%d")
        try:
            req = urllib.request.Request(f"{ESPN[league]}&dates={day}", headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=30) as r:
                evs = json.loads(r.read().decode()).get("events", [])
        except Exception as e:  # noqa: BLE001
            print(f"espn {league} {day}: {e}", file=sys.stderr)
            continue
        for e in evs:
            c = e["competitions"][0]
            ou = fnum(((c.get("odds") or [{}])[0] or {}).get("overUnder"))
            if ou and c["status"]["type"]["state"] == "pre":
                out.append(([norm_team(x["team"].get("displayName", "")) for x in c["competitors"]], ou))
    return out


def book_candidates(rule, mk, now, book_lines):
    """OVER at the line nearest 50c when Kalshi's 50c line sits dmin..dmax points from the sportsbook total."""
    by_ev = {}
    for m in mk:
        by_ev.setdefault(m["event_ticker"], []).append(m)
    out = []
    for ev, ms in by_ev.items():
        teams = [norm_team(x) for x in re.split(r" vs\.? | at ", NAMES.get(ev, ""))]
        if len(teams) != 2:
            continue
        ou = next((o for names, o in book_lines if all(any(n == t or n.startswith(t + " ") or (len(t.split()[-1]) == 1 and n.startswith(t)) for n in names) for t in teams)), None)
        if ou is None:
            continue
        pts = []
        for m in ms:
            k = fnum(m.get("floor_strike"))
            ask, bid = fnum(m.get("yes_ask_dollars")), fnum(m.get("yes_bid_dollars"))
            if k is not None and ask is not None and bid is not None and 0 < bid < ask < 1 and ask - bid <= MAX_SPREAD:
                pts.append((k, (ask + bid) / 2, m))
        pts.sort(key=lambda x: x[0])
        kl = next((a[0] + (a[1] - 0.5) / (a[1] - b[1]) * (b[0] - a[0]) for a, b in zip(pts, pts[1:]) if a[1] >= 0.5 >= b[1] and a[1] != b[1]), None)
        if kl is None or not rule["dmin"] <= kl - ou < rule["dmax"]:
            continue
        c = candidates(dict(rule, side="yes"), [p[2] for p in pts], now)
        if c:
            x = min(c, key=lambda x: abs(x["price"] - 0.5))
            k = next(p[0] for p in pts if p[2]["ticker"] == x["t"])
            st = datetime.fromisoformat(x["start"].replace("Z", "+00:00"))
            if "maxLead" in rule and (st - now > timedelta(hours=rule["maxLead"]) or (x.get("vol") or 0) < rule["minVol"]
                                      or ou - k < rule["minBelow"]):
                continue
            x["title"] = f"{x['title']} · Kalshi {kl:.1f} vs book {ou:g}"
            out.append(x)
    return sorted(out, key=lambda x: x["start"])


# Daily combos (paper record): 3 college-basketball overs from different games, each line lowered until the over costs
# 70-89c. Study Nov 1 - Dec 11: 21 combos, 65% hit, +20% with a 5% combo margin; 2-leg +7%; any leg at 90c+ lost every time;
# legs at 60-70c lost (-4% to -54%). The combo price shown is the product of the legs (Kalshi's own combo quote may differ).
COMBOS = [dict(id="cbb3_low", series="KXNCAAMBTOTAL", lo=0.70, hi=0.90, mid=0.80, legs=3, sport="🏀 College",
               name="College basketball · 3 overs, each line lowered to 70–89¢",
               ev="Study: 14 of 21 combos hit (65%), +20%. Keep every leg under 90¢ (90¢+ lost every time) and avoid 60–70¢ legs.")]
# Dec 20 test: 2 cbb_fresh legs from different games in one combo. Replay Dec 12-19 (25 legs, one per game): 9 pairs,
# 6 hit, +124% with a 5% combo margin -- far too few to trust, record only.
COMBOS.append(dict(id="cbbfresh2", kind="pair", src="cbb_fresh", legs=2, lane="test", show=False, sport="🏀 College",
                   name="College basketball · 2 fresh-line overs (the test above) in one combo",
                   ev="Dec 12–19 replay: 6 of 9 pairs hit, +124% (5% combo margin). Only 9 pairs: record only, $1 at most."))
# cbb3_mid (legs 60-70c) removed Dec 13: live 3 of 21 combos, -53%.
COMBO_MARGIN = 0.05


def combo_legs(cb, mk, now, used):
    """One over per game, the line whose YES costs 70-89c closest to 80c; games already in an open combo are skipped."""
    best = {}
    for m in mk:
        occ = m.get("occurrence_datetime") or m.get("expected_expiration_time")
        ask, bid = fnum(m.get("yes_ask_dollars")), fnum(m.get("yes_bid_dollars"))
        if not occ or ask is None or bid is None or not 0 < bid < ask < 1 or ask - bid > MAX_SPREAD:
            continue
        if not cb["lo"] <= ask < cb["hi"] or m["event_ticker"] in used:
            continue
        start = datetime.fromisoformat(occ.replace("Z", "+00:00")) - timedelta(hours=START_BEFORE_OCC)
        if now > start - timedelta(hours=ENTER_BEFORE) or start > now + timedelta(hours=30):
            continue
        ev = m["event_ticker"]
        if ev in best and abs(best[ev]["price"] - cb["mid"]) <= abs(ask - cb["mid"]):
            continue
        best[ev] = dict(t=m["ticker"], ev=ev, side="yes", price=ask, label=m.get("yes_sub_title") or m["ticker"],
                        title=game_of(ev), start=iso(start))
    return sorted(best.values(), key=lambda x: x["start"])


AVOID = [
    # Dec 19: lottos removed after losing live
    ("🏀 NBA game total lottos 2–10¢", "live 7 of 175 hit, −49%"),
    ("🏈 NFL team total lottos 10–20¢", "live 8 of 52 hit, −11%"),
    # Dec 16: removed after losing live
    ("🏀 NBA team total cheap UNDER at 20–35¢", "live 4 of 49, −72%"),
    ("🏀 NBA 1st half UNDER at 40–60¢", "live 26 of 53, −6%"),
    ("🏒 NHL team total 'almost sure' 92–98¢", "live 53 of 57, −2%"),
    ("⚽ Soccer team goals OVER at 20–50¢", "−9% to −17% (1,191 bets)"),
    ("🏀 NBA 1st quarter OVER, any price 10–70¢", "−15% to −65%"),
    ("🏈 NFL unders (game and team) at 40–60¢", "−12% to −18%"),
    ("🏀 College basketball unders at 40–60¢", "−17%"),
    ("🏀 College basketball 'almost sure' 92–98¢", "won 84%, −12%"),
    ("🏀 NBA game total OVER at 40–50¢", "−22%"),
    ("🏒 NHL 1st period UNDER at 40–60¢", "−12%"),
    ("⚽ Soccer game total OVER at 40–60¢", "−13%"),
    ("🎾 Tennis WTA 'almost sure' 85–98¢", "won 78–84%, −12%"),
    ("🏈 NFL team total 'almost sure' 85–92¢", "won 77%, −13%"),
    ("🏈 NFL team total lottos 2–10¢", "2 of 193 hit, −67%"),
]


def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def get(path, **q):
    url = f"{KALSHI}/{path}" + ("?" + urllib.parse.urlencode(q) if q else "")
    for i in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "radar-totals/1.0", "Accept": "application/json", **HDR})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception as e:  # noqa: BLE001
            if i == 3:
                print(f"kalshi {path}: {e}", file=sys.stderr)
                return {}
            time.sleep(2 * (i + 1))


def fnum(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def open_markets(series):
    out, cur = [], None
    for _ in range(20):
        q = dict(series_ticker=series, status="open", limit=1000)
        if cur:
            q["cursor"] = cur
        d = get("markets", **q)
        out += d.get("markets", [])
        cur = d.get("cursor")
        if not cur or not d.get("markets"):
            break
    return out


def iso(dt):
    return dt.isoformat(timespec="minutes").replace("+00:00", "Z")


NAMES = {}   # event ticker -> "Georgia Tech vs Florida" (from Kalshi's open events)


def load_names(series):
    cur = None
    for _ in range(10):
        q = dict(series_ticker=series, status="open", limit=200)
        if cur:
            q["cursor"] = cur
        d = get("events", **q)
        for e in d.get("events", []):
            t = (e.get("title") or "").split(":")[0].strip()
            if t:
                NAMES[e["event_ticker"]] = t
        cur = d.get("cursor")
        if not cur or not d.get("events"):
            break


def game_of(event_ticker):
    if event_ticker in NAMES:
        return NAMES[event_ticker]
    """'KXNBA1HTOTAL-26DEC11SASBOS' -> 'SAS @ BOS' (Kalshi puts the away team first)."""
    code = re.sub(r"^\d{2}[A-Z]{3}\d{2}(\d{4})?", "", event_ticker.split("-", 1)[-1])
    if code and len(code) % 2 == 0:
        return f"{code[:len(code)//2]} @ {code[len(code)//2:]}"
    two = {"KC", "TB", "NE", "NO", "SF", "GB", "LV", "LA", "NY", "SA", "GS", "OK", "UT", "PH", "NJ", "DC"}
    if code and len(code) % 2 == 1:   # one 2-letter team code (KCCIN, TBBAL, BALKC)
        k = 2 if code[:2] in two else len(code) - 2
        return f"{code[:k]} @ {code[k:]}"
    return code


def candidates(rule, mk, now):
    """Open markets in the rule's band, one per game (or team), the line closest to the band's middle."""
    best = {}
    for m in mk:
        occ = m.get("occurrence_datetime") or m.get("expected_expiration_time")
        ask, bid = fnum(m.get("yes_ask_dollars")), fnum(m.get("yes_bid_dollars"))
        if not occ or ask is None or bid is None or not 0 < bid < ask < 1 or ask - bid > MAX_SPREAD:
            continue
        start = datetime.fromisoformat(occ.replace("Z", "+00:00")) - timedelta(hours=rule.get("occ_h", START_BEFORE_OCC))
        if now > start - timedelta(hours=ENTER_BEFORE):
            continue
        sides = [("yes", ask), ("no", round(1 - bid, 2))] if rule["side"] == "any" else [(rule["side"], ask if rule["side"] == "yes" else round(1 - bid, 2))]
        team = m["ticker"].split("-")[-1].rstrip("0123456789") if ("TEAM" in rule["series"] or rule.get("team")) else ""
        for side, price in sides:
            if not rule["lo"] <= price < rule["hi"]:
                continue
            key = m["ticker"] if rule.get("per_market") else m["event_ticker"] + team
            mid = (rule["lo"] + rule["hi"]) / 2
            if key in best and abs(best[key]["price"] - mid) <= abs(price - mid):
                continue
            sub = m.get("yes_sub_title") or m.get("title") or m["ticker"]
            label = f"{sub} to win" if rule.get("winner") else sub if side == "yes" else (sub.replace("Over", "Under").replace("over", "under") if "ver" in sub else f"NO · {sub}")
            best[key] = dict(rule=rule["id"], t=m["ticker"], ev=m["event_ticker"], side=side, price=price, label=label,
                             title=game_of(m["event_ticker"]) or m.get("title"), start=iso(start), enterBy=iso(start - timedelta(hours=ENTER_BEFORE)),
                             vol=fnum(m.get("volume_fp") or m.get("volume")))
    return sorted(best.values(), key=lambda x: x["start"])


def main():
    now = datetime.now(timezone.utc)
    try:
        book = json.loads(BOOK.read_text())
    except Exception:  # noqa: BLE001
        book = {}
    series = sorted({s for r in RULES + TESTS for s in r.get("multi", [r["series"]])})
    mk, slug = {}, {}
    for s in series:
        mk[s] = open_markets(s)
        try:
            load_names(s)
        except Exception:  # noqa: BLE001
            pass
        t = (get(f"series/{s}").get("series") or {}).get("title") or "market"
        slug[s] = re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-") or "market"   # Kalshi page: /markets/<series>/<slug>/<event>
        time.sleep(0.3)
    picks = []
    book_lines = {lg: sportsbook_totals(now, lg) for lg in {r.get("book", "cbb") for r in TESTS if r.get("kind") == "book"}}
    streaks = None
    for r in RULES + TESTS:
        if r.get("kind") == "book":
            c = book_candidates(r, mk[r["series"]], now, book_lines[r.get("book", "cbb")])
        elif r.get("kind") == "hot_td":
            if streaks is None:
                streaks = nfl_td_streaks(now) if mk[r["series"]] else {}
            c = hot_td_candidates(r, mk[r["series"]], now, streaks)
        else:
            c = candidates(r, [m for s in r.get("multi", [r["series"]]) for m in mk[s]], now)
        for x in c:
            xs = x["ev"].split("-")[0]
            x["url"] = f"https://kalshi.com/markets/{xs.lower()}/{slug.get(xs, 'market')}/{x['ev'].lower()}"
        picks += c
        for x in c:   # paper record: first price seen
            k = f"{r['id']}|{x['t']}|{x['side']}"
            if r.get("onePerGame") and any(b.get("rule") == r["id"] and b.get("ev") == x["ev"] for b in book.values()):
                continue
            if k not in book:
                book[k] = dict(x, first=iso(now))
    # daily combos: new combos only from games not already in an open (unsettled) combo
    for cb in COMBOS:
        used = {l["ev"] for b in book.values() if b.get("rule") == cb["id"] and "won" not in b for l in b["legs"]}
        if cb.get("kind") == "pair":   # legs = today's open picks of the source test, each game in one pair only
            L = sorted([dict(t=b["t"], ev=b["ev"], side="yes", price=b["price"], label=b["label"], title=b["title"].split(" · ")[0],
                             start=b["start"], url=b.get("url")) for b in book.values()
                        if b.get("rule") == cb["src"] and "won" not in b and b["ev"] not in used
                        and datetime.fromisoformat(b["start"].replace("Z", "+00:00")) - timedelta(hours=ENTER_BEFORE) > now],
                       key=lambda l: l["start"])
            for i in range(0, len(L) - 1, 2):
                legs = L[i:i + 2]
                price = round(min(0.99, math.prod(l["price"] for l in legs) * (1 + COMBO_MARGIN)), 3)
                book["combo|" + "|".join(l["t"] for l in legs)] = dict(
                    rule=cb["id"], combo=True, legs=legs, price=price, start=legs[0]["start"], end=legs[-1]["start"],
                    enterBy=iso(datetime.fromisoformat(legs[0]["start"].replace("Z", "+00:00")) - timedelta(hours=ENTER_BEFORE)),
                    label=" + ".join(f"{l['title']} {l['label'].lower()}" for l in legs), first=iso(now))
            continue
        L = combo_legs(cb, mk.setdefault(cb["series"], []) or open_markets(cb["series"]), now, used)
        for i in range(0, len(L) - cb["legs"] + 1, cb["legs"]):
            legs = L[i:i + cb["legs"]]
            for l in legs:
                l["url"] = f"https://kalshi.com/markets/{cb['series'].lower()}/{slug.get(cb['series'], 'market')}/{l['ev'].lower()}"
            price = round(min(0.99, math.prod(l["price"] for l in legs) * (1 + COMBO_MARGIN)), 3)
            k = "combo|" + "|".join(l["t"] for l in legs)
            book[k] = dict(rule=cb["id"], combo=True, legs=legs, price=price, start=legs[0]["start"], end=legs[-1]["start"],
                           enterBy=iso(datetime.fromisoformat(legs[0]["start"].replace("Z", "+00:00")) - timedelta(hours=ENTER_BEFORE)),
                           label=" + ".join(f"{l['title']} {l['label'].lower()}" for l in legs), first=iso(now))
    # settle
    n = 0
    for k, b in book.items():
        if "won" in b or now < datetime.fromisoformat(b["start"].replace("Z", "+00:00")) + timedelta(hours=3):
            continue
        if n >= 200:
            break
        n += 1
        if b.get("combo"):   # combo: lost as soon as one leg loses, won when every leg won
            for l in b["legs"]:
                if "won" not in l and now >= datetime.fromisoformat(l["start"].replace("Z", "+00:00")) + timedelta(hours=3):
                    m = get(f"markets/{l['t']}").get("market") or {}
                    if m.get("result") in ("yes", "no"):
                        l["won"] = m["result"] == "yes"
                    time.sleep(0.1)
            if any(l.get("won") is False for l in b["legs"]) or all(l.get("won") for l in b["legs"]):
                b["won"] = all(l.get("won") for l in b["legs"])
                b["pnl"] = round((1 - b["price"] if b["won"] else -b["price"]) - fee(b["price"]), 4)
            continue
        m = get(f"markets/{b['t']}").get("market") or {}
        if m.get("result") in ("yes", "no"):
            b["won"] = (m["result"] == "yes") == (b["side"] == "yes")
            b["pnl"] = round((1 - b["price"] if b["won"] else -b["price"]) - fee(b["price"]), 4)
        time.sleep(0.1)
    cut = iso(now - timedelta(days=90))
    book = {k: v for k, v in book.items() if v["start"] >= cut}
    BOOK.parent.mkdir(parents=True, exist_ok=True)
    BOOK.write_text(json.dumps(book, separators=(",", ":")))

    def agg(xs):
        d = [x for x in xs if "won" in x]
        cost = sum(x["price"] + fee(x["price"]) for x in d)
        return dict(n=len(d), won=sum(x["won"] for x in d), pnl=round(sum(x["pnl"] for x in d), 2),
                    roi=round(sum(x["pnl"] for x in d) / cost, 4) if cost else None, open=len(xs) - len(d),
                    usd5=round(sum(5 * x["pnl"] / (x["price"] + fee(x["price"])) for x in d), 2))
    rec = {r["id"]: agg([b for b in book.values() if b["rule"] == r["id"]]) for r in RULES + TESTS + COMBOS}
    # yesterday only (US Eastern day of the game start, UTC-5)
    lday = lambda b: (datetime.fromisoformat(b["start"].replace("Z", "+00:00")) - timedelta(hours=5)).date()
    yday = (now - timedelta(hours=5)).date() - timedelta(days=1)
    ybook = [b for b in book.values() if "won" in b and lday(b) == yday]
    rec_y = {r["id"]: agg([b for b in ybook if b["rule"] == r["id"]]) for r in RULES + TESTS + COMBOS}
    recent_y = sorted(ybook, key=lambda b: b["start"])
    combos = sorted([b for b in book.values() if b.get("combo") and "won" not in b and b["enterBy"] > iso(now)], key=lambda b: b["start"])
    recent = sorted([b for b in book.values() if "won" in b], key=lambda b: b["start"], reverse=True)[:120]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=iso(now), rules=RULES + TESTS, avoid=AVOID, picks=picks, record=rec, recent=recent,
                                   yday=yday.isoformat(), recordY=rec_y, recentY=recent_y,
                                   combos=combos, comboRules=COMBOS,
                                   study="~12,000 settled Kalshi totals, Sep 15 – Dec 11, 2026 · pre-game prices · fee included · one bet per team/game"),
                              separators=(",", ":")))
    print(f"OK totals: {len(picks)} open picks ({sum(1 for p in picks if p['rule'] == 'nflteam_over')} main) · "
          f"{sum(len(v) for v in mk.values())} markets scanned · paper book {len(book)}, settled {n} checked", file=sys.stderr)


if __name__ == "__main__":
    main()
