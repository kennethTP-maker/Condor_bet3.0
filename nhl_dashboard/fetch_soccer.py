#!/usr/bin/env python3
"""
Soccer Props Radar: every Kalshi soccer market (game props AND player props) priced by one match model.

Game props : 1X2, totals, team totals, handicaps (win by 2+…), BTTS, 1st/2nd half winner/total/BTTS/spread,
             correct score, first team to score, corners (shown, no model).
Player props: anytime goalscorer, 2+ goals, first goalscorer (modelled); shots, shots on target, assists,
             score-or-assist, keeper saves (shown with the market price, no model yet).

Model (no paid data, 0 API credits):
  1. Each match gets two expected-goal rates (home, away) fitted to the prices: Pinnacle's no-vig 1X2 from
     cache/odds_log.json when we have it (sharper), otherwise Kalshi's own 1X2, plus Kalshi's totals and BTTS mids.
     Goals ~ Poisson with a small Dixon-Coles low-score correction; halves split 45 % / 55 %.
  2. Every other game prop is priced from that score matrix. Where Kalshi disagrees with its own sister markets
     (e.g. BTTS or "wins by 2+" too cheap for the 1X2+total it shows) we see an edge.
  3. Players: the anytime-goalscorer prices give each player's share of the match goals; shares are rescaled so the
     whole list cannot add up to more than 97 % of the goals (the rest are own goals / players not listed). From the
     share we price anytime, 2+ goals and first goalscorer.
Edges are after Kalshi's fee. Picks are logged on paper (cache/soccer_picks.json) and settled with Kalshi results,
including closing-line value. Nothing is a tip until the Record tab says so.

Usage: python fetch_soccer.py            (live, Kalshi public API)
       python fetch_soccer.py --offline  (re-uses cache/soccer_raw.json, no network)
"""
from __future__ import annotations

import difflib
import json
import math
import os
import re
import sys
import time
import unicodedata

import soccer_books as sb
import soccer_corners_books as scb
import soccer_stats as ss
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
KALSHI = "https://api.elections.kalshi.com/trade-api/v2"
OUT = HERE / "site" / "soccer" / "data" / "soccer.json"
RAW = HERE / "cache" / "soccer_raw.json"
SERIES_CACHE = HERE / "cache" / "soccer_series.json"
PICKS = HERE / "cache" / "soccer_picks.json"
ODDS_LOG = HERE / "cache" / "odds_log.json"
LAMS = HERE / "cache" / "soccer_lam.json"   # last pre-game model per match (frozen once the match starts)
FROZEN = {}

LEAGUES = {  # Kalshi code -> (name, The Odds API key for the Pinnacle anchor, ESPN slug for kickoff / live status)
    "EPL": ("Premier League", "soccer_epl", "eng.1"),
    "LALIGA": ("La Liga", "soccer_spain_la_liga", "esp.1"),
    "SERIEA": ("Serie A", "soccer_italy_serie_a", "ita.1"),
    "BUNDESLIGA": ("Bundesliga", "soccer_germany_bundesliga", "ger.1"),
    "LIGUE1": ("Ligue 1", "soccer_france_ligue_one", "fra.1"),
    "UCL": ("Champions League", "soccer_uefa_champs_league", "uefa.champions"),
    "UEL": ("Europa League", "soccer_uefa_europa_league", "uefa.europa"),
    "MLS": ("MLS", "soccer_usa_mls", "usa.1"),
    "LIGAMX": ("Liga MX", "soccer_mexico_ligamx", "mex.1"),
}
ESPN = "https://site.api.espn.com/apis/site/v2/sports/soccer/{}/scoreboard?dates={}"
_espn = {}


def espn_day(league, day, offline=False):
    """ESPN fixtures of one league on one UTC day: [(home, away, kickoff iso, state pre/in/post)]."""
    k = (league, day)
    if k not in _espn:
        _espn[k] = []
        if not offline:
            try:
                d = get(ESPN.format(LEAGUES[league][2], day.strftime("%Y%m%d")))
                for e in d.get("events", []):
                    c = e["competitions"][0]
                    t = {x["homeAway"]: x["team"]["displayName"] for x in c["competitors"]}
                    _espn[k].append((t.get("home", ""), t.get("away", ""), e["date"], e["status"]["type"]["state"], e["id"]))
            except Exception as e:  # noqa: BLE001
                print(f"espn {league} {day}: {e}", file=sys.stderr)
    return _espn[k]


def espn_match(g, offline=False):
    for dd in (0, -1, 1):
        for h, a, t, state, eid in espn_day(g["league"], g["day"] + timedelta(days=dd), offline):
            if same_team(h, g["homeName"]) and same_team(a, g["awayName"]):
                return dict(start=t.replace("Z", ":00Z") if len(t) == 17 else t, state=state, id=eid)
    return None
# market type -> (group shown on the page, kind). Order = order on the page.
TYPES = {
    "GAME": ("Result", "win"), "TOTAL": ("Goals", "total"), "BTTS": ("Goals", "btts"),
    "TEAMTOTAL": ("Team goals", "teamtotal"), "SPREAD": ("Handicap", "spread"), "FTTS": ("First team to score", "ftts"),
    "1H": ("1st half", "win"), "1HTOTAL": ("1st half", "total"), "1HBTTS": ("1st half", "btts"), "1HSPREAD": ("1st half", "spread"),
    "2H": ("2nd half", "win"), "2HTOTAL": ("2nd half", "total"), "2HBTTS": ("2nd half", "btts"), "2HSPREAD": ("2nd half", "spread"),
    "SCORE": ("Correct score", "score"), "1HSCORE": ("1st half", "score"),
    "CORNERS": ("Corners", "corners"), "TCORNERS": ("Corners", "tcorners"),
    "TEAMSOT": ("Team shots", "info"), "TEAMSHOT": ("Team shots", "info"),
    "GOAL": ("Player goals", "pgoal"), "ANYGOAL": ("Player goals", "pgoal"), "FIRSTGOAL": ("Player goals", "pfirst"),
    "SOA": ("Player other", "pinfo"), "AST": ("Player other", "pinfo"), "SOT": ("Player other", "pinfo"),
    "SHOT": ("Player other", "pinfo"), "SAVE": ("Player other", "pinfo"),
}
STAT_NAME = {"GOAL": "goals", "ANYGOAL": "goals", "SOA": "goal or assist", "AST": "assists", "SOT": "shots on target",
             "SHOT": "shots", "SAVE": "saves", "FIRSTGOAL": "first goal"}
