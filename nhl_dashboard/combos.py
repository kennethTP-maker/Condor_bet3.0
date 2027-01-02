#!/usr/bin/env python3
"""Combo Analyst (separate app): same-player 2-leg combos on Kalshi whose legs move together.

Why: Kalshi prices each player leg fairly (season backtest: every prop series loses only the fee). But two legs of
the SAME player are linked: a receiver who catches 5+ passes usually also gets 50+ yards. If the combo costs about
the two prices multiplied, it is underpriced.

Season backtest (Kalshi asks 20 min before kickoff, 130 NFL games Sep-Dec 2026, one combo per player per game):
  receptions + receiving yards, combo ~50c (x2): 1024 combos, won 58.9% vs 49.2% priced -> +10% at product+5%
  receptions + receiving yards, combo ~33c (x3): 1335 combos, won 45.4% vs 32.0% priced -> +27% at product+5%
Both halves of the season were positive. Unknown: what Kalshi's combo builder charges for the same player.
So every pick shows the MAX price worth paying; the user checks the real price in the app.

Inputs: open Kalshi prop markets. Output: site/combos/data/combos.json; record in cache/combo_picks.json.
"""
from __future__ import annotations

import json
import urllib.request
from concurrent.futures import ThreadPoolExecutor
import math
import re
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fetch_totals import KALSHI, fee, fnum, get, iso, open_markets  # noqa: F401

HERE = Path(__file__).parent
BOOK = HERE / "cache" / "combo_picks.json"
OUT = HERE / "site" / "combos" / "data" / "combos.json"
ASSUMED = 0.05   # paper record buys at legs multiplied + 5% (Kalshi's cross-game combos cost about +3%)
EDGE = 0.10      # max price = fair / (1 + EDGE): keep at least 10% edge after Kalshi's fee

# kick = hours from expected expiration back to the start of the game
SPORTS = {
    "NFL": dict(kick=3.0, series={"REC": "KXNFLREC", "RECYDS": "KXNFLRECYDS", "TD": "KXNFLTD",
                                   "PASSYDS": "KXNFLPASSYDS", "PASSTDS": "KXNFLPASSTDS", "RSHYDS": "KXNFLRSHYDS"}),
    "NBA": dict(kick=3.0, series={"PTS": "KXNBAPTS", "PRA": "KXNBAPRA", "3PT": "KXNBA3PT", "REB": "KXNBAREB",
                                   "AST": "KXNBAAST"}),
}
STAT = {"REC": "receptions", "RECYDS": "receiving yds", "TD": "TD", "PASSYDS": "passing yds",
        "PASSTDS": "passing TD", "RSHYDS": "rushing yds", "PTS": "points", "PRA": "pts+reb+ast", "3PT": "threes",
        "REB": "rebounds", "AST": "assists"}
