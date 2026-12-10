#!/usr/bin/env python3
"""
Parlay Radar: the Analyst builds Kalshi combos (parlays) only from legs that have been winning,
and only from markets Kalshi lets you combine (multivariate collection KXMVESPORTSMULTIGAMEEXTENDED).

Leg types (see the backtests in the chat history / Methodology):
  safe   NBA player props that are favourites (60-92c) AND our model gives at least the price,
         8+ games, no recent absences, no "news" players (starters first).
         Backtest: won 82.8% vs price 76.8%.
  value  any eligible leg with a net edge of 3+ pts after the fee:
         NBA points/PRA 35-65c (NBA Analyst rule), CS2 winners 35-65c with edge 5+ (CS2 Analyst rule),
         NHL goals / assists (NHL Analyst markets). Backtest NBA+CS2: won 52.5% vs price 48.9%.

         NHL legs are NOT used: as parlays they lost (0 of 7 cards) and dragged the value cards down.
  test   paper-only patterns found in ~6,300 settled Kalshi markets (no model, price only), tracked
         before they are trusted: tennis underdog 35-50c (+9%), UFC favourite 50-65c (+17%),
         soccer team to win 50-65c (+5%). Not for betting until the live record confirms them.

Cards: "Value 5x", "Value 10x", "Safe 5x" and "Test 5x" (up to 3 of each, legs not reused inside a type).
Every card is stored the first time it appears and settled when all legs are known.
Reads site/nba/data/nba.json, site/cs2/data/cs2.json, site/data/nhl.json; writes site/parlays/data/parlays.json.
"""
from __future__ import annotations

import itertools
import json
import math
import os
import sys
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
SITE = HERE / "site"
OUT = SITE / "parlays" / "data" / "parlays.json"
STORE = HERE / "cache" / "parlays.json"
LOCK = HERE / "cache" / "parlays_lock.json"   # 🔒 the first cards of each type per day, kept fixed (Dec 3)
SEEN = HERE / "cache" / "parlays_seen.json"   # every card shown in the app (the record above keeps only the first 3 per type and day)
KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
COLLECTION = "KXMVESPORTSMULTIGAMEEXTENDED-R"


def get_json(url, tries=5):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "parlay-radar/1.0", "Accept": "application/json"}), timeout=40) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


# Dec 8: CS2 winner legs off. Live Dec 3-7 they won 18/57 (31.6%) at 41.5c (model said 54.6%), -28.7% as singles,
# losing all 5 days; the CS2 Radar picks went -18% / dogs -25%. Turn back on only after a new CS2 rule proves itself live.
CS2_LEGS = False
# Dec 8: the soccer/tennis/UFC test parlay went 0/11; no longer built (its history stays in the record).
TEST_CARDS = False


def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def load(p):
    try:
        return json.loads(Path(p).read_text())
    except Exception:  # noqa: BLE001
        return None


def eligible_events():
    try:
        d = get_json(f"{KALSHI}/multivariate_event_collections/{COLLECTION}")
        c = d.get("multivariate_contract") or d.get("collection") or d
    except Exception:  # noqa: BLE001
        d = get_json(f"{KALSHI}/multivariate_event_collections?status=open&limit=200")
        c = next((x for x in d.get("multivariate_contracts", []) if x.get("collection_ticker") == COLLECTION), {})
    return {e.get("ticker") for e in (c.get("associated_events") or [])}