HALF = {"": 1.0, "1H": 0.45, "2H": 0.55}   # share of the match goals per half
RHO = -0.06                                 # Dixon-Coles low-score correction
OWN_GOALS = 0.97                            # listed players can score at most 97 % of the goals
MIN_EDGE, MAX_SPREAD = 0.03, 0.08           # a pick needs +3¢ after fee and a tight book
MAX_GAP = 0.15                              # ...and the model within 15 points of the market mid
MAXG = 10
PSTAT = {"GOAL": "g", "ANYGOAL": "g", "SOT": "sot", "SHOT": "sh", "AST": "a", "SAVE": "sv"}
STATS = None   # (players, name index, position averages) from soccer_stats, set in main()
BOOKS = {}     # sportsbook player-prop snapshots (soccer_books), set in main()
BOOK_STAT = {"GOAL": "g", "ANYGOAL": "g", "FIRSTGOAL": "first", "SOT": "sot", "SHOT": "sh", "AST": "a"}
ESPN_C = None
BOOK_STAT_NAME = {"g": "goals", "sh": "shots", "sot": "shots on target", "a": "assists", "first": "first goal"}
CORNER_MIN_EDGE, CORNER_PRICE = 0.04, (0.50, 0.95)   # corners rule (study Oct–Dec: 42 bets, 88% won, +35%; under 50¢ it was flat)
CORNER_VAR, CORNER_K, CORNER_MIN_GP = 1.3, 5, 4     # variance = 1.3 × mean; form shrunk with 5 league-average matches
CB_MIN_EV, CB_PRICE = 0.05, (1.05, 2.0)   # sportsbook corners over: EV +5% on our model, decimal 1.05–2.00 (= 50–95¢)
CORNERS = None   # (team history, league averages) from soccer_stats.corner_table, set in main()
BOOK_MIN_EV = 0.04   # paper bet at a sportsbook when the best price beats the books' consensus by 4 %


def kfee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def fnum(x):
    try:
        v = float(x)
        return v if v == v else None
    except (TypeError, ValueError):
        return None


def get(url, tries=5):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "radar-soccer/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            if e.code == 429 and i < tries - 1:
                time.sleep(1 + 2 * i)
                continue
            if i == tries - 1:
                raise
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
        time.sleep(1.5 * (i + 1))


def kalshi_series():
    """Which KX<league><type> series exist, with their Kalshi page slug (cached a day: the list is 4000+ series)."""
    now = time.time()
    try:
        c = json.loads(SERIES_CACHE.read_text())
        if now - c["t"] < 86400 and isinstance(c["s"], dict):
            return c["s"]
    except Exception:  # noqa: BLE001
        pass
    d = get(f"{KALSHI}/series?category=Sports")
    want = {f"KX{l}{t}" for l in LEAGUES for t in TYPES}
    s = {x["ticker"]: re.sub(r"[^a-z0-9]+", "-", (x.get("title") or "market").lower()).strip("-") or "market"
         for x in d.get("series", []) if x["ticker"] in want}
    SERIES_CACHE.parent.mkdir(parents=True, exist_ok=True)
    SERIES_CACHE.write_text(json.dumps(dict(t=now, s=s)))
    return s


CORE = ("GAME", "TOTAL", "BTTS", "SPREAD", "TEAMTOTAL", "GOAL", "ANYGOAL", "FIRSTGOAL")
BUDGET = int(os.environ.get("SOCCER_BUDGET", "200"))   # seconds of Kalshi calls per run; the rest is refreshed on the next run (Kalshi rate-limits shared IPs)


def fetch_live():
    """Refresh the stalest series first (core game + goal markets every run), within a time budget.
    Series that were empty are re-checked every 6 h. Everything is merged into cache/soccer_raw.json."""
    series = kalshi_series()
    now = time.time()
    try:
        prev = json.loads(RAW.read_text())
        raw, seen = prev.get("raw", {}), prev.get("seen", {})
    except Exception:  # noqa: BLE001
        raw, seen = {}, {}
    since = int((datetime.now(timezone.utc) - timedelta(days=4)).timestamp())
    try:
        need = {v["t"] for v in json.loads(PICKS.read_text()).values() if "won" not in v}
    except Exception:  # noqa: BLE001
        need = set()

    def prio(s):
        core = any(s.endswith(t) and not s.endswith("1H" + t) and not s.endswith("2H" + t) for t in CORE)
        age = now - seen.get(s, 0)
        if s not in raw and s in seen and age < 6 * 3600:
            return None   # empty last time, not due
        return (0 if core else 1, -age)
    todo = sorted((x for x in series if prio(x) is not None), key=prio)
    t0, done = time.time(), 0
    for s in todo:
        if time.time() - t0 > BUDGET:
            break
        ms, cur, ok = [], None, True
        for _ in range(8):
            q = {"series_ticker": s, "limit": 1000, "min_close_ts": since}
            if cur:
                q["cursor"] = cur
            try:
                d = get(f"{KALSHI}/markets?" + urllib.parse.urlencode(q))
            except Exception as e:  # noqa: BLE001
                print(f"kalshi {s}: {e}", file=sys.stderr)
                ok = False
                break
            ms += d.get("markets", [])
            cur = d.get("cursor")
            time.sleep(0.35)
            if not cur:
                break
        if not ok:
            continue
        done += 1
        seen[s] = now
        keep = ("ticker", "event_ticker", "title", "yes_sub_title", "floor_strike", "strike_type", "yes_ask_dollars",
                "yes_bid_dollars", "last_price_dollars", "volume_fp", "status", "result", "close_time",
                "expected_expiration_time")
        ms = [m for m in ms if m.get("status") in ("active", "open") or m["ticker"] in need]   # settled: only to grade picks
        if ms:
            raw[s] = [{k: m.get(k) for k in keep if m.get(k) not in (None, "")} for m in ms]
        else:
            raw.pop(s, None)
    print(f"kalshi: refreshed {done}/{len(todo)} series in {time.time() - t0:.0f}s ({len(series)} exist)", file=sys.stderr)
    RAW.write_text(json.dumps(dict(t=datetime.now(timezone.utc).isoformat(timespec="minutes"), raw=raw, seen=seen),
                              separators=(",", ":")))
    return raw


# ---------------------------------------------------------------- model
def pois(k, lam):
    return math.exp(-lam) * lam ** k / math.factorial(k)


def matrix(lh, la, rho=RHO):
    ph = [pois(i, lh) for i in range(MAXG + 1)]
    pa = [pois(j, la) for j in range(MAXG + 1)]
    m = [[ph[i] * pa[j] for j in range(MAXG + 1)] for i in range(MAXG + 1)]
    m[0][0] *= 1 - lh * la * rho
    m[0][1] *= 1 + lh * rho
    m[1][0] *= 1 + la * rho
    m[1][1] *= 1 - rho
    s = sum(map(sum, m))
    return [[v / s for v in row] for row in m]