RULES = [
    # Dec 28: the best part of points + PRA x2 - both legs 65-85c and the combo 48-56c (season 706 combos: won 68.3%,
    # halves 67% / 69%, +20%; live Dec 21-22: 13 of 19 vs 19 of 33 for the rest)
    dict(id="nbastar", sport="NBA", a="PTS", b="PRA", lo=0.48, hi=0.56, amin=0.65, amax=0.85, lift=1.25, lane="star", pays="×1.9",
         name="⭐ Points + PRA · both legs 65–85¢",
         bt="706 combos · won 68.3% (halves 67% / 69%) vs 52.3% priced · +20% (halves +18% / +21%)"),
    # 70%+ lock: NBA points + PRA where the player's own reb+ast almost always covers the gap between the two lines
    dict(id="nbalock", sport="NBA", a="PTS", b="PRA", lo=0.53, hi=0.65, amin=0.55, lift=1.30, lane="lock", pays="×1.7",
         cover=0.8, form=0.6,
         name="🎯 Points + PRA · the PRA comes almost free",
         bt="132 combos · won 79.5% (halves 79% / 80%) vs 58.6% priced · +25% (halves +25% / +25%)"),
    # NBA season backtest (Kalshi asks before tip, 427 games Oct-Dec 2026, one combo per player per game)
    dict(id="nbapra2", sport="NBA", a="PTS", b="PRA", lo=0.40, hi=0.60, amin=0.55, lift=1.22, lane="best", pays="×2",
         name="🏀 Points + PRA (pts+reb+ast) · ×2", bt="2646 combos · won 60.6% vs 49.7% priced · +12% (halves +10% / +13%)"),
    dict(id="nbapra3", sport="NBA", a="PTS", b="PRA", lo=0.25, hi=0.40, amin=0.55, lift=1.45, lane="best", pays="×3",
         name="🏀 Points + PRA (pts+reb+ast) · ×3", bt="716 combos · won 52.5% vs 36.2% priced · +31% (halves +33% / +31%)"),
    dict(id="nba3pt2", sport="NBA", a="PTS", b="3PT", lo=0.40, hi=0.60, amin=0.55, lift=1.17, lane="best", pays="×2",
         name="🏀 Points + threes · ×2", bt="3070 combos · won 58.3% vs 49.9% priced · +7% (halves +5% / +9%)"),
    dict(id="nba3pt3", sport="NBA", a="PTS", b="3PT", lo=0.25, hi=0.40, amin=0.55, lift=1.32, lane="best", pays="×3",
         name="🏀 Points + threes · ×3", bt="775 combos · won 48.1% vs 36.4% priced · +20% (halves +23% / +17%)"),
    dict(id="nbarebpra3", sport="NBA", a="REB", b="PRA", lo=0.25, hi=0.40, amin=0.55, lift=1.28, lane="test", pays="×3",
         name="🏀 Rebounds + PRA · ×3", bt="677 combos · won 46.4% vs 36.3% priced · +16% (halves +25% / +11%)"),
    dict(id="rec2", sport="NFL", a="REC", b="RECYDS", lo=0.40, hi=0.60, amin=0.55, lift=1.20, lane="best", pays="×2",
         name="🏈 Receptions + receiving yards · ×2", bt="1024 combos · won 58.9% vs 49.2% priced · +10% (halves +2% / +16%)"),
    dict(id="rec3", sport="NFL", a="REC", b="RECYDS", lo=0.25, hi=0.40, amin=0.55, lift=1.41, lane="best", pays="×3",
         name="🏈 Receptions + receiving yards · ×3", bt="1004 combos · won 48.7% vs 34.5% priced · +27% (halves +21% / +33%)"),
    dict(id="pass3", sport="NFL", a="PASSYDS", b="PASSTDS", lo=0.25, hi=0.40, amin=0.55, lift=1.24, lane="test", pays="×3",
         name="🏈 QB passing yards + passing TDs · ×3", bt="254 combos · won 40.9% vs 33.0% priced · +12% (halves −7% / +27%)"),
    dict(id="rectd3", sport="NFL", a="REC", b="TD", lo=0.25, hi=0.40, amin=0.40, lift=1.18, lane="test", pays="×3",
         name="🏈 Receptions + anytime TD · ×3", bt="242 combos · won 38.4% vs 32.6% priced · +6% (halves +6% / +6%)"),
]
PRIORITY = ["nbalock", "nbastar", "nbapra2", "rec2", "nba3pt2", "nbapra3", "rec3", "nba3pt3", "nbarebpra3", "pass3", "rectd3"]
AVOID = [
    ("🏀 Points + rebounds, points + assists, rebounds + assists", "These barely win together: they lost 3–6% over the season."),
    ("🏀 Two different players in one combo", "One player's game doesn't help the other's, so there is no bargain: you just pay Kalshi's cut twice."),
    ("🏈 A QB's passing yards + his receiver's yards", "Lost 7% over the season."),
    ("🏈 A QB's passing yards + his running back's rushing yards", "When one goes up the other goes down: lost 20%."),
    ("🏈 Running back rushing yards + receiving yards", "Lost 6%."),
    ("🏈 Receiving yards + touchdown at about 50¢", "Lost 8%."),
    ("Single player lines on their own", "Kalshi prices them right: after its fee they lose 2–7%."),
]


SLUGS = {}


def page_url(ticker):
    """Kalshi page of the leg's game for that prop: kalshi.com/markets/<series>/<slug>/<event>."""
    ser = ticker.split("-")[0]
    if ser not in SLUGS:
        t = (get(f"series/{ser}").get("series") or {}).get("title") or "market"
        SLUGS[ser] = re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-") or "market"
    ev = "-".join(ticker.split("-")[:2])
    return f"https://kalshi.com/markets/{ser.lower()}/{SLUGS[ser]}/{ev.lower()}"