def legs_now(now, elig):
    out = []
    nba, cs2, nhl = load(SITE / "nba" / "data" / "nba.json"), load(SITE / "cs2" / "data" / "cs2.json"), load(SITE / "data" / "nhl.json")
    now_iso = now.isoformat()[:16]
    # ---- NBA props
    if nba:
        games = {g["id"]: g for g in nba["games"]}
        players = {p["id"]: p for p in nba["players"]}
        per = {}
        for m in nba["markets"]:
            if m.get("ask") and 0 < m["ask"] < 1:
                per.setdefault(m["pid"], []).append(m["p"] - m["ask"] - fee(m["ask"]))
        news = {pid for pid, es in per.items() if len(es) >= 3 and sorted(es)[len(es) // 2] > 0.10}
        # 🪜 Dec 9: every Kalshi line of the same player and stat (1+, 2+, 3+ ...) so each leg can show its neighbours
        ladder = {}
        for m in nba["markets"]:
            if m.get("ask") and 0 < m["ask"] < 1:
                ladder.setdefault((m["pid"], m["s"]), []).append(m)

        def alts(m, mpg):
            ls = sorted(ladder.get((m["pid"], m["s"]), []), key=lambda x: x["line"])
            i = next((j for j, x in enumerate(ls) if x["t"] == m["t"]), None)
            if i is None:
                return []
            out_ = []
            for x in ls[max(0, i - 2): i + 3]:
                xq, xp = x["ask"], x["p"]
                h, n = (x.get("l10") or [0, 0])[:2]
                hr = h / n if n else 0
                kinds = []
                if 0.60 <= xq <= 0.92 and xp >= xq and hr >= 0.9:
                    kinds.append("safe")
                if mpg >= 28 and 0.25 <= xq <= 0.45 and x["s"] in ("pts", "pra") and 0.05 <= xp - xq - fee(xq) < 0.12:
                    kinds.append("value")
                out_.append(dict(line=x["line"], p=round(xp, 3), q=xq, e=round(xp - xq - fee(xq), 3), l10=[h, n], url=x.get("url"),
                                 cur=x["t"] == m["t"], ok=kinds))
            return out_
        for m in nba["markets"]:
            g = games.get(m["gid"])
            if not g or g["start"][:16] <= now_iso or not m.get("ask"):
                continue
            if m.get("missed", 0) > 0 or m.get("gp", 0) < 8 or m["pid"] in news or m.get("inj"):   # injury report: skip
                continue
            # lineup check: confirmed off the bench, or a mixed role (1-4 starts in his last 5) not yet confirmed as starter.
            # 303 games: mixed-role players come off the bench 41-78% of the time; 9/10 props hit 85% starting vs 79% off the bench
            if m.get("lu") == "B" or (m.get("role") == "mixed" and m.get("lu") != "S"):
                continue
            q, p = m["ask"], m["p"]
            e = p - q - fee(q)
            pl = players.get(m["pid"], {})
            label = f'{m["name"]} {m["line"]}+ {nba["model"]["labels"].get(m["s"], m["s"])}'
            base = dict(sport="NBA", t=m["t"], ev=m["ev"], game=f'{g["away"]} @ {g["home"]}', gid=m["gid"], start=g["start"],
                        label=label, p=round(p, 4), q=q, edge=round(e, 4), url=m["url"], player=m["pid"], combo=m["ev"] in elig,
                        role=m.get("role"), st5=m.get("st5"), stat=m["s"], mpg=pl.get("mpg") or 0,
                        settle=dict(kind="nba", gid=m["gid"], pid=m["pid"], stat=m["s"], line=m["line"]))
            # how often he cleared this line in his last 10 games (backtest Nov 20-29, 6,361 priced props:
            # safe legs 8+/10 won 80% vs 74% for all; value 10x without the filter went 0 for 27)
            h10, n10 = (m.get("l10") or [0, 0])[:2]
            base["l10"] = [h10, n10]
            hit10 = h10 / n10 if n10 else 0
            base["l10ok5"], base["l10ok8"] = hit10 >= 0.5, hit10 >= 0.8
            # safe: favourite the model confirms (p >= price) that cleared the line in 9+ of his last 10 games.
            # Backtest Nov 20-29: 5x cards of these legs won ~50% (both halves), 10x cards ~33%, vs 11-32% / 11-14% for value cards
            base["alt"] = alts(m, pl.get("mpg") or 0)
            if 0.60 <= q <= 0.92 and p >= q and hit10 >= 0.9:
                out.append(dict(base, kind="safe", starter=pl.get("mpg", 0) >= 28))
            # value (points / PRA): starters (28+ min), 25-45c, edge 5-12. Train/test search over 95 rules (Nov 20-29):
            # the only NBA rule that held in both halves (+20% / +10%); the old 35-65c / 8-15 / 5+/10 rule went +19% / -11%
            star = (m["s"] == "pts" and m["line"] >= 30) or (m["s"] == "pra" and m["line"] >= 40)
            # ...unless he is on a hot streak: cleared the line 10+ pts more often in his last 10 games than in his last 20
            # (Nov 20-29: those legs won 30% at 35c, -18% / -26% in the two halves; the rest +35% / +14%; Kalshi overprices streaks)
            h20, n20 = (m.get("l20") or [0, 0])[:2]
            hot = n10 >= 10 and n20 >= 12 and hit10 - h20 / n20 >= 0.10
            if (pl.get("mpg") or 0) >= 28 and 0.25 <= q <= 0.45 and m["s"] in ("pts", "pra") and 0.05 <= e < 0.12 and not hot:
                out.append(dict(base, kind="value", star=star))
    # ---- CS2 winners (CS2 Analyst rule)
    if cs2 and CS2_LEGS:
        for m in cs2["upcoming"]:
            if m["start"] <= now_iso or min(m.get("na", 0), m.get("nb", 0)) < 6:
                continue
            for side, team, p, pr in (("A", m["a"], m["ma"], m["pa"]), ("B", m["b"], m["mb"], m["pb"])):
                q = pr.get("ask")
                if not q or not 0.35 <= q <= 0.65:
                    continue
                e = p - q - fee(q)
                if 0.08 <= e <= 0.25:   # CS2: +8..+15 won +34%, +15..+25 still +16% (both halves); over +25 lost
                    out.append(dict(sport="CS2", kind="value", t=f'{m["id"]}-{side}', ev=m["id"], game=f'{m["a"]} vs {m["b"]}', gid=m["id"],
                                    start=m["start"], label=f"{team} wins", p=round(p, 4), q=q, edge=round(e, 4), player=team, combo=m["id"] in elig,
                                    url=f'https://kalshi.com/markets/kxcs2game/counter-strike-2-game/{m["id"].lower()}',
                                    settle=dict(kind="cs2", id=m["id"], side=side)))
    # ---- NHL goals / assists: not used in parlays (lost as parlays in the backtest)
    if False and nhl:
        sched = {g["id"]: g for g in nhl["schedule"]}
        sk = {str(s["id"]): s for s in nhl["skaters"]}
        for pid, kp in (nhl.get("kalshi") or {}).get("players", {}).items():
            s = sk.get(str(pid))
            g = sched.get(kp.get("game"))
            if not s or not g or not g.get("start") or g["start"][:16] <= now_iso or g.get("state") not in ("FUT", "PRE"):
                continue
            for mk, key, word in (("goal", "pGoal", "goal"), ("ast", "pAssist", "assist")):
                mm = next((x for x in kp.get(mk, []) if x.get("line") == 1), None)
                if not mm or not mm.get("ask") or not 0 < mm["ask"] < 1:
                    continue
                ev = mm["ticker"].rsplit("-", 2)[0]
                if ev not in elig:
                    continue
                p, q = (s.get("proj") or {}).get(key) or 0, mm["ask"]
                e = p - q - fee(q)
                if 0.03 <= e <= 0.15 and q >= 0.2:
                    out.append(dict(sport="NHL", kind="value", t=mm["ticker"], ev=ev, game=f'{g["away"]} @ {g["home"]}', gid=g["id"],
                                    start=g["start"], label=f'{s["name"]} 1+ {word}', p=round(p, 4), q=q, edge=round(e, 4), player=str(pid),
                                    url=nhl["kalshi"]["games"].get(kp["event"], {}).get("links", {}).get(mk, "https://kalshi.com"),
                                    settle=dict(kind="nhl", gid=g["id"], pid=str(pid), stat=mk)))
    return out


SOCCER = ["KXEPLGAME", "KXLALIGAGAME", "KXSERIEAGAME", "KXBUNDESLIGAGAME", "KXLIGUE1GAME", "KXMLSGAME", "KXBRASILEIROGAME", "KXLIGAMXGAME", "KXUCLGAME"]
TENNIS = ["KXATPCHALLENGERMATCH", "KXATPMATCH", "KXWTAMATCH", "KXITFMATCH", "KXWTACHALLENGERMATCH", "KXITFWMATCH"]
UFC = ["KXUFCFIGHT"]


def game_name(m, ev):
    import re
    g = re.search(r"\bthe (.+? vs\.? .+?)(?: professional| match| game| fight| in the|,| scheduled)", m.get("rules_primary") or "")
    return g.group(1) if g else ev.split("-", 1)[-1]


def test_legs(now, elig):
    """Paper-only pattern legs (no model): price bands that beat Kalshi in both halves of the study."""
    out, soon = [], (now + timedelta(minutes=30)).isoformat()[:16]
    for series in SOCCER + TENNIS + UFC:
        try:
            ms, cur = [], None
            for _ in range(5):
                q = {"series_ticker": series, "status": "open", "limit": 200}
                if cur:
                    q["cursor"] = cur
                d = get_json(f"{KALSHI}/markets?{urllib.parse.urlencode(q)}")
                ms += d.get("markets", [])
                cur = d.get("cursor")
                if not cur:
                    break
        except Exception:  # noqa: BLE001
            continue
        by_ev = {}
        for m in ms:
            if m["event_ticker"] in elig:
                by_ev.setdefault(m["event_ticker"], []).append(m)
        for ev, mk in by_ev.items():
            start = (mk[0].get("occurrence_datetime") or mk[0].get("expected_expiration_time") or "")[:16]
            if not start or start <= soon:
                continue
            for m in mk:
                try:
                    a = float(m.get("yes_ask_dollars") or 0)
                except ValueError:
                    continue
                title = m.get("title") or m.get("yes_sub_title") or m["ticker"]
                others = [float(x.get("yes_ask_dollars") or 0) for x in mk if x is not m]
                if series in TENNIS:
                    ok, up, sp = 0.35 <= a <= 0.50 and others and max(others) > a, 0.05, "🎾"
                elif series in UFC:
                    ok, up, sp = 0.50 <= a <= 0.65, 0.10, "🥊"
                else:
                    ok, up, sp = 0.50 <= a <= 0.65 and "tie" not in title.lower(), 0.05, "⚽"
                if not ok:
                    continue
                out.append(dict(sport=sp, kind="test", t=m["ticker"], ev=ev, game=game_name(m, ev), gid=ev,
                                start=start + ("Z" if len(start) == 16 else ""), label=title, p=round(a + up, 4), q=a, edge=up, player=ev, combo=True,
                                url=f"https://kalshi.com/markets/{series.lower()}", settle=dict(kind="kalshi", t=m["ticker"])))
    return out


def build(legs, kind, target, n_cards=3, max_legs=12):
    pool = [l for l in legs if l["kind"] == kind]
    pool.sort(key=lambda l: (not l.get("starter"), -l["p"], -l["edge"]) if kind == "safe" else (l["start"], l["q"]) if kind == "test" else (-l["edge"], -l["p"]))
    used, cards = set(), []
    for _ in range(n_cards):
        card, prod, players, per_game = [], 1.0, set(), {}
        for l in pool:
            if l["t"] in used or l["player"] in players or per_game.get(l["gid"], 0) >= 3:
                continue
            card.append(l)
            prod *= l["q"]
            players.add(l["player"])
            per_game[l["gid"]] = per_game.get(l["gid"], 0) + 1
            if prod <= 1 / target or len(card) >= max_legs:
                break
        if not card or prod > 1 / target:
            break
        used.update(l["t"] for l in card)
        cards.append(dict(kind=kind, target=target, legs=card, price=round(prod, 4), mult=round(1 / prod, 1),
                          prob=round(math.prod(l["p"] for l in card), 4), first=min(l["start"] for l in card)))
    return cards


# 🚫 set aside (Dec 6): Safe 2x lost (5 of 15) while Starter 2x / Reb-PRA 2x with the same legs broke even or won, and these
# players sank most safe cards (Dec 2-5: George 0/3, Zion 0/3, Champagnie 0/3, Vassell 2/6). They are kept out of the main
# safe / starters / rebounds cards and shown apart; the Record also shows how it would have gone without them.
ASIDE_KINDS = {"safe2"}
ASIDE_PLAYERS = ["Devin Vassell", "Paul George", "Zion Williamson", "Julian Champagnie"]
SAFE_KINDS = ("safe", "starter", "rebpra")


def blocked_leg(label):
    return any(label.startswith(n + " ") for n in ASIDE_PLAYERS)


def is_aside(c):
    """Safe 2x, or a safe / starters / rebounds card with a blocked player's leg."""
    labels = [l["label"] if isinstance(l, dict) else l for l in c["legs"]]
    return f'{c["kind"]}{c["target"]}' in ASIDE_KINDS or (c["kind"] in SAFE_KINDS and any(blocked_leg(x) for x in labels))


MAX_CARDS_PER_PLAYER = 2   # across all safe / starters cards of a run: one bad leg can't sink every card (Dec 1: Oso in 7 of 8)


def build_safe(legs, target, min_edge=0.0, n_cards=2, max_legs=15, out_kind="safe", expo=None):
    """Many very likely legs up to the target: the best edge first, one leg per player, at most 2 per game.
    `expo` (shared between calls) counts the cards each player is already in, at most MAX_CARDS_PER_PLAYER."""
    expo = {} if expo is None else expo
    pool = sorted([l for l in legs if l["kind"] == "safe" and l["edge"] >= min_edge], key=lambda l: (-l["edge"], -l["p"]))
    used, cards, in_tier = set(), [], set()   # in_tier: a player goes in only one card of this tier
    for _ in range(n_cards):
        card, prod, players, per_game = [], 1.0, set(), {}
        for l in pool:
            if l["t"] in used or l["player"] in players or l["player"] in in_tier or per_game.get(l["gid"], 0) >= 2 or expo.get(l["player"], 0) >= MAX_CARDS_PER_PLAYER:
                continue
            card.append(l)
            prod *= l["q"]
            players.add(l["player"])
            per_game[l["gid"]] = per_game.get(l["gid"], 0) + 1
            if prod <= 1 / target or len(card) >= max_legs:
                break
        if not card or prod > 1 / target:
            break
        used.update(l["t"] for l in card)
        for l in card:
            expo[l["player"]] = expo.get(l["player"], 0) + 1
            in_tier.add(l["player"])
        cards.append(dict(kind=out_kind, target=target, legs=card, price=round(prod, 4), mult=round(1 / prod, 1),
                          prob=round(math.prod(l["p"] for l in card), 4), first=min(l["start"] for l in card)))
    return cards


def build_mix(legs, n_cards=2):
    """📝 Dec 9 paper card: 1 value leg + 3 safe legs that have a real edge (model 2+ pts above the price after the fee).
    Sim Nov 20 - Dec 1 (9 days, one card a day): won 3 of 9 at ~9x, +$16.7 per $1; with 2 value legs it went 0 of 9.
    Safe legs alone: edge +2 or more +4.6% vs -3.2% without. Tracked only, reviewed Dec 29."""
    vals = sorted([l for l in legs if l["kind"] == "value" and l["sport"] == "NBA"], key=lambda l: -l["edge"])
    safes = sorted([l for l in legs if l["kind"] == "safe" and l["sport"] == "NBA" and l["edge"] >= 0.02], key=lambda l: -l["edge"])
    out, seen_v = [], set()
    for v in vals:
        if v["player"] in seen_v:
            continue
        used, pick = {v["player"]}, [v]
        for l in safes:
            if l["player"] not in used:
                pick.append(l); used.add(l["player"])
            if len(pick) == 4:
                break
        if len(pick) < 4:
            break
        seen_v.add(v["player"])
        price = 1.0
        prob = 1.0
        for l in pick:
            price *= l["q"]; prob *= l["p"]
        out.append(dict(kind="mix", target=9, legs=pick, price=round(price, 4), mult=round(1 / (price + fee(price)), 2), prob=round(prob, 4),
                        first=min(l["start"] for l in pick)))
        if len(out) == n_cards:
            break
    return out


def build_pairs(top3, min_mult=4):
    """Value 5x = every pair of the day's Top 3 singles (up to 3 cards). Each leg is in 2 of the 3 cards,
    so one bad leg still leaves a card alive. Backtest Nov 15-29: 42% of cards won (19 of 45), +147% per card,
    green 11 of 15 days, steady in both halves; vs 31% / +100% building cards without repeating legs."""
    cards = []
    for a, b in itertools.combinations(top3, 2):
        prod = a["q"] * b["q"]
        if 1 / prod >= min_mult:
            cards.append(dict(kind="value", target=5, legs=[a, b], price=round(prod, 4), mult=round(1 / prod, 1),
                              prob=round(a["p"] * b["p"], 4), first=min(a["start"], b["start"])))
    return cards


def us_day(iso):
    return (datetime.fromisoformat(iso.replace("Z", "+00:00")) - timedelta(hours=8)).date().isoformat()


def settle_leg(l, nba_cache, cs2_cache, nhl):
    s = l["settle"]
    if s["kind"] == "nba":
        g = nba_cache.get(s["gid"])
        if not g or not g.get("players"):
            return None
        row = next((r for r in g["players"] if r[0] == s["pid"]), None)
        if not row:
            return "void"
        v = {"pts": row[5], "reb": row[6], "ast": row[7], "tpm": row[8], "pra": row[5] + row[6] + row[7]}[s["stat"]]
        return v >= s["line"]
    if s["kind"] == "cs2":
        m = cs2_cache.get(s["id"])
        return None if not m or not m.get("res") else m["res"] == s["side"]
    if s["kind"] == "nhl":
        sk = next((x for x in nhl["skaters"] if str(x["id"]) == s["pid"]), None) if nhl else None
        finished = {gg[8] for t in (nhl or {}).get("teams", []) for gg in t["games"] if len(gg) > 8}
        if s["gid"] not in finished:
            return None
        row = next((r for r in (sk["log"] if sk else []) if len(r) > 13 and r[13] == s["gid"]), None)
        if not row:
            return "void"
        return (row[3] if s["stat"] == "goal" else row[4]) > 0
    if s["kind"] == "kalshi":
        try:
            m = get_json(f"{KALSHI}/markets/{s['t']}").get("market", {})
        except Exception:  # noqa: BLE001
            return None
        return {"yes": True, "no": False}.get(m.get("result")) if m.get("status") in ("settled", "finalized") else None
    return None


# 🏀 Dec 10: second ladder, paper only. NBA props the player cleared in all of his last 10 games (10/10), 60–92¢,
# model edge 2+ pts after the fee. Backtest Nov 15–Dec 1: 84 legs, won 92% vs 83% needed; ladder $5 → $25 reached
# the goal 6 of 14 tries (+$103). One bet at a time (a game lasts ~3 h); same-time tips: the biggest edge.
NBA_LADDER = HERE / "cache" / "ladder_nba.json"
NBA_LADDER_OUT = SITE / "ladder" / "data" / "ladder_nba.json"
NL_START, NL_GOAL, NL_DUR = 5.0, 25.0, 180


def nba_ladder(legs, nba_cache, now):
    from datetime import timedelta
    st = load(NBA_LADDER) or {}
    for l in legs:
        if l.get("sport") != "NBA" or l["kind"] != "safe" or l["t"] in st:
            continue
        h, n = (l.get("l10") or [0, 0])[:2]
        if n < 10 or h < n or not 0.60 <= l["q"] <= 0.92 or l["edge"] < 0.02:
            continue
        st[l["t"]] = dict(label=l["label"], game=l["game"], start=l["start"], q=l["q"], p=l["p"], edge=l["edge"], url=l.get("url"),
                          settle=l["settle"], at=now.isoformat(timespec="minutes"), status="open", won=None)
    for t, x in st.items():
        if x["status"] == "open" and x["start"][:16] <= now.isoformat()[:16]:
            r = settle_leg(x, nba_cache, {}, None)
            if r == "void":
                x["status"] = "void"
            elif r is not None:
                x["status"], x["won"] = "settled", bool(r)
    NBA_LADDER.parent.mkdir(parents=True, exist_ok=True)
    NBA_LADDER.write_text(json.dumps(st, separators=(",", ":")))
    T = lambda s: datetime.fromisoformat((s if ("Z" in s or "+" in s) else s + "Z").replace("Z", "+00:00"))
    xs = sorted([dict(x, t=t) for t, x in st.items() if x["status"] != "void"], key=lambda x: (x["start"], -x["edge"]))
    runs, cur, bank, free, pending = [], [], NL_START, None, None
    for x in xs:
        if free and T(x["start"]) < free:
            continue
        if x["status"] != "settled":
            if T(x["start"]) <= now:
                pending = dict(x, before=round(bank, 2))
            break
        free = T(x["start"]) + timedelta(minutes=NL_DUR)
        before = bank
        bank = bank / (x["q"] + fee(x["q"])) if x["won"] else 0.0
        cur.append(dict(label=x["label"], game=x["game"], start=x["start"], ask=x["q"], won=x["won"], before=round(before, 2), after=round(bank, 2)))
        if not x["won"] or bank >= NL_GOAL:
            runs.append(dict(steps=cur, goal=bank >= NL_GOAL, wins=sum(1 for s_ in cur if s_["won"]), best=round(max([NL_START] + [s_["after"] for s_ in cur]), 2)))
            cur, bank = [], NL_START
    if pending:
        free = T(pending["start"]) + timedelta(minutes=NL_DUR)
    nxt = [dict(label=x["label"], game=x["game"], start=x["start"], ask=x["q"], p=x["p"], edge=x["edge"], url=x.get("url"))
           for x in xs if x["status"] == "open" and T(x["start"]) > now and (not free or T(x["start"]) >= free)][:4]
    sett = [x for x in xs if x["status"] == "settled"]
    done = len(runs)
    NBA_LADDER_OUT.parent.mkdir(parents=True, exist_ok=True)
    NBA_LADDER_OUT.write_text(json.dumps(dict(
        generatedAt=now.isoformat(timespec="seconds"), start=NL_START, goal=NL_GOAL, since="2026-12-10", paper=True,
        legs=dict(n=len(sett), won=sum(1 for x in sett if x["won"]), need=round(sum(x["q"] + fee(x["q"]) for x in sett) / len(sett), 3) if sett else None),
        summary=dict(attempts=done, goal=sum(1 for r in runs if r["goal"]), spent=done * NL_START, won=round(sum(r["best"] for r in runs if r["goal"]), 2)),
        current=dict(bank=round(bank, 2), steps=cur, pending={k: pending[k] for k in ("label", "game", "start", "q", "before")} if pending else None),
        next=nxt, runs=runs[::-1][:20]), separators=(",", ":")))


def main():
    now = datetime.now(timezone.utc)
    t0 = time.time()
    try:
        elig = eligible_events()
    except Exception as e:  # noqa: BLE001
        print(f"collection lookup failed: {e}", file=sys.stderr)
        elig = set()
    legs = legs_now(now, elig)
    try:
        legs += test_legs(now, elig) if TEST_CARDS else []
    except Exception as e:  # noqa: BLE001
        print(f"test legs failed: {e}", file=sys.stderr)
    # top 3 single legs of the day (bet alone): value legs, the 8-12 pt edge band first (best in the backtest)
    # singles are bet alone, so any value leg counts; parlays only use legs Kalshi lets you combine
    singles = sorted([l for l in legs if l["kind"] == "value"], key=lambda l: (not 0.08 <= l["edge"] <= 0.12, -l["edge"]))
    combo_legs = [l for l in legs if l.get("combo")]
    seen_p, top3 = set(), []
    for l in singles:
        if l["player"] not in seen_p:
            top3.append(l); seen_p.add(l["player"])
        if len(top3) == 3:
            break
    cards = [dict(kind="single", target=1, legs=[l], price=l["q"], mult=round(1 / (l["q"] + fee(l["q"])), 2), prob=l["p"], first=l["start"]) for l in top3]
    # strong legs Kalshi won't let you combine: their own section, bet alone (8+ pt edge, best band first)
    solo_pool, seen_s = [], set()
    for l in singles:
        if l.get("combo") or not 0.08 <= l["edge"] <= (0.25 if l["sport"] == "CS2" else 0.15) or l["player"] in seen_s:
            continue
        solo_pool.append(l)
        seen_s.add(l["player"])
        if len(solo_pool) == 5:
            break
    cards += [dict(kind="solo", target=1, legs=[l], price=l["q"], mult=round(1 / (l["q"] + fee(l["q"])), 2), prob=l["p"], first=l["start"]) for l in solo_pool]
    pair_src = [l for l in top3 if l.get("combo")]
    if len(pair_src) < 3:   # fill the pairs with the best combinable value legs
        seen_p = {l["player"] for l in pair_src}
        for l in sorted([l for l in combo_legs if l["kind"] == "value"], key=lambda l: (not 0.08 <= l["edge"] <= 0.12, -l["edge"])):
            if len(pair_src) == 3:
                break
            if l["player"] not in seen_p:
                pair_src.append(l)
                seen_p.add(l["player"])
    cards += build_pairs(pair_src) + build([l for l in combo_legs if l["sport"] != "NBA" or not l.get("star")], "value", 10) + (build(combo_legs, "test", 5) if TEST_CARDS else [])
    # 🚫 Safe 2x is built as before (all legs, own player limit) but shown apart; the main safe cards skip the blocked players
    cards += build_safe(combo_legs, 2, expo={})
    combo_legs = [l for l in combo_legs if not (l["kind"] == "safe" and blocked_leg(l["label"]))]
    expo = {}   # cards per player across the safe and starters cards
    cards += build_safe(combo_legs, 5, expo=expo) + build_safe(combo_legs, 10, min_edge=0.02, expo=expo)
    cards += build_mix(combo_legs)   # 📝 paper (Dec 9)
    # 🟢 starters-only safe cards: the same safe legs, only players who started all of their last 5 games
    # (303 games: 9/10 props hit ~85% for steady starters vs ~80% for steady bench players)
    starters = [l for l in combo_legs if l["sport"] == "NBA" and l.get("role") == "start"]
    cards += build_safe(starters, 2, out_kind="starter", expo=expo) + build_safe(starters, 5, out_kind="starter", expo=expo)
    # 🧱 rebounds / PRA safe legs of players with 26+ min a game (Nov 20-29, 9/10 legs: hit 89% at 81c, +8% a leg;
    # cards 2x won 12 of 15, 5x 4 of 8, vs 11/18 and 4/16 with every safe leg). Own player limit: a separate test
    rebs = [l for l in combo_legs if l["sport"] == "NBA" and l.get("stat") in ("reb", "pra") and l.get("mpg", 0) >= 26]
    expo_r = {}
    cards += build_safe(rebs, 2, out_kind="rebpra", expo=expo_r) + build_safe(rebs, 5, out_kind="rebpra", expo=expo_r)
    # 🔒 lock the first cards of each type per (US) day. Rebuilt cards chase legs whose price fell during the day,
    # and in Nov 30 – Dec 2 the first versions won clearly more (value 6/23 vs 2/23, singles 5/10 vs 2/10).
    # Later versions are still shown, marked "updated".
    lock = load(LOCK) or {}
    lock = {k: v for k, v in lock.items() if v["first"][:16] >= (now - timedelta(days=3)).isoformat()[:16]}
    if not CS2_LEGS:   # Dec 8: drop the not-started locked cards that still carry a CS2 leg
        lock = {k: v for k, v in lock.items() if not (v["first"][:16] > now.isoformat()[:16] and any(l["sport"] == "CS2" for l in v["legs"]))}
    locked_groups = {(v["kind"], v["target"], v["day"]) for v in lock.values()}
    new_groups = {}
    for c in cards:
        g = (c["kind"], c["target"], us_day(c["first"]))
        if c["kind"] != "test" and g not in locked_groups:
            new_groups.setdefault(g, []).append(c)
    for g, cs in new_groups.items():
        for c in cs:
            key = c["kind"] + str(c["target"]) + ":" + ",".join(sorted(l["t"] for l in c["legs"]))
            lock[key] = dict(c, day=g[2], lockedAt=now.isoformat(timespec="minutes"))
    LOCK.write_text(json.dumps(lock, separators=(",", ":")))
    lock_keys = set(lock)
    all_groups = {(v["kind"], v["target"], v["day"]) for v in lock.values()}
    fresh = []
    for c in cards:
        key = c["kind"] + str(c["target"]) + ":" + ",".join(sorted(l["t"] for l in c["legs"]))
        if key in lock_keys:
            continue
        if (c["kind"], c["target"], us_day(c["first"])) in all_groups:
            c = dict(c, upd=True)
        fresh.append(c)
    now16 = now.isoformat()[:16]
    cards = [dict(v, lock=True) for v in sorted(lock.values(), key=lambda v: v["lockedAt"]) if v["first"][:16] > now16] + fresh
    store = load(STORE) or {}
    # keep only the first 3 cards of each type per day (older runs saved every rebuild of the cards)
    seen_n, pruned = {}, {}
    for key, r in sorted(store.items(), key=lambda kv: kv[1]["at"]):
        g = (r["kind"], r["target"], r.get("day") or us_day(r["first"]))
        if seen_n.get(g, 0) < (5 if g[0] == "solo" else 3):
            seen_n[g] = seen_n.get(g, 0) + 1
            pruned[key] = dict(r, day=g[2])
    store = pruned
    for c in cards:
        key = c["kind"] + str(c["target"]) + ":" + ",".join(sorted(l["t"] for l in c["legs"]))
        if key in store:
            continue
        # cards are rebuilt every 20 min as prices move: the record keeps only the first 3 of each type per (US) day
        day = us_day(c["first"])
        if sum(1 for r in store.values() if r["kind"] == c["kind"] and r["target"] == c["target"] and r.get("day", us_day(r["first"])) == day) >= (5 if c["kind"] == "solo" else 3):
            continue
        store[key] = dict(c, legs=[{k: v for k, v in l.items() if k != "alt"} for l in c["legs"]], day=day, at=now.isoformat(timespec="minutes"), status="open", won=None)
    # every card the app showed, so the ones you saw (and maybe bet) can always be found with their result
    seen = load(SEEN) or {}
    seen_cut = (now - timedelta(days=4)).isoformat()[:16]
    seen = {k: v for k, v in seen.items() if v["first"][:16] >= seen_cut}
    for c in cards:
        if c["kind"] == "test":
            continue
        key = c["kind"] + str(c["target"]) + ":" + ",".join(sorted(l["t"] for l in c["legs"]))
        if key in seen:
            seen[key]["last"] = now.isoformat(timespec="minutes")
            seen[key]["mult"] = c["mult"]
        else:
            seen[key] = dict(c, day=us_day(c["first"]), at=now.isoformat(timespec="minutes"), last=now.isoformat(timespec="minutes"), status="open", won=None)
    nba_cache = load(HERE / "cache" / "nba_games.json") or {}
    cs2_cache = load(HERE / "cache" / "cs2_matches.json") or {}
    nhl = load(SITE / "data" / "nhl.json")
    recent_cut = (now - timedelta(hours=14)).isoformat()[:16]
    for key, c in list(store.items()) + list(seen.items()):
        live_window = c["first"][:16] <= now.isoformat()[:16] and max(l["start"] for l in c["legs"])[:16] >= recent_cut
        if c["status"] != "open" and not live_window:
            continue
        res = [settle_leg(l, nba_cache, cs2_cache, nhl) for l in c["legs"]]
        c["lr"] = [r if r in (True, False, "void") else None for r in res]   # per-leg result, shown while the card plays
        if c["status"] != "open":
            continue
        if any(r is False for r in res):
            c.update(status="settled", won=False)
        elif all(r == "void" for r in res):
            c["status"] = "void"
        elif all(r is True or r == "void" for r in res):
            c.update(status="settled", won=any(r is True for r in res))
        elif c["first"] < (now - timedelta(days=3)).isoformat()[:16]:
            c["status"] = "void"
    # closing line value of each card: product of the legs' closing prices vs the card price when it was saved
    sys.path.insert(0, str(HERE))
    import picks as P_
    cs2_log = load(HERE / "cache" / "cs2_prices.json") or {}
    calls = 0
    old = (now - timedelta(days=3)).isoformat()[:16]
    for key, c in store.items():
        if c.get("clv") is not None or c["kind"] == "test" or c["first"][:16] > (now - timedelta(minutes=5)).isoformat()[:16] or c["first"][:16] < old:
            continue
        closes = []
        for l in c["legs"]:
            if l["start"][:16] > (now - timedelta(minutes=5)).isoformat()[:16]:
                closes = None
                break
            if l["sport"] == "CS2":
                q = (cs2_log.get(l["ev"]) or {}).get("pa" if l["settle"].get("side") == "A" else "pb") or {}
                cl = round((q["ask"] + q["bid"]) / 2, 4) if q.get("ask") and q.get("bid") is not None else q.get("ask")
            elif calls < 60:
                calls += 1
                cl = P_.kalshi_close(l["t"], l["start"])
            else:
                cl = None
            if cl is None or not 0 < cl < 1:
                closes = None
                break
            closes.append(cl)
        if closes:
            c["close"] = round(math.prod(closes), 4)
            c["clv"] = round(c["close"] - c["price"], 4)
    STORE.write_text(json.dumps(store, separators=(",", ":")))
    SEEN.write_text(json.dumps(seen, separators=(",", ":")))
    seen_out = sorted([c for c in seen.values() if c["first"][:16] <= now.isoformat()[:16] or c["status"] != "open"],
                      key=lambda c: (c["first"], c["kind"], c["target"]), reverse=True)[:600]

    def agg(rows):
        s = [r for r in rows if r["status"] == "settled"]
        w = [r for r in s if r["won"]]
        return dict(cards=len(rows), settled=len(s), won=len(w), open=sum(1 for r in rows if r["status"] == "open"),
                    pnl=round(sum((r["mult"] if r["won"] else 0) - 1 for r in s), 2),
                    clvN=sum(1 for r in rows if r.get("clv") is not None),
                    clvBeat=(round(sum(1 for r in rows if (r.get("clv") or 0) > 0) / max(1, sum(1 for r in rows if r.get("clv") is not None)), 3)
                             if any(r.get("clv") is not None for r in rows) else None))   # singles: mult already includes the fee
    rows_all = list(store.values())
    # 🔒 the record counts only the first cards of each type per day (the run that first built them: the locked ones you
    # see and bet); the later rebuilt versions are tracked apart for comparison (Dec 6: value firsts 6/15 vs rebuilt 4/30)
    g_first = {}
    for r in rows_all:
        g = (r["kind"], r["target"], r.get("day") or us_day(r["first"]))
        g_first[g] = min(g_first.get(g, r["at"]), r["at"])
    for r in rows_all:
        r["isFirst"] = r["at"] == g_first[(r["kind"], r["target"], r.get("day") or us_day(r["first"]))]
    rows = [r for r in rows_all if r["isFirst"]]
    later = [r for r in rows_all if not r["isFirst"]]
    kinds = ("safe2", "safe5", "safe10", "starter2", "starter5", "rebpra2", "rebpra5", "single1", "solo1", "value5", "value10", "test5", "mix9")
    track = {k: agg([r for r in rows if f'{r["kind"]}{r["target"]}' == k]) for k in kinds}
    track["all"] = agg([r for r in rows if r["kind"] not in ("test", "mix")])
    track_later = {k: agg([r for r in later if f'{r["kind"]}{r["target"]}' == k]) for k in kinds}
    track_later["all"] = agg([r for r in later if r["kind"] not in ("test", "mix") and not is_aside(r)])
    # 🚫 the same record without Safe 2x and the safe cards of the blocked players (what it would have been)
    clean = [r for r in rows if r["kind"] not in ("test", "mix") and not is_aside(r)]
    track_clean = {k: agg([r for r in clean if f'{r["kind"]}{r["target"]}' == k]) for k in track if k not in ("all", "test5", "mix9")}
    track_clean["all"] = agg(clean)
    track_clean["aside"] = agg([r for r in rows if r["kind"] not in ("test", "mix") and is_aside(r)])
    recent = sorted([r for r in rows_all if r["kind"] != "test"], key=lambda r: (r["first"], r["at"]), reverse=True)[:60]
    recent += sorted([r for r in rows_all if r["kind"] == "test"], key=lambda r: (r["first"], r["at"]), reverse=True)[:20]
    # cards of the record whose games already started: they stay on the Parlays tab, with each leg's result,
    # until ~14 h after their last leg's start (finished games of the night)
    started = sorted([r for r in rows_all if r["first"][:16] <= now.isoformat()[:16] and max(l["start"] for l in r["legs"])[:16] >= recent_cut],
                     key=lambda r: (r["kind"] == "test", r["first"]))
    # ESPN's confirmed lineups (around tip-off) and each player's recent role, to warn on legs already bought
    nba_d = load(SITE / "nba" / "data" / "nba.json") or {}
    lineup = {m["pid"]: m["lu"] for m in nba_d.get("markets", []) if m.get("lu")}
    roles = {m["pid"]: m["st5"] for m in nba_d.get("markets", []) if m.get("role") == "mixed"}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=now.isoformat(timespec="seconds"), cards=cards, lineup=lineup, roles=roles, legsAvailable=sum(1 for l in legs if l["kind"] != "test"),
                                   eligibleEvents=len(elig), track=track, trackClean=track_clean, trackLater=track_later,
                                   aside=dict(kinds=sorted(ASIDE_KINDS), players=ASIDE_PLAYERS,
                                              legs=[{k: l.get(k) for k in ("label", "game", "start", "p", "q", "url", "l10")} for l in legs if l["kind"] == "safe" and blocked_leg(l["label"])]),
                                   recent=[{k: r.get(k) for k in ("kind", "target", "mult", "prob", "status", "won", "at", "first", "day", "isFirst")} | {"legs": [l["label"] for l in r["legs"]]} for r in recent],
                                   seen=[{k: r.get(k) for k in ("kind", "target", "mult", "status", "won", "at", "last", "first", "day", "lr")} | {"legs": [l["label"] for l in r["legs"]]} for r in seen_out],
                                   started=[{k: r.get(k) for k in ("kind", "target", "mult", "price", "prob", "status", "won", "first", "lr")} | {"legs": r["legs"]} for r in started]),
                              separators=(",", ":")))
    try:
        nba_ladder(legs, nba_cache, now)
    except Exception as e:  # noqa: BLE001
        print(f"nba ladder failed: {e}", file=sys.stderr)
    print(f"OK {OUT} legs={len(legs)} cards={len(cards)} eligible events={len(elig)} track={track['all']} in {time.time() - t0:.0f}s", file=sys.stderr)


if __name__ == "__main__":
    main()