def mprob(M, f):
    return sum(M[i][j] for i in range(MAXG + 1) for j in range(MAXG + 1) if f(i, j))


def game_prob(lh, la, mk, cache):
    """Model probability of YES for a game-prop market, or None when the model does not cover it."""
    kind, half = mk["kind"], mk["half"]
    key = half
    if key not in cache:
        cache[key] = matrix(lh * HALF[half], la * HALF[half], RHO if half == "" else RHO / 2)
    M = cache[key]
    side, x = mk.get("side"), mk.get("line")
    if kind == "win":
        return mprob(M, {"H": lambda i, j: i > j, "A": lambda i, j: j > i, "T": lambda i, j: i == j}[side])
    if kind == "total":
        return mprob(M, lambda i, j: i + j > x)
    if kind == "btts":
        return mprob(M, lambda i, j: i > 0 and j > 0)
    if kind == "teamtotal":
        return mprob(M, (lambda i, j: i > x) if side == "H" else (lambda i, j: j > x))
    if kind == "spread":
        return mprob(M, (lambda i, j: i - j > x) if side == "H" else (lambda i, j: j - i > x))
    if kind == "score":
        h, a = mk["score"]
        return M[h][a] if h <= MAXG and a <= MAXG else 0.0
    if kind == "ftts":
        L = (lh + la) * HALF[half]
        if side == "N":
            return math.exp(-L)
        return (lh if side == "H" else la) / (lh + la) * (1 - math.exp(-L))
    return None


def fit(targets, lh0=1.4, la0=1.1):
    """Least squares on (market, price, weight) over a grid, coarse then fine."""
    if not targets:
        return None, None

    def err(lh, la):
        c = {}
        return sum(w * (game_prob(lh, la, mk, c) - p) ** 2 for mk, p, w in targets)

    best = (1e9, lh0, la0)
    for i in range(2, 41):
        for j in range(2, 41):
            e = err(i / 10, j / 10)
            if e < best[0]:
                best = (e, i / 10, j / 10)
    _, bh, ba = best
    for i in range(-10, 11):
        for j in range(-10, 11):
            lh, la = bh + i / 100, ba + j / 100
            if lh > 0.05 and la > 0.05:
                e = err(lh, la)
                if e < best[0]:
                    best = (e, lh, la)
    e, lh, la = best
    return (round(lh, 3), round(la, 3)), round(math.sqrt(e / sum(w for _, _, w in targets)), 4)


# ---------------------------------------------------------------- parsing
def norm(s):
    s = unicodedata.normalize("NFKD", (s or "").lower()).encode("ascii", "ignore").decode()
    s = s.replace("oe", "o").replace("ue", "u").replace("ae", "a")   # Lillestroem = Lillestrøm, Muenchen = München
    return re.sub(r"[^a-z ]", "", s.replace("-", " ").replace(".", " "))


def same_team(a, b):
    A, B = set(norm(a).split()) - {"fc", "cf", "afc", "sc", "de", "club"}, set(norm(b).split()) - {"fc", "cf", "afc", "sc", "de", "club"}
    return bool(A & B) or norm(a) in norm(b) or norm(b) in norm(a)


def pinnacle_anchor(league, home, away, day):
    """Pinnacle no-vig 1X2 for this match from the sportsbook log (if fetch_odds.py saw it)."""
    try:
        log = json.loads(ODDS_LOG.read_text())
    except Exception:  # noqa: BLE001
        return None
    sport = LEAGUES[league][1]
    for k, e in log.items():
        if k.startswith("_") or e.get("sport") != sport or not e.get("last"):
            continue
        if abs((datetime.fromisoformat(e["start"].replace("Z", "+00:00")).date() - day).days) > 1:
            continue
        if same_team(e["home"], home) and same_team(e["away"], away):
            f = e["last"].get("fair") or {}
            ph, pa, pt = f.get(e["home"]), f.get(e["away"]), f.get("Draw")
            if ph and pa and pt:
                return dict(H=ph, A=pa, T=pt, src=e["last"].get("src"), start=e["start"],
                            tot={float(k): v for k, v in (e["last"].get("tot") or {}).items()})
    return None


MONTHS = {m: i for i, m in enumerate(["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"], 1)}