def leg_rows(sport, now):
    """{(event, player): {stat: [leg,...]}} for open, tradable legs before kickoff."""
    S = SPORTS[sport]
    out = {}
    for stat, ser in S["series"].items():
        for m in open_markets(ser):
            ask, bid = fnum(m.get("yes_ask_dollars")), fnum(m.get("yes_bid_dollars")) or 0
            exp = m.get("occurrence_datetime") or m.get("expected_expiration_time")
            if not ask or not exp or ask >= 0.99 or ask - bid > 0.10:
                continue
            st = datetime.fromisoformat(exp.replace("Z", "+00:00")) - timedelta(hours=S["kick"])
            if st <= now or st - now > timedelta(days=4):
                continue
            parts = m["ticker"].split("-")
            name = (m.get("yes_sub_title") or "").split(":")[0].strip()
            if len(parts) < 4 or not name:
                continue
            out.setdefault((m["event_ticker"].split("-", 1)[1], parts[2]), {}).setdefault(stat, []).append(
                dict(t=m["ticker"], ask=ask, k=m.get("floor_strike"), label=m.get("yes_sub_title") or m.get("title"),
                     name=name, start=iso(st)))
    return out


def game_label(ev):
    code = re.sub(r"^\d{2}[A-Z]{3}\d{2}(\d{4})?", "", ev)
    two = {"KC", "TB", "NE", "NO", "SF", "GB", "LV", "LA"}
    if len(code) % 2 == 0:
        return f"{code[:len(code)//2]} @ {code[len(code)//2:]}"
    k = len(code) - 2 if code[-2:] in two else 2   # LARTB = LAR @ TB, NELAR = NE @ LAR
    return f"{code[:k]} @ {code[k:]}"


ACT = HERE / "cache" / "nba_actuals.json"


def ev_date(ev):
    return datetime.strptime(ev[:7].title(), "%y%b%d")


def nba_history(now):
    """{player code: [(date, {PTS, PRA}), ...]} from Kalshi's settled NBA prop markets (actual stat in expiration_value)."""
    try:
        A = json.loads(ACT.read_text())
    except Exception:  # noqa: BLE001
        A = {"since": 0, "g": {}}
    since = max(A["since"] - 2 * 86400, int((now - timedelta(days=45)).timestamp()))
    for stat, ser in (("PTS", "KXNBAPTS"), ("PRA", "KXNBAPRA")):
        cur = None
        for _ in range(60):
            q = dict(series_ticker=ser, status="settled", limit=1000, min_close_ts=since)
            if cur:
                q["cursor"] = cur
            d = get("markets", **q)
            for m in d.get("markets", []):
                x = re.match(r"\s*(-?\d+(\.\d+)?)", m.get("expiration_value") or "")
                parts = m["ticker"].split("-")
                if x and len(parts) >= 4:
                    A["g"].setdefault(f"{parts[1]}|{parts[2]}", {})[stat] = float(x.group(1))
            cur = d.get("cursor")
            if not cur or not d.get("markets"):
                break
    cut = (now - timedelta(days=60)).replace(tzinfo=None)
    A["g"] = {k: v for k, v in A["g"].items() if ev_date(k.split("|")[0]) >= cut}
    A["since"] = int(now.timestamp())
    ACT.parent.mkdir(parents=True, exist_ok=True)
    ACT.write_text(json.dumps(A, separators=(",", ":")))
    H = {}
    for k, v in A["g"].items():
        ev, pl = k.split("|")
        if "PTS" in v and "PRA" in v:
            H.setdefault(pl, []).append((ev_date(ev), v))
    for pl in H:
        H[pl].sort(key=lambda t: t[0])
    return H


def lock_ok(r, a, b, hist, ev, pl):
    """Last 10 games: reb+ast covered the PRA-minus-points gap in >= cover, and points beat the line in >= form."""
    G = [v for d, v in hist.get(pl, []) if d < ev_date(ev)][-10:]
    if len(G) < 5 or a["k"] is None or b["k"] is None:
        return None
    gap = b["k"] - a["k"]
    cover = sum(g["PRA"] - g["PTS"] > gap for g in G) / len(G)
    form = sum(g["PTS"] > a["k"] for g in G) / len(G)
    if cover >= r["cover"] and form >= r["form"]:
        return dict(cover=round(cover, 2), form=round(form, 2), games=len(G))
    return None