def parse(raw):
    """Group every market by match and turn it into a normalised record."""
    games = {}
    for s, ms in raw.items():
        m0 = re.match(r"KX(" + "|".join(sorted(LEAGUES, key=len, reverse=True)) + r")(.+)$", s)
        if not m0:
            continue
        league, typ = m0.group(1), m0.group(2)
        if typ not in TYPES:
            continue
        group, kind = TYPES[typ]
        half = "1H" if typ.startswith("1H") else "2H" if typ.startswith("2H") else ""
        for m in ms:
            code = m["event_ticker"].split("-", 1)[1]
            dm = re.match(r"(\d\d)([A-Z]{3})(\d\d)([A-Z]+)$", code)
            if not dm:
                continue
            g = games.setdefault(league + "-" + code, dict(league=league, code=code, teams=dm.group(4), names={},
                                                           day=datetime(2000 + int(dm.group(1)), MONTHS[dm.group(2)], int(dm.group(3))).date(),
                                                           raw=[], exp=[]))
            if m.get("expected_expiration_time") and typ == "GAME":
                g["exp"].append(m["expected_expiration_time"])
            suf = m["ticker"].rsplit("-", 1)[1] if m["ticker"].count("-") >= 2 else ""
            if typ in ("GAME",) and suf != "TIE" and m.get("yes_sub_title"):
                g["names"][suf] = m["yes_sub_title"]
            g["raw"].append((typ, group, kind, half, suf, m))
    out = []
    for gid, g in games.items():
        # home = first team code in the event ticker
        abbrs = list(g["names"])
        pair = next(((h, a) for h in abbrs for a in abbrs if h != a and h + a == g["teams"]), None)
        if not pair:   # no 1X2 market: guess an even split
            pair = (g["teams"][:len(g["teams"]) // 2], g["teams"][len(g["teams"]) // 2:])
        home, away = pair
        g["home"], g["away"] = home, away
        g["homeName"], g["awayName"] = g["names"].get(home, home), g["names"].get(away, away)

        def side_of(code, home=home, away=away):
            base = re.sub(r"\d+$", "", code)   # "MCI3" -> "MCI"; exact match first (Lyon "OL" vs Marseille "OLM")
            if base in (home, away):
                return "H" if base == home else "A"
            for ab, sd in sorted(((home, "H"), (away, "A")), key=lambda x: -len(x[0])):
                if code.startswith(ab):
                    return sd
            return None
        mk_list = []
        for typ, group, kind, half, suf, m in g["raw"]:
            ask, bid = fnum(m.get("yes_ask_dollars")), fnum(m.get("yes_bid_dollars"))
            rec = dict(t=m["ticker"], typ=typ, group=group, kind=kind, half=half, ask=ask, bid=bid,
                       last=fnum(m.get("last_price_dollars")), vol=fnum(m.get("volume_fp")) or 0,
                       status=m.get("status"), result=m.get("result") or "", close=m.get("close_time"))
            strike = fnum(m.get("floor_strike"))
            sub = m.get("yes_sub_title") or m.get("title") or ""
            HN = {"H": g["homeName"], "A": g["awayName"]}
            if kind == "win":
                side = "T" if suf == "TIE" else side_of(suf)
                if not side:
                    continue
                rec.update(side=side, label=("Draw" if side == "T" else HN[side] + " wins") + (f" ({half})" if half else ""))
            elif kind == "total":
                if strike is None:
                    continue
                rec.update(line=strike, label=f"Over {strike:g} goals" + (f" ({half})" if half else ""))
            elif kind == "btts":
                rec.update(label="Both teams score" + (f" ({half})" if half else ""))
            elif kind == "teamtotal":
                side = side_of(suf)
                if not side or strike is None:
                    continue
                rec.update(side=side, line=strike, label=f"{HN[side]} over {strike:g} goals")
            elif kind == "spread":
                side = side_of(suf)
                if not side or strike is None:
                    continue
                rec.update(side=side, line=strike, label=f"{HN[side]} wins by {int(strike + 0.5)}+" + (f" ({half})" if half else ""))
            elif kind == "score":
                sm = re.match(r"^([A-Z]+?)(\d+)([A-Z]+?)(\d+)$", suf)
                if sm and {sm.group(1), sm.group(3)} == {home, away}:
                    sc = {sm.group(1): int(sm.group(2)), sm.group(3): int(sm.group(4))}
                    h, a = sc[home], sc[away]
                else:
                    dd = re.findall(r"(\d+)\s*-\s*(\d+)", sub)
                    if not dd or not re.search(r"tie|draw", sub, re.I) or dd[0][0] != dd[0][1]:
                        continue
                    h = a = int(dd[0][0])
                rec.update(score=[h, a], label=f"{g['homeName']} {h}-{a} {g['awayName']}" + (f" ({half})" if half else ""))
            elif kind == "ftts":
                side = "N" if re.search(r"no ?goal|none", sub, re.I) or suf in ("NONE", "NG", "TIE") else side_of(suf)
                if not side:
                    continue
                rec.update(side=side, label="No goal" if side == "N" else f"{HN[side]} scores first")
            elif kind in ("corners", "tcorners"):
                side = side_of(suf) if kind == "tcorners" else None
                if strike is None:
                    continue
                n = strike if m.get("strike_type") == "greater_or_equal" else strike + 0.5
                rec.update(side=side, line=n, label=(f"{HN[side]} " if side else "") + f"{n:g}+ corners")
            elif kind == "info":
                rec.update(label=sub)
            else:   # player markets
                pl = (m.get("title") or sub).split(":")[0].strip()
                if not pl:
                    continue
                n = 1 if kind == "pfirst" else int(math.floor(strike) + 1) if strike is not None else 1
                if m.get("strike_type") == "greater_or_equal" and strike is not None:
                    n = int(strike)
                rec.update(player=pl, n=n, stat=STAT_NAME.get(typ, typ.lower()),
                           label=f"{pl}: first goalscorer" if kind == "pfirst" else f"{pl}: {n}+ {STAT_NAME.get(typ, typ.lower())}")
            mk_list.append(rec)
        g["mk"] = mk_list
        out.append(g)
    return out


CORNER_ALIAS = {"bilbao": "athletic club", "athletic bilbao": "athletic club", "1 fc koln": "fc cologne", "fc koln": "fc cologne", "koln": "fc cologne", "inter milan": "internazionale", "inter": "internazionale"}


def corner_team(name, league):
    """ESPN team key for a Kalshi team name: exact name, else the single best fuzzy match among teams of that league."""
    T = CORNERS[0]
    n = " ".join(norm(name).split())
    n = CORNER_ALIAS.get(n, n)
    pool = [k for k in T if league in ("UCL", "UEL") or any(x[3] == league for x in T[k])]
    for k in pool:
        if norm(k) == n:
            return k
    cand = [k for k in pool if same_team(k, n)]
    if len(cand) == 1:
        return cand[0]
    sc = sorted(((difflib.SequenceMatcher(None, norm(k), n).ratio(), k) for k in pool), reverse=True)   # closest spelling
    return sc[0][1] if sc and sc[0][0] >= 0.6 and (len(sc) == 1 or sc[0][0] - sc[1][0] >= 0.1) else None


def corner_lam(g):
    """Expected corners (home, away): each side's corners won x the opponent's corners conceded, vs the league average."""
    if not CORNERS:
        return None
    lc = CORNERS[1].get(g["league"])
    hk, ak = corner_team(g["homeName"], g["league"]), corner_team(g["awayName"], g["league"])
    if not lc or not hk or not ak or hk == ak:
        return None
    day = g["start"][:10]
    half = lc / 2

    def form(k):
        xs = [x for x in CORNERS[0][k] if x[0] < day]
        if len(xs) < CORNER_MIN_GP:
            return None
        return ((sum(x[1] for x in xs) + CORNER_K * half) / (len(xs) + CORNER_K),
                (sum(x[2] for x in xs) + CORNER_K * half) / (len(xs) + CORNER_K))
    h, a = form(hk), form(ak)
    if not h or not a:
        return None
    return h[0] * a[1] / half, a[0] * h[1] / half


def p_corners(cl, line):
    """P(total corners > line) for a book half line (9.5 -> 10+) or Kalshi n+ (ceil keeps both right)."""
    L = cl[0] + cl[1]
    return 0.5 * math.erfc((math.ceil(line) - 0.5 - L) / math.sqrt(2 * CORNER_VAR * L))


def corner_books(CB, now):
    """Every upcoming match with sportsbook corners: per half line the best over price, our %, Pinnacle's no-vig % and EV."""
    out = []
    for eid, rec in (CB or {}).get("ev", {}).items():
        st = datetime.fromisoformat(rec["start"].replace("Z", "+00:00"))
        snap = scb.latest(rec)
        if st <= now or not snap or not snap["books"]:
            continue
        g = dict(league=rec["league"], homeName=rec["home"], awayName=rec["away"], start=rec["start"])
        cl = corner_lam(g)
        lines = []
        allL = sorted({float(l) for b in snap["books"].values() for l in b if float(l) % 1 == 0.5})
        for L in allL:
            offers = [(bk, v[str(L)][0]) for bk, v in snap["books"].items() if str(L) in v and v[str(L)][0]]
            if not offers:
                continue
            bk, price = max(offers, key=lambda x: x[1])
            pin = (snap["books"].get("pinnacle") or {}).get(str(L))
            pp = round((1 / pin[0]) / (1 / pin[0] + 1 / pin[1]), 4) if pin and pin[0] and pin[1] else None
            p = round(p_corners(cl, L), 4) if cl else None
            ev = round(p * price - 1, 4) if p is not None else None
            ok = (ev is not None and ev >= CB_MIN_EV and CB_PRICE[0] <= price <= CB_PRICE[1]
                  and (pp is None or abs(p - pp) <= MAX_GAP))
            lines.append(dict(line=L, book=bk, price=price, nb=len(offers), p=p, pin=pp, ev=ev, pick=ok))
        if lines:
            best = max((x for x in lines if x["pick"]), key=lambda x: x["ev"], default=None)
            out.append(dict(id=eid, league=rec["league"], home=rec["home"], away=rec["away"], start=rec["start"], at=snap["t"],
                            clam=[round(cl[0], 2), round(cl[1], 2)] if cl else None, lines=lines, pick=best))
    return sorted(out, key=lambda x: x["start"])


def espn_corners(home, away, start):
    """Total corners of a finished match from the ESPN cache (None until it is there)."""
    day = datetime.fromisoformat(start.replace("Z", "+00:00")).date()
    for G in (ESPN_C or {}).get("games", {}).values():
        tc = G.get("tc")
        if not tc or abs((datetime.fromisoformat(G["d"]).date() - day).days) > 1:
            continue
        if same_team(tc[0][0], home) and same_team(tc[1][0], away):
            return tc[0][1] + tc[1][1]
    return None


def mid(m):
    if m["ask"] is None or m["bid"] is None or m["ask"] <= 0 or m["ask"] >= 1 or m["bid"] <= 0:
        return None
    if m["ask"] - m["bid"] > 0.12:
        return None
    return (m["ask"] + m["bid"]) / 2


def book_match(g):
    for rec in BOOKS.get("ev", {}).values():
        if rec.get("league") != g["league"]:
            continue
        if abs((datetime.fromisoformat(rec["start"].replace("Z", "+00:00")).date() - g["day"]).days) > 1:
            continue
        if same_team(rec["home"], g["homeName"]) and same_team(rec["away"], g["awayName"]):
            return rec
    return None


def kickoff(g, anchor, es):
    if es:
        return es["start"], "espn"
    if anchor and anchor.get("start"):
        return anchor["start"], "books"
    if g["exp"]:   # Kalshi's expected expiration of the 1X2 is ~3 h after kickoff
        e = min(datetime.fromisoformat(x.replace("Z", "+00:00")) for x in g["exp"])
        return (e - timedelta(hours=3)).isoformat().replace("+00:00", "Z"), "approx"
    return datetime(g["day"].year, g["day"].month, g["day"].day, 15, tzinfo=timezone.utc).isoformat().replace("+00:00", "Z"), "approx"


def price_game(g, now=None, offline=False):
    gid = g["league"] + "-" + g["code"]
    live = [m for m in g["mk"] if m["status"] in ("active", "open")]
    named = g["homeName"] != g["home"] and g["awayName"] != g["away"]   # full names known (1X2 market fetched)
    anchor = pinnacle_anchor(g["league"], g["homeName"], g["awayName"], g["day"]) if named else None
    es = espn_match(g, offline) if named else None
    g["start"], g["startSrc"] = kickoff(g, anchor, es)
    now = now or datetime.now(timezone.utc)
    st = datetime.fromisoformat(g["start"].replace("Z", "+00:00"))
    # live = ESPN says so, or past kickoff (45 min early when the time is only estimated)
    g["live"] = bool(es and es["state"] in ("in", "post")) or now >= st - timedelta(minutes=45 if g["startSrc"] == "approx" else 0)
    if g["live"]:   # in-play prices would bend the model: keep the last pre-game fit
        fz = FROZEN.get(gid) or {}
        g.update(lam=fz.get("lam"), rms=fz.get("rms"), anchor=fz.get("anchor"), ntargets=0)
    else:
        targets = []
        if anchor:
            for s_ in "HAT":
                targets.append((dict(kind="win", half="", side=s_), anchor[s_], 3.0))
        else:
            wins = {m["side"]: mid(m) for m in live if m["typ"] == "GAME"}
            if len(wins) == 3 and all(wins.values()):
                tot = sum(wins.values())
                for s_, p in wins.items():
                    targets.append((dict(kind="win", half="", side=s_), p / tot, 2.0))
        for line, p_over in ((anchor or {}).get("tot") or {}).items():   # sharp book total line(s)
            targets.append((dict(kind="total", half="", line=line), p_over, 3.0))
        for m in live:
            if m["typ"] in ("TOTAL", "BTTS", "TEAMTOTAL") and mid(m) is not None:
                targets.append((m, mid(m), 1.0 if m["typ"] != "TEAMTOTAL" else 0.5))
        lam, rms = fit(targets)
        g.update(lam=lam, rms=rms, anchor=(anchor or {}).get("src") or ("kalshi" if lam else None), ntargets=len(targets))
        if lam:
            FROZEN[gid] = dict(lam=lam, rms=rms, anchor=g["anchor"], start=g["start"], t=now.isoformat(timespec="minutes"))
    cache, lam = {}, g["lam"]
    # player goal shares from the anytime / 1+ goal prices
    shares = {}
    if lam:
        L = lam[0] + lam[1]
        for m in g["mk"]:
            if m["kind"] == "pgoal" and m["n"] == 1 and mid(m) is not None:
                shares[m["player"]] = max(shares.get(m["player"], 0), -math.log(max(1e-6, 1 - mid(m))) / L)
        tot = sum(shares.values())
        scale = min(1.0, OWN_GOALS / tot) if tot else 1.0
        g["shareSum"] = round(tot, 3)
        shares = {k: v * scale for k, v in shares.items()}
    # player history (ESPN) and line-ups (published ~1 h before kickoff)
    g["espnId"] = (es or {}).get("id")
    lu = {}
    if STATS and g["espnId"] and not g["live"] and not offline and st - now < timedelta(minutes=100):
        lu = ss.lineup(LEAGUES[g["league"]][2], g["espnId"])
    g["lineup"] = bool(lu)
    g["players"] = {}
    for m in g["mk"]:
        if m.get("player") and m["player"] not in g["players"]:
            x = ss.find(STATS[1], m["player"], (g["homeName"], g["awayName"])) if STATS else None
            if x:
                status = lu.get(x["id"]) or lu.get(ss.norm(m["player"])) if lu else None
                home = ss.norm(x["team"]) and same_team(x["team"], g["homeName"])
                g["players"][m["player"]] = dict(x=x, status=status, home=home)
    rec = book_match(g)
    fl, g["booksAt"] = sb.fair_lines(rec, (lam[0] + lam[1]) if lam else None, ss.norm) if rec else ({}, None)
    g["bookProps"] = []
    kal = {(ss.norm(m["player"]), BOOK_STAT.get(m["typ"]), m.get("n")): m for m in g["mk"] if m.get("player")}
    for k, v in fl.items():
        if not v.get("best"):
            continue
        km = kal.get(k)
        po = v["pOther"] if v["pOther"] is not None else v["p"]
        pm = None   # our ESPN player model for the same prop (second opinion on thin Over-only ladders)
        if STATS and lam and k[1] in ("sh", "sot", "a", "g"):
            X = ss.find(STATS[1], v["name"], (g["homeName"], g["awayName"]))
            if X:
                hm = same_team(X["team"], g["homeName"])
                tl, ol = (lam[0], lam[1]) if hm else (lam[1], lam[0])
                pm = round(ss.p_at_least(ss.expect(X, k[1], STATS[2], tl, ol), k[2], k[1]), 4)
        g["bookProps"].append(dict(player=v["name"], stat=k[1], n=k[2], p=po, nb=v["books"], no=v["nOther"], book=v["best"][0],
                                   price=v["best"][1], ev=round(po * v["best"][1] - 1, 4), out=v["out"], pm=pm,
                                   kask=km["ask"] if km and km["status"] in ("active", "open") else None))
    g["bookProps"].sort(key=lambda x: -x["ev"])
    cl = corner_lam(g) if any(m["kind"] == "corners" and not m.get("side") for m in g["mk"]) else None
    g["clam"] = [round(cl[0], 2), round(cl[1], 2)] if cl else None
    for m in g["mk"]:
        p = None
        pl = g["players"].get(m.get("player"))
        if pl and pl["status"] == "bench" and m["player"] in shares:   # off the bench: a fraction of his usual share
            shares[m["player"]] *= 15 / max(30, pl["x"]["startMin"] / max(1, pl["x"]["starts"]))
        tl = ol = None
        if pl and lam:
            tl, ol = (lam[0], lam[1]) if pl["home"] else (lam[1], lam[0])
        if lam and m["kind"] in ("win", "total", "btts", "teamtotal", "spread", "score", "ftts"):
            p = game_prob(lam[0], lam[1], m, cache)
        elif cl and m["kind"] == "corners" and not m.get("side") and m.get("line") is not None:
            L = cl[0] + cl[1]   # match total corners: normal approximation of an over-dispersed count
            p = 0.5 * math.erfc((math.ceil(m["line"]) - 0.5 - L) / math.sqrt(2 * CORNER_VAR * L))
        elif lam and m["kind"] == "pgoal" and m["player"] in shares:
            x = shares[m["player"]] * (lam[0] + lam[1])
            p = 1 - sum(pois(k, x) for k in range(m["n"]))
        elif lam and m["kind"] == "pfirst" and m["player"] in shares:
            L = lam[0] + lam[1]
            p = shares[m["player"]] * (1 - math.exp(-L))
        elif pl and m["kind"] in ("pgoal", "pinfo"):   # from his ESPN history
            X, A, stt = pl["x"], STATS[2], pl["status"]
            if m["typ"] == "SOA":
                mu = ss.expect(X, "g", A, tl, ol, stt) + ss.expect(X, "a", A, tl, ol, stt)
                p = ss.p_at_least(mu, m["n"], "g")
            elif m["typ"] in PSTAT:
                k = PSTAT[m["typ"]]
                p = ss.p_at_least(ss.expect(X, k, A, tl, ol, stt), m["n"], k)
            m["hist"] = True
        bk = fl.get((ss.norm(m["player"]), BOOK_STAT.get(m["typ"]), m.get("n"))) if m.get("player") and fl else None
        if bk:   # sportsbooks list the same prop: their no-vig consensus beats our model
            m["pm"] = round(p, 4) if p is not None else None
            p, m["src"], m["nb"] = bk["p"], "books", bk["books"]
            if bk.get("best"):
                m["bb"] = [bk["best"][0], bk["best"][1]]
        m["p"] = round(p, 4) if p is not None else None
        m["eYes"] = m["eNo"] = None
        if p is not None and m["ask"] and 0 < m["ask"] < 1:
            m["eYes"] = round(p - m["ask"] - kfee(m["ask"]), 4)
        if p is not None and m["bid"] and 0 < m["bid"] < 1 and m["kind"] != "corners":   # corners: only the over is modelled for betting
            m["eNo"] = round(m["bid"] - p - kfee(1 - m["bid"]), 4)
    return g


# ---------------------------------------------------------------- paper record
def update_picks(games, now, cbooks=()):
    try:
        book = json.loads(PICKS.read_text())
    except Exception:  # noqa: BLE001
        book = {}
    by_t = {m["t"]: (g, m) for g in games for m in g["mk"]}
    for g in games:
        if g["live"]:
            continue
        for m in g["mk"]:
            if m["status"] not in ("active", "open") or m["ask"] is None or m["bid"] is None:
                continue
            if m["kind"] == "corners":   # own rule: over only, +4¢, 50–95¢
                if (m["p"] is not None and m["eYes"] is not None and m["eYes"] >= CORNER_MIN_EDGE and m["ask"] - m["bid"] <= MAX_SPREAD
                        and CORNER_PRICE[0] <= m["ask"] <= CORNER_PRICE[1] and abs(m["p"] - (m["ask"] + m["bid"]) / 2) <= MAX_GAP):
                    k = f"{m['t']}|YES"
                    if k not in book:
                        book[k] = dict(t=m["t"], side="YES", label=m["label"], group="Corners", kind="corners", league=g["league"],
                                       game=f"{g['homeName']} vs {g['awayName']}", start=g["start"], first=now.isoformat(timespec="minutes"),
                                       price=m["ask"], p=m["p"], edge=m["eYes"], anchor="corners", clam=g.get("clam"))
                continue
            if m["ask"] - m["bid"] > MAX_SPREAD:
                continue
            if abs(m["p"] - (m["ask"] + m["bid"]) / 2) > MAX_GAP if m["p"] is not None else True:
                continue   # model and market too far apart: almost always a data mismatch, not value
            for side, e, price in (("YES", m["eYes"], m["ask"]), ("NO", m["eNo"], 1 - (m["bid"] or 0))):
                if e is None or e < MIN_EDGE or not 0.05 <= price <= 0.95:
                    continue
                k = f"{m['t']}|{side}"
                if k not in book:
                    book[k] = dict(t=m["t"], side=side, label=m["label"], group=m["group"], kind=m["kind"], league=g["league"],
                                   game=f"{g['homeName']} vs {g['awayName']}", start=g["start"], first=now.isoformat(timespec="minutes"),
                                   price=price, p=m["p"] if side == "YES" else round(1 - m["p"], 4), edge=e, anchor=g["anchor"])
    book = {k: v for k, v in book.items() if v.get("kind") != "book" or v.get("v") == 2}   # v1 book picks were flawed
    # sportsbook player props: best price vs the OTHER books' consensus
    for g in games:
        if g["live"]:
            continue
        for x in g.get("bookProps", []):
            if x["ev"] < BOOK_MIN_EV or x["no"] < 2 or x["out"] or not 1.3 <= x["price"] <= 8 or x["stat"] == "first":
                continue
            if x["stat"] in ("sh", "sot", "a") and x["no"] < 3 and (x["pm"] is None or x["pm"] * x["price"] - 1 < BOOK_MIN_EV):
                continue   # thin Over-only ladder: our model must agree
            k = f"book|{g['league']}-{g['code']}|{x['player']}|{x['stat']}|{x['n']}"
            if k not in book:
                book[k] = dict(t=k, side="YES", kind="book", group="Sportsbook", league=g["league"], anchor="books",
                               label=f"{x['player']}: {x['n']}+ {BOOK_STAT_NAME[x['stat']]} @ {sb.BOOK_NAME.get(x['book'], x['book'])}",
                               game=f"{g['homeName']} vs {g['awayName']}", start=g["start"], first=now.isoformat(timespec="minutes"),
                               price=x["price"], cost=1, p=x["p"], edge=x["ev"], espnId=g.get("espnId"), player=x["player"],
                               stat=x["stat"], n=x["n"], v=2)
    for x in cbooks:   # sportsbook corners: the best over per match, $1 per bet, graded with ESPN's box score
        b = x["pick"]
        if not b:
            continue
        k = f"cbook|{x['id']}"
        if k not in book:
            book[k] = dict(t=k, side="YES", kind="cbook", group="Corners (books)", league=x["league"], anchor="books",
                           label=f"Over {b['line']:g} corners @ {scb.BOOK_NAME.get(b['book'], b['book'])}", line=b["line"],
                           game=f"{x['home']} vs {x['away']}", home=x["home"], away=x["away"], start=x["start"],
                           first=now.isoformat(timespec="minutes"), price=b["price"], cost=1, p=b["p"], pin=b["pin"], edge=b["ev"])
    for k, b in book.items():
        if b.get("kind") != "cbook" or "won" in b:
            continue
        if now < datetime.fromisoformat(b["start"].replace("Z", "+00:00")) + timedelta(hours=2):
            continue
        tot = espn_corners(b["home"], b["away"], b["start"])
        if tot is None:
            continue
        b["won"], b["actual"] = tot > b["line"], tot
        b["pnl"] = round(b["price"] - 1 if b["won"] else -1.0, 4)
    games_espn = (ESPN_C or {}).get("games", {})
    for k, b in book.items():
        if b.get("kind") != "book" or "won" in b or "void" in b or not b.get("espnId"):
            continue
        G = games_espn.get(b["espnId"])
        if not G:
            continue
        row = next((r for r in G["p"] if ss.norm(r[1]) == ss.norm(b["player"])), None)
        if not row:
            b["void"] = True   # did not play: books void the bet
            continue
        val = row[{"sh": 5, "sot": 6, "g": 7, "a": 8}[b["stat"]]]
        b["won"], b["actual"] = val >= b["n"], val
        b["pnl"] = round(b["price"] - 1 if b["won"] else -1.0, 4)
    # closing line (last price seen before kickoff) and results
    for k, b in book.items():
        if b.get("kind") in ("book", "cbook"):
            continue
        gm = by_t.get(b["t"])
        if not gm:
            continue
        g, m = gm
        st = datetime.fromisoformat(b["start"].replace("Z", "+00:00"))
        if now < st and not g["live"] and m["ask"] is not None and m["bid"] is not None:
            mid_yes = (m["ask"] + m["bid"]) / 2
            b["close"] = round(mid_yes if b["side"] == "YES" else 1 - mid_yes, 4)
        if m["result"] in ("yes", "no") and "won" not in b:
            b["won"] = (m["result"] == "yes") == (b["side"] == "YES")
            b["pnl"] = round((1 - b["price"] if b["won"] else -b["price"]) - kfee(b["price"]), 4)
    cut = (now - timedelta(days=60)).isoformat()
    book = {k: v for k, v in book.items() if v["start"] >= cut}
    PICKS.write_text(json.dumps(book, separators=(",", ":")))
    return book


NO_SINCE = "2027-01-02T21:00"


def no_star(b):
    """⭐ "He will not": NO on a player prop at 80-95c with +5c or more. Found Jan 2, 2027 in this app's own record (42 of 44,
    +11%, both halves positive; the same bets with a smaller edge lost). Best of 59 rules tried, and the best of 59 looks this
    good by luck about 1 time in 3, so only bets that start after NO_SINCE are a clean test."""
    return b.get("kind") in ("pgoal", "pfirst", "pinfo") and b.get("side") == "NO" and 0.80 <= b["price"] <= 0.95 and (b.get("edge") or 0) >= 0.05


def record(book):
    done = [b for b in book.values() if "won" in b]
    kal_done = [b for b in done if b.get("kind") not in ("book", "corners", "cbook")]

    def agg(xs):
        if not xs:
            return dict(n=0)
        cost = sum(x.get("cost", x["price"]) for x in xs)
        clv = [x["close"] - x["price"] for x in xs if x.get("close") is not None]
        return dict(n=len(xs), won=sum(x["won"] for x in xs), pnl=round(sum(x["pnl"] for x in xs), 2),
                    roi=round(sum(x["pnl"] for x in xs) / cost, 4) if cost else None,
                    clv=round(sum(clv) / len(clv), 4) if clv else None, beatClose=sum(c > 0 for c in clv), clvN=len(clv),
                    avgP=round(sum(x["p"] for x in xs) / len(xs), 4), avgPrice=round(sum(x["price"] for x in xs) / len(xs), 4))
    groups = {}
    for x in done:
        groups.setdefault(x["group"], []).append(x)
    leagues = {}
    for x in done:
        leagues.setdefault(x["league"], []).append(x)
    return dict(all=agg(kal_done), books=agg([x for x in done if x.get("kind") == "book"]),
                corners=agg([x for x in done if x.get("kind") == "corners"]),
                noStar=dict(test=agg([x for x in done if no_star(x) and x["start"] < NO_SINCE]), live=agg([x for x in done if no_star(x) and x["start"] >= NO_SINCE]),
                            open=[x for x in book.values() if no_star(x) and "won" not in x]),
                cornersOpen=[x for x in book.values() if x.get("kind") == "corners" and "won" not in x],
                cornerBooks=agg([x for x in done if x.get("kind") == "cbook"]),
                cornerBooksList=sorted([x for x in done if x.get("kind") == "cbook"], key=lambda x: x["start"], reverse=True)[:40], byGroup={k: agg(v) for k, v in sorted(groups.items())},
                byLeague={k: agg(v) for k, v in sorted(leagues.items())},
                pinnacle=agg([x for x in kal_done if x.get("anchor") not in (None, "kalshi")]),
                kalshiOnly=agg([x for x in kal_done if x.get("anchor") == "kalshi"]),
                open=len(book) - len(done),
                list=sorted(done, key=lambda x: x["start"], reverse=True)[:150])


def pinfo(v):
    x = v["x"]
    per90 = {k: round(90 * x[k] / x["min"], 2) for k in ss.STATS} if x["min"] else {}
    return dict(team=x["team"], pos=x["pos"], apps=x["apps"], starts=x["starts"], min=x["min"], per90=per90,
                log=x["log"][-5:], status=v["status"])


def main():
    offline = "--offline" in sys.argv
    now = datetime.now(timezone.utc)
    try:
        slugs = kalshi_series() if not offline else json.loads(SERIES_CACHE.read_text())["s"]
        slugs = slugs if isinstance(slugs, dict) else {}
    except Exception:  # noqa: BLE001
        slugs = {}
    if offline:
        raw = json.loads(RAW.read_text())["raw"]
    else:
        raw = fetch_live()
    try:
        FROZEN.update(json.loads(LAMS.read_text()))
    except Exception:  # noqa: BLE001
        pass
    global STATS
    try:
        C = ss.history({k: v[2] for k, v in LEAGUES.items()}, budget=int(os.environ.get("ESPN_BUDGET", "150")), offline=offline)
        STATS = ss.table(C)
        global CORNERS
        CORNERS = ss.corner_table(C)
        print(f"espn corners: {sum(1 for g in C['games'].values() if g.get('tc'))} matches, leagues {sorted(CORNERS[1])}", file=sys.stderr)
        global ESPN_C
        ESPN_C = C
        print(f"espn players: {len(STATS[0])}", file=sys.stderr)
    except Exception as e:  # noqa: BLE001
        print(f"espn history failed: {e}", file=sys.stderr)
    parsed = parse(raw)
    global BOOKS
    try:
        props_leagues = {k: v[1] for k, v in LEAGUES.items()}
        kg = [(g["league"], g["homeName"], g["awayName"], "") for g in parsed if g["homeName"] != g["home"]]
        BOOKS = sb.load() if offline else sb.snapshot(props_leagues, same_team, kg)
    except Exception as e:  # noqa: BLE001
        print(f"books failed: {e}", file=sys.stderr)
        BOOKS = sb.load()
    games = [price_game(g, now, offline) for g in parsed]
    try:
        CB = scb.load() if offline else scb.snapshot({k: v[1] for k, v in LEAGUES.items()})
        cbooks = corner_books(CB, now)
    except Exception as e:  # noqa: BLE001
        print(f"corner books failed: {e}", file=sys.stderr)
        cbooks = []
    if not offline:
        cut = (now - timedelta(days=5)).isoformat()
        LAMS.write_text(json.dumps({k: v for k, v in FROZEN.items() if v["start"] >= cut}, separators=(",", ":")))
    book = update_picks(games, now, cbooks) if not offline else (json.loads(PICKS.read_text()) if PICKS.exists() else {})
    upcoming = []
    for g in sorted(games, key=lambda g: (g["live"], g["start"])):
        st = datetime.fromisoformat(g["start"].replace("Z", "+00:00"))
        live_mk = [m for m in g["mk"] if m["status"] in ("active", "open")]
        if not live_mk or st < now - timedelta(hours=3):
            continue
        mk = []
        for m in live_mk:
            if g["live"]:   # in-play prices: the pre-game model does not apply
                m = dict(m, eYes=None, eNo=None)
            elif m["p"] is not None and m["ask"] is not None and m["bid"] is not None and abs(m["p"] - (m["ask"] + m["bid"]) / 2) > MAX_GAP:
                m = dict(m, eYes=None, eNo=None, odd=True)
            if m["kind"] == "score" and (m["ask"] or 0) < 0.02 and (m["p"] or 0) < 0.02:
                continue
            mk.append({k: m.get(k) for k in ("t", "group", "kind", "label", "side", "line", "player", "n", "stat", "ask", "bid",
                                               "vol", "p", "eYes", "eNo", "odd", "hist", "src", "nb", "pm", "bb") if m.get(k) is not None})
        upcoming.append(dict(id=g["league"] + "-" + g["code"], league=g["league"], leagueName=LEAGUES[g["league"]][0],
                             home=g["homeName"], away=g["awayName"], start=g["start"], startSrc=g["startSrc"],
                             live=g["live"], lam=g["lam"], rms=g["rms"], anchor=g["anchor"], shareSum=g.get("shareSum"),
                             lineup=g.get("lineup", False), clam=g.get("clam"), booksAt=g.get("booksAt"), bookProps=g.get("bookProps", [])[:60], players={n: pinfo(v) for n, v in g.get("players", {}).items()},
                             mk=mk))
    out = dict(generatedAt=now.isoformat(timespec="seconds"), minEdge=MIN_EDGE, maxSpread=MAX_SPREAD, maxGap=MAX_GAP,
               leagues={k: v[0] for k, v in LEAGUES.items()}, games=upcoming, record=record(book),
               slugs=slugs, bookNames=scb.BOOK_NAME, cornerBooks=cbooks, cbMinEv=CB_MIN_EV, bookMinEv=BOOK_MIN_EV)   # Kalshi page: kalshi.com/markets/<series>/<slug>/<event>
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    nm = sum(len(g["mk"]) for g in upcoming)
    print(f"OK soccer: {len(upcoming)} games, {nm} markets, {sum(1 for g in upcoming if g['lam'])} modelled, "
          f"{sum(1 for g in upcoming if g['anchor'] not in (None, 'kalshi'))} with Pinnacle · paper picks {len(book)}", file=sys.stderr)


if __name__ == "__main__":
    main()