STAR_MIN, STAR_RATE = 8, 0.8   # ⭐ the player met BOTH lines in 80%+ of his last 10 games (8+ games known)
CODE = {v: k for k, v in STAT.items()}


def pname(s):
    s = unicodedata.normalize("NFKD", s or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z ]", "", re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", s)).strip()


def box_logs():
    """{player name: [(date, {PTS, PRA, 3PT, REB}), ...]} from the box scores fetch_nba.py keeps (games he played)."""
    H = {}
    for g in json.loads((HERE / "cache" / "nba_games.json").read_text()).values():
        for p in g.get("players") or []:   # id, name, team, position, minutes, pts, reb, ast, threes, starter
            if p[4]:
                H.setdefault(pname(p[1]), []).append((datetime.strptime(g["date"], "%Y-%m-%d"), {"PTS": p[5], "PRA": p[5] + p[6] + p[7], "3PT": p[8], "REB": p[6], "AST": p[7]}))
    for v in H.values():
        v.sort(key=lambda t: t[0])
    return H


NFLBOX = HERE / "cache" / "nfl_box.json"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/nfl/"


def espn(path):
    for i in range(3):
        try:
            with urllib.request.urlopen(ESPN + path, timeout=15) as x:
                return json.load(x)
        except Exception:  # noqa: BLE001
            time.sleep(1 + i)
    return {}


def nfl_logs(now):
    """Same as box_logs for the NFL, from ESPN's box scores (cache/nfl_box.json, finished games only)."""
    try:
        A = json.loads(NFLBOX.read_text())
    except Exception:  # noqa: BLE001
        A = {}
    year = now.year if now.month >= 8 else now.year - 1
    # regular season weeks 1-18 and playoffs; after the first read only the weeks around today
    weeks = [(2, w) for w in range(1, 19)] + [(3, w) for w in range(1, 6)]
    if A:
        done = max(g.get("w", 1) for g in A.values())
        weeks = [x for i, x in enumerate(weeks, 1) if done - 1 <= i <= done + 2]
    order = {x: i for i, x in enumerate([(2, w) for w in range(1, 19)] + [(3, w) for w in range(1, 6)], 1)}
    new = []
    with ThreadPoolExecutor(6) as ex:
        for x, d in zip(weeks, ex.map(lambda x: espn(f"scoreboard?seasontype={x[0]}&week={x[1]}&dates={year}"), weeks)):
            new += [dict(e, w=order[x]) for e in d.get("events", []) if e["status"]["type"]["completed"] and e["id"] not in A]
    num = lambda x, k, c: float((x.get(k) or {}).get(c) or 0)  # noqa: E731
    with ThreadPoolExecutor(6) as ex:
        for e, d in zip(new, ex.map(lambda e: espn("summary?event=" + e["id"]), new)):
            P = {}
            for t in (d.get("boxscore") or {}).get("players") or []:
                for g in t["statistics"]:
                    if g["name"] in ("passing", "rushing", "receiving"):
                        for a in g["athletes"]:
                            P.setdefault(a["athlete"]["displayName"], {})[g["name"]] = dict(zip(g["keys"], a["stats"]))
            if P:
                day = datetime.fromisoformat(e["date"].replace("Z", "+00:00")) - timedelta(hours=5)
                A[e["id"]] = dict(d=f"{day:%Y-%m-%d}", w=e["w"], p={n: {
                    "REC": num(x, "receiving", "receptions"), "RECYDS": num(x, "receiving", "receivingYards"),
                    "RSHYDS": num(x, "rushing", "rushingYards"), "PASSYDS": num(x, "passing", "passingYards"),
                    "PASSTDS": num(x, "passing", "passingTouchdowns"),
                    "TD": num(x, "rushing", "rushingTouchdowns") + num(x, "receiving", "receivingTouchdowns")} for n, x in P.items()})
    old = f"{now - timedelta(days=200):%Y-%m-%d}"
    A = {k: v for k, v in A.items() if v["d"] >= old}
    NFLBOX.write_text(json.dumps(A, separators=(",", ":")))
    H = {}
    for g in A.values():
        for n, v in g["p"].items():
            H.setdefault(pname(n), []).append((datetime.strptime(g["d"], "%Y-%m-%d"), v))
    for v in H.values():
        v.sort(key=lambda t: t[0])
    return H


PROPBOOK = HERE / "cache" / "prop_stars.json"
PROPLO, PROPHI = 0.50, 0.92
# before Dec 29: how often a ⭐ player met the line again in his next game (one line per player and game).
# NBA = Kalshi lines with their real price; NFL = box scores only, no prices
PROPS = [
    ("NBA", "PTS", dict(won=0.78, n=1385, roi=-0.014)), ("NBA", "PRA", dict(won=0.76, n=1044, roi=-0.001)),
    ("NBA", "REB", dict(won=0.80, n=1570, roi=-0.018)), ("NBA", "AST", dict(won=0.80, n=973, roi=0.004)),
    ("NBA", "3PT", dict(won=0.79, n=1190, roi=0.001)),
    ("NFL", "REC", dict(won=0.74, n=512)), ("NFL", "RECYDS", dict(won=0.75, n=567)), ("NFL", "RSHYDS", dict(won=0.77, n=238)),
    ("NFL", "PASSYDS", dict(won=0.72, n=126)), ("NFL", "PASSTDS", dict(won=0.76, n=97)), ("NFL", "TD", dict(won=0.77, n=22)),
]


def prop_stars(allrows, logs, now):
    """⭐ players for every single prop: the highest line each one met in 8+ of his last 10 games."""
    try:
        book = json.loads(PROPBOOK.read_text())
    except Exception:  # noqa: BLE001
        book = {}
    # a game still to come is worked out again on every run, so a line that stopped qualifying goes away
    if any(allrows.values()):
        book = {k: b for k, b in book.items() if b["start"] <= iso(now) or not allrows.get(b["sport"])}
    for sport, rows in allrows.items():
        for (ev, pl), st in rows.items():
            for stat, legs in st.items():
                best = None
                for l in legs:
                    if not PROPLO <= l["ask"] <= PROPHI:
                        continue
                    b = dict(key=f"{ev}|{pl}|{stat}", rule=f"{sport}:{stat}", sport=sport, ev=ev, game=game_label(ev), player=l["name"],
                             start=l["start"], price=l["ask"], legs=[dict(t=l["t"], label=l["label"], stat=STAT[stat])])
                    b["hit"] = both_lines(b, logs)
                    if is_star(b["hit"]) and (best is None or l["ask"] < best["price"]):
                        best = b
                if best:
                    best["legs"][0]["url"] = page_url(best["legs"][0]["t"])
                    book[best["key"]] = best
    for b in book.values():   # games of the last days saved before "prev" existed
        if "prev" not in b and b["start"] >= iso(now - timedelta(hours=60)):
            both_lines(b, logs)
    for b in book.values():
        if not b.get("got") and iso(now - timedelta(hours=60)) <= b["start"] <= iso(now):
            b["got"] = this_game(b, logs)
    due = [b for b in book.values() if "won" not in b and iso(now - timedelta(hours=3)) > b["start"]]
    for i in range(0, len(due), 50):
        q = {b["legs"][0]["t"]: b for b in due[i:i + 50]}
        for m in get("markets", tickers=",".join(q), limit=1000).get("markets", []):
            if m.get("result") in ("yes", "no") and m["ticker"] in q:
                b, p = q[m["ticker"]], q[m["ticker"]]["price"]
                b["won"] = b["legs"][0]["won"] = m["result"] == "yes"
                b["paid"] = p
                b["pnl"] = round((b["won"] - p - fee(p)) / (p + fee(p)), 3)
    book = {k: b for k, b in book.items() if b["start"] >= iso(now - timedelta(days=60))}
    PROPBOOK.write_text(json.dumps(book, separators=(",", ":")))
    types = []
    for sport, stat, past in PROPS:
        xs = [b for b in book.values() if b["rule"] == f"{sport}:{stat}" and "won" in b]
        types.append(dict(id=f"{sport}:{stat}", sport=sport, stat=STAT[stat], past=past, n=len(xs), won=sum(b["won"] for b in xs),
                          pnl=round(sum(b["pnl"] for b in xs), 2)))
    slim = lambda b: {k: b[k] for k in ("rule", "sport", "game", "player", "start", "price", "hit", "prev", "got", "legs", "won", "paid", "pnl") if k in b}  # noqa: E731
    return dict(types=types, picks=[slim(b) for b in book.values() if b["start"] > iso(now)],
                days=sorted([slim(b) for b in book.values() if iso(now - timedelta(hours=60)) <= b["start"] <= iso(now)],
                            key=lambda b: b["start"], reverse=True))


def both_lines(b, logs):
    """[games where the player met every line, games] over his last 10 before this one, or None.
    Also leaves in b["prev"] his last game: date, what he did on each line, if he met them all, and how many in a row."""
    ev = b["key"].split("|")[0]
    need = []
    for l in b["legs"]:
        x = re.search(r"(\d+)\+", l["label"].split(":")[-1])
        if not x:
            return None
        need.append((CODE[l["stat"]], int(x.group(1))))
    G = [v for d, v in logs.get(b["sport"], {}).get(pname(b["player"]), []) if d < ev_date(ev)][-10:]
    if len(G) < 5:
        return None
    met = [all(v[s] >= n for s, n in need) for v in G]
    day = [d for d, v in logs[b["sport"]][pname(b["player"])] if d < ev_date(ev)][-1]
    b["prev"] = dict(d=f"{day:%Y-%m-%d}", v=[int(G[-1][s]) for s, _ in need], ok=met[-1],
                     run=next((i for i, x in enumerate(reversed(met)) if not x), len(met)))
    return [sum(met), len(met)]


def this_game(b, logs):
    """What he did on each line in the game of the bet, once its box score is in."""
    G = [v for d, v in logs.get(b["sport"], {}).get(pname(b["player"]), []) if d == ev_date(b["key"].split("|")[0])]
    return [int(G[0][CODE[l["stat"]]]) for l in b["legs"]] if G else None


def is_star(h):
    return bool(h) and h[1] >= STAR_MIN and h[0] / h[1] >= STAR_RATE


def pick_pairs(rows, hist=None):
    picks = []
    for (ev, pl), st in rows.items():
        for r in RULES:
            A = [x for x in st.get(r["a"], []) if r["amin"] <= x["ask"] < r.get("amax", 1)]
            B = [x for x in st.get(r["b"], []) if r["amin"] <= x["ask"] < r.get("amax", 1)]
            cand = [(a, b) for a in A for b in B if r["lo"] <= a["ask"] * b["ask"] <= r["hi"]]
            why = {}
            if "cover" in r:
                ok = []
                for a, b in cand:
                    w = lock_ok(r, a, b, hist or {}, ev, pl)
                    if w:
                        ok.append((a, b))
                        why[(a["t"], b["t"])] = w
                cand = ok
            if not cand:
                continue
            mid = (r["lo"] + r["hi"]) / 2
            a, b = min(cand, key=lambda t: abs(t[0]["ask"] * t[1]["ask"] - mid))
            prod = a["ask"] * b["ask"]
            fair = min(0.97, prod * r["lift"])
            picks.append(dict(key=f"{ev}|{pl}|{r['id']}", rule=r["id"], lane=r["lane"], sport=r["sport"], ev=ev,
                              game=game_label(ev), player=a["name"], start=a["start"],
                              legs=[dict(t=a["t"], label=a["label"], stat=STAT[r["a"]], ask=a["ask"], url=page_url(a["t"])),
                                    dict(t=b["t"], label=b["label"], stat=STAT[r["b"]], ask=b["ask"], url=page_url(b["t"]))],
                              prod=round(prod, 3), fair=round(fair, 3), max=math.floor(fair / (1 + EDGE) * 100) / 100,
                              why=why.get((a["t"], b["t"]))))
    best = {}   # one combo per player: x2 first (most proven), then x3, then test lanes
    for p in sorted(picks, key=lambda p: PRIORITY.index(p["rule"])):
        best.setdefault(p["key"].rsplit("|", 1)[0], p)
    return list(best.values())


def settle(b):
    res = []
    for l in b["legs"]:
        m = get(f"markets/{l['t']}").get("market") or {}
        r = m.get("result")
        if r not in ("yes", "no"):
            return False
        res.append(r == "yes")
        l["won"] = r == "yes"
    b["won"] = all(res)
    p = min(0.99, b["prod"] * (1 + ASSUMED))
    b["paid"] = round(p, 2)
    b["pnl"] = round(((1 if b["won"] else 0) - p - fee(p)) / (p + fee(p)), 3)   # per $1 staked
    return True


def main():
    now = datetime.now(timezone.utc)
    try:
        book = json.loads(BOOK.read_text())
    except Exception:  # noqa: BLE001
        book = {}
    picks = []
    try:
        hist = nba_history(now)
    except Exception as e:  # noqa: BLE001
        print("nba history:", e)
        hist = {}
    allrows = {}
    for sport in SPORTS:
        allrows[sport] = leg_rows(sport, now)
        picks += pick_pairs(allrows[sport], hist)
    for p in picks:   # keep the latest qualifying combo before kickoff
        b = book.get(p["key"])
        book[p["key"]] = dict(p, first=b["first"] if b else iso(now), last=iso(now))
    for b in book.values():
        for l in b["legs"]:
            if not l.get("url"):
                l["url"] = page_url(l["t"])
        st = datetime.fromisoformat(b["start"].replace("Z", "+00:00"))
        if "won" not in b and now > st + timedelta(hours=4.5):
            settle(b)
    logs = {}
    try:
        logs["NBA"] = box_logs()
        logs["NFL"] = nfl_logs(now)
    except Exception as e:  # noqa: BLE001
        print("box scores:", e)
    for b in book.values():
        if not b.get("got") and "won" in b and b["start"] >= iso(now - timedelta(hours=60)):
            b["got"] = this_game(b, logs)
    for b in book.values():   # his record on these two lines as it stood before the game
        if not b.get("hit") or "won" not in b or ("prev" not in b and b["start"] >= iso(now - timedelta(hours=60))):
            b["hit"] = both_lines(b, logs) or b.get("hit")
    cut = iso(now - timedelta(days=60))
    book = {k: v for k, v in book.items() if v["start"] >= cut}
    BOOK.parent.mkdir(parents=True, exist_ok=True)
    BOOK.write_text(json.dumps(book, separators=(",", ":")))

    try:
        props = prop_stars(allrows, logs, now)
    except Exception as e:  # noqa: BLE001
        print("prop stars:", e)
        props = None

    done = sorted([b for b in book.values() if "won" in b], key=lambda b: b["start"])
    rec = {}
    for r in RULES:
        xs = [b for b in done if b["rule"] == r["id"]]
        rec[r["id"]] = dict(n=len(xs), won=sum(b["won"] for b in xs), roi=round(sum(b["pnl"] for b in xs) / len(xs), 3) if xs else None)
    # do the ⭐ players keep delivering? one combo per player and game
    seen, sr = set(), {True: [0, 0], False: [0, 0]}
    for b in done:
        k = b["key"].rsplit("|", 1)[0]
        if b.get("hit") and b["hit"][1] >= STAR_MIN and k not in seen:
            seen.add(k)
            c = sr[is_star(b["hit"])]
            c[0] += b["won"]
            c[1] += 1
    live = sorted([b for b in book.values() if "won" not in b and b["start"] > iso(now)], key=lambda b: (b["start"], -b["fair"] + b["prod"]))
    # Dec 31: the Record tab opens each combo type with its bets of the last days (in play and settled)
    slim = lambda b: dict({k: b.get(k) for k in ("rule", "sport", "game", "player", "start", "won", "paid", "pnl", "hit", "prev", "got")},
                          legs=[dict(label=l["label"], stat=l["stat"], won=l.get("won"), url=l.get("url") if "won" not in b else None) for l in b["legs"]])
    since = iso(now - timedelta(hours=60))
    days = [slim(b) for b in sorted(book.values(), key=lambda b: b["start"], reverse=True) if since <= b["start"] <= iso(now)]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=iso(now), picks=live, rules=RULES, avoid=AVOID, record=rec, props=props,
                                   stars=dict(min=STAR_MIN, rate=STAR_RATE, star=sr[True], rest=sr[False]),
                                   recent=sorted(done, key=lambda b: b["start"], reverse=True)[:80], days=days,
                                   assumed=ASSUMED, edge=EDGE), separators=(",", ":")))
    print(f"OK combos: {len(live)} open picks · {len(done)} settled")


if __name__ == "__main__":
    main()
    try:   # the home page ranking reads every app's record: this is the last data script of the run
        import home_best
        home_best.main()
    except Exception as e:  # noqa: BLE001
        print("home best:", e)
