"""
Analyst track record: store every Analyst pick that has a Kalshi price, then settle it.

A pick is saved the first time it appears (price and probability at that moment) and never overwritten.
Settlement:
  NHL       - from the player's game log once the game is final (goal / point / assist in that game);
              a player who did not dress is "void" (excluded).
  eSports   - from the Kalshi result of the match.
Profit is per $1 staked buying "Yes" at the ask, after Kalshi's trading fee
(fee per contract = ceil(0.07 * price * (1 - price) * 100) / 100).

Stored in nhl_dashboard/cache/picks_<sport>.json; a summary goes into each page's data file.
"""
from __future__ import annotations

import json
import math
from datetime import datetime, timedelta, timezone
from pathlib import Path

CACHE = Path(__file__).parent / "cache"


MIN_NET = 0.03        # minimum edge after Kalshi's fee for any pick
GOAL_MAX_ASK = 0.30  # NHL goal picks only under 30c
MIN_NET_DRAW = 0.06   # eSoccer draws: only with a big edge (0 of 9 in the first day at +2-4 pts)


# ⭐ in Best Bets (eBasketball only): 🔥 picks at 65-80c. Dec 29 study: 156 picks, 81% won, +12.0%; judged on the picks after it
STAR = (0.65, 0.80)
STAR_SINCE = "2026-12-30"


def net_edge(p, ask):
    return p - ask - fee(ask)


def rating(edge):
    return "Strong" if edge >= 0.06 else "Good" if edge >= 0.035 else "Moderate"


def fee(price):
    return math.ceil(0.07 * price * (1 - price) * 100 - 1e-9) / 100


def profit_per_dollar(price, won):
    cost = price + fee(price)
    return ((1.0 if won else 0.0) - cost) / cost


def load(sport):
    p = CACHE / f"picks_{sport}.json"
    return json.loads(p.read_text()) if p.exists() else {}


def save(sport, store):
    CACHE.mkdir(parents=True, exist_ok=True)
    (CACHE / f"picks_{sport}.json").write_text(json.dumps(store, separators=(",", ":")))


def add(store, key, **pick):
    if key not in store:
        pick.update(rating=rating(pick["edge"]), status="open", won=None, pnl=None)
        store[key] = pick


def settle(store, key, won):
    p = store[key]
    if p["status"] != "open":
        return
    if won is None:
        p.update(status="void")
        return
    p.update(status="settled", won=bool(won), pnl=round(profit_per_dollar(p["ask"], won), 4))


def clv_stats(rs):
    """Closing line value: the closing price (last quote before kick-off) minus the price when the pick was made.
    Positive = the market moved our way after the pick, the main sign of a real edge long before profits show it."""
    c = [r["clv"] for r in rs if r.get("clv") is not None]
    if not c:
        return dict(clvN=0, clvAvg=None, clvBeat=None)
    return dict(clvN=len(c), clvAvg=round(sum(c) / len(c), 4), clvBeat=round(sum(1 for x in c if x > 0) / len(c), 4),
                clvSame=round(sum(1 for x in c if x == 0) / len(c), 4))


def attach_clv(name, plog, now):
    """Give every started pick its closing price from the pre-match price log (sport's *_prices.json)."""
    store = load(name)
    now_iso = now.isoformat()[:16]
    changed = False
    for key, pk in store.items():
        if (pk.get("clv") is not None and pk.get("clv_v") == 2) or pk["start"][:16] > now_iso or key not in plog:
            continue
        side = {"A": "pa", "B": "pb", "T": "pt"}.get(pk.get("side"))
        q = (plog[key].get(side) or {}) if side else {}
        ask, bid = q.get("ask"), q.get("bid")
        if ask is None or not 0 < ask < 0.99:   # 99c = nobody selling: no closing price
            continue
        # the mid of the closing quote (the ask alone is biased when the spread widens right before kick-off), but only
        # with a real bid: an empty bid (0) halved the mid (CS2 Fortress: 18c "close" while it traded 36-44c)
        close = round((ask + bid) / 2, 4) if bid and 0 < bid < ask else ask
        pk["clv_v"] = 2
        pk["close"] = close
        pk["clv"] = round(close - pk["ask"], 4)
        changed = True
    if changed:
        save(name, store)


def kalshi_close(ticker, start_iso, api=None):
    """Last traded Yes price before kick-off (Kalshi trades endpoint), or None."""
    import os
    import urllib.parse
    import urllib.request
    api = api or os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
    st = int(datetime.fromisoformat(start_iso.replace("Z", "+00:00") if "T" in start_iso else start_iso + "T00:00:00+00:00").timestamp())
    url = f"{api}/markets/trades?" + urllib.parse.urlencode({"ticker": ticker, "max_ts": st, "limit": 1})
    req = urllib.request.Request(url, headers={"User-Agent": "radar-clv/1.0", "Accept": "application/json"})
    if "workers.dev" in api:
        req.add_header("Origin", "https://kennethtp-maker.github.io")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            t = (json.loads(r.read().decode()).get("trades") or [None])[0]
    except Exception:  # noqa: BLE001
        return None
    p = t and t.get("yes_price_dollars")
    return float(p) if p is not None else None


def attach_clv_trades(name, now, max_calls=80):
    """CLV for picks stored with a market ticker (NBA key, NHL 't'): closing = last trade before the start."""
    store = load(name)
    now_iso = (now - timedelta(minutes=5)).isoformat()[:16]
    old = (now - timedelta(days=3)).isoformat()[:16]
    calls, changed = 0, False
    for key, pk in store.items():
        if pk.get("clv") is not None or calls >= max_calls:
            continue
        start = pk.get("start") or ""
        if not start or start[:16] > now_iso or start[:16] < old:
            continue
        ticker = pk.get("t") or (key if str(key).startswith("KX") else None)
        if not ticker:
            continue
        calls += 1
        close = kalshi_close(ticker, start)
        if close is None or not 0 < close < 1:
            continue
        pk["close"] = close
        pk["clv"] = round(close - pk["ask"], 4)
        changed = True
    if changed:
        save(name, store)


def fire_players(rows):
    """Record of every player's 🔥 picks at 60-80c (eSoccer / eBasketball), same count and return as the ladder's hot list.

    Dec 30 check, a player's label set only with earlier days: eSoccer hot players' next picks +16% (77 of 307) vs +6% for all
    🔥, but mostly one player who stopped (+10% on 47 without him); eBasketball hot +15% vs +13%, no real difference. NBA props:
    hot players' next props -1.8%, same as everyone. So the list describes the past; the 🔥 rule is what carries the profit.
    """
    rec = {}
    for r in sorted(rows, key=lambda r: r["start"]):
        if not r.get("fire") or r["status"] != "settled" or not 0.60 <= r["ask"] <= 0.80:
            continue
        x = rec.setdefault(r["label"].rsplit(" wins", 1)[0], dict(n=0, won=0, cost=0.0, pnl=0.0))
        c = r["ask"] + fee(r["ask"])
        x["n"] += 1
        x["won"] += bool(r["won"])
        x["cost"] += c
        x["pnl"] += (1 if r["won"] else 0) - c
        x["last"] = r["start"]
    return [dict(name=k, n=v["n"], won=v["won"], roi=round(v["pnl"] / v["cost"], 3), last=v["last"]) for k, v in sorted(rec.items(), key=lambda kv: -kv[1]["won"])]


FIRE_ONLY_SINCE = "2026-12-30"   # eSoccer: from here on the page shows 🔥 picks only; the others are still recorded, to keep checking


def fire_split(rows):
    """🔥 vs no 🔥, and ⭐ = 🔥 with an edge of 8+ pts. Dec 30 study, eSoccer: 🔥 74% of 416, +7%, both halves +;
    no 🔥 42% of 354, -13%, both halves -; ⭐ 79% of 106, +18% (+18% / +18%), but two players made 72 of the 106 and since
    Dec 22 there was only one. A model retrained daily on form, session, teams and the price did not beat Kalshi's price."""
    fire = [r for r in rows if r.get("fire")]
    return dict(fire=fire, noFire=[r for r in rows if not r.get("fire")], star8=[r for r in fire if 0.08 <= r["edge"] <= 0.15],
                fireNew=[r for r in fire if r["start"] >= FIRE_ONLY_SINCE])


def summary(store, recent=60):
    rows = [dict(v, key=k) for k, v in store.items()]

    def agg(rs):
        s = [r for r in rs if r["status"] == "settled"]
        n = len(s)
        return dict(picks=len(rs), settled=n, open=sum(1 for r in rs if r["status"] == "open"),
                    wins=sum(1 for r in s if r["won"]), hit=round(sum(1 for r in s if r["won"]) / n, 4) if n else None,
                    avgProb=round(sum(r["p"] for r in s) / n, 4) if n else None,
                    avgPrice=round(sum(r["ask"] for r in s) / n, 4) if n else None,
                    pnl=round(sum(r["pnl"] for r in s), 3), roi=round(sum(r["pnl"] for r in s) / n, 4) if n else None,
                    **clv_stats(rs))

    by = {k: agg([r for r in rows if r["rating"] == k]) for k in ("Strong", "Good", "Moderate")}
    markets = sorted({r["market"] for r in rows})
    first = min((r["at"] for r in rows), default=None)
    last_rows = sorted(rows, key=lambda r: r["start"], reverse=True)[:recent]
    star = [r for r in rows if r.get("fire") and STAR[0] <= (r.get("ask") or 0) <= STAR[1]]
    by_player = {}
    for r in rows:
        if r.get("pid") is None or r["status"] != "settled":
            continue
        x = by_player.setdefault(str(r["pid"]), [0, 0])
        x[0] += 1
        x[1] += 1 if r["won"] else 0
    return dict(since=first, all=agg(rows), star=dict(all=agg(star), new=agg([r for r in star if r["start"] >= STAR_SINCE]), since=STAR_SINCE), firePlayers=fire_players(rows), split={k: agg(v) for k, v in fire_split(rows).items()}, byRating=by, byPlayer=by_player, byMarket={m: agg([r for r in rows if r["market"] == m]) for m in markets},
                recent=[{k: r.get(k) for k in ("start", "label", "market", "p", "ask", "edge", "rating", "status", "won", "pnl", "game", "gid", "pid", "line", "close", "clv", "fire", "key", "side", "t")} for r in last_rows])


# ------------------------------------------------------------------ eSports
def us_day(iso):
    return (datetime.fromisoformat(iso.replace("Z", "+00:00")) - timedelta(hours=8)).date()


def esoccer_alerts(m, k, day_rec):
    """Red flags for picking side k (A/B). Live record Nov 27-30: picks with 0 flags won 68% (+22%),
    1 flag 44%, 2+ flags 32%. day_rec(name, start) -> (wins, draws, losses) earlier the same US day."""
    me, op = (m["a"], m["b"]) if k == "A" else (m["b"], m["a"])
    out = []
    ea, eb = m.get("ea"), m.get("eb")
    if ea is not None and eb is not None and ((ea - eb) if k == "A" else (eb - ea)) < 75:
        out.append("small Elo lead")
    h = m.get("h2h") or [0, 0, 0]
    w, l = (h[0], h[2]) if k == "A" else (h[2], h[0])
    if w + l + h[1] >= 3 and w < l:
        out.append("loses the head-to-head")
    mw, md, ml = day_rec(me, m["start"])
    if mw + md + ml >= 3 and ml > mw:
        out.append("bad day")
    ow, od, ol = day_rec(op, m["start"])
    if ow + od + ol >= 3 and ow > ol:
        out.append("rival on a good day")
    return out


def esports(sport, upcoming, done, now, rel=None, lp=None):
    """lp: CS2 team rosters from Liquipedia (liquipedia.py). rel: the data-pick reliability flags. Players / pairs flagged unreliable (the data pick on them hit far
    below usual in both halves of the history) are skipped: in the live record those picks lost (Lexi, July...)."""
    store = load(sport)
    rel = rel or {}
    bad_pick = {k for k, v in (rel.get("pick") or {}).items() if v[0] < 0}
    bad_pair = {k for k, v in (rel.get("pair") or {}).items() if v[0] < 0}
    day_cache = {}
    if sport == "esoccer":
        for d in done:
            dd = us_day(d["start"])
            for pl, res in ((d["a"], {"A": "W", "T": "D", "B": "L"}[d["res"]]), (d["b"], {"A": "L", "T": "D", "B": "W"}[d["res"]])):
                day_cache.setdefault((pl, dd), []).append((d["start"], res))

    def day_rec(name, start):
        rs = [r for t, r in day_cache.get((name, us_day(start)), []) if t < start]
        return rs.count("W"), rs.count("D"), rs.count("L")
    soon = (now + timedelta(minutes=30)).isoformat()[:16]
    for m in upcoming:
        if m["start"] <= now.isoformat()[:16]:
            continue  # already started: in-game price
        if sport == "esoccer" and m["start"] < soon:
            continue  # under 30 min to kick-off: the price has caught up (live record: 38% won vs 63% earlier)
        if min(m.get("na", 99), m.get("nb", 99)) < 6:
            continue  # too few results for one side (CS2 teams): the rating is not reliable yet
        opts = [("A", m["a"] + " wins", m["ma"], m["pa"]["ask"]), ("B", m["b"] + " wins", m["mb"], m["pb"]["ask"])]
        if m.get("pt") and m["pt"].get("ask") is not None and m["md"] and sport != "esoccer":  # eSoccer draws went 0-11
            opts.append(("T", "Draw", m["md"], m["pt"]["ask"]))
        opts = [(k, lbl, p, a, net_edge(p, a)) for k, lbl, p, a in opts if a and 0 < a < 1]
        min_net = 0.05 if sport == "cs2" else MIN_NET   # thinner model for CS2 teams: ask for a bigger edge
        opts = [o for o in opts if o[4] >= (MIN_NET_DRAW if o[0] == "T" else min_net)]
        if sport == "esoccer":
            # live record (Nov 27-30): net edges over 15 pts won 1 of 5 (news the model can't see), as in NBA
            opts = [o for o in opts if o[4] <= 0.15]
            if " vs ".join(sorted((m["a"], m["b"]))) in bad_pair:
                continue
            opts = [o for o in opts if (m["a"] if o[0] == "A" else m["b"]) not in bad_pick]
            opts = [o for o in opts if o[0] != "T" and not esoccer_alerts(m, o[0], day_rec)]
        if sport == "cs2":
            # backtest vs real pre-match prices (Nov 2026): underdogs under 35c lost money, 35-65c won in both halves
            opts = [o for o in opts if 0.35 <= o[3] <= 0.65]
            if lp:
                # Liquipedia (Dec 2 check, 168 picks): teams with a page and no roster change in 30 days -5% (both halves);
                # small teams without a page +22% / +35%, teams that just changed players +58% / +85%
                import liquipedia
                opts = [o for o in opts if liquipedia.status(lp, m["a"] if o[0] == "A" else m["b"], m["start"][:10]) != "stable"]
        if not opts:
            continue
        fire = set(m.get("fire") or [])
        # a pick with a 70%+ historical signal (🔥) goes first, then the larger edge
        k, lbl, p, a, e = max(opts, key=lambda o: (o[0] in fire, o[4]))
        add(store, m["id"], at=now.isoformat(timespec="minutes"), start=m["start"], game=f'{m["a"]} vs {m["b"]}',
            label=lbl, market=k if k == "T" else "Win", side=k, p=round(p, 4), ask=a, edge=round(e, 4), fire=k in fire)
    res = {m["id"]: m["res"] for m in done}
    for key, pk in store.items():
        if pk["status"] == "open" and key in res:
            settle(store, key, res[key] == pk["side"])
        elif pk["status"] == "open" and pk["start"] < (now - timedelta(days=2)).isoformat()[:16]:
            pk["status"] = "void"
    save(sport, store)
    return summary(store)


# ------------------------------------------------------------------ underdogs
def esoccer_dog(m, day_rec):
    """eSoccer paper test: underdog at 20-35c that is on a good day while the favourite is on a bad day
    (3+ games today each). Search of 84 filters on 5,781 underdogs (Nov 14-30): won 43% at 32c, +51% / +6%
    in the two halves. Weak evidence, so it is only tracked."""
    qa, qb = (m.get("pa") or {}).get("ask"), (m.get("pb") or {}).get("ask")
    if not qa or not qb or qa == qb or min(m.get("na", 0), m.get("nb", 0)) < 6:
        return None
    k = "A" if qa < qb else "B"
    q = qa if k == "A" else qb
    if not 0.20 <= q < 0.35:
        return None
    dog, fav = (m["a"], m["b"]) if k == "A" else (m["b"], m["a"])
    dw, dd, dl = day_rec(dog, m["start"])
    fw, fd, fl = day_rec(fav, m["start"])
    if dw + dd + dl >= 3 and dw > dl and fw + fd + fl >= 3 and fl > fw:
        p = m["ma"] if k == "A" else m["mb"]
        return dict(side=k, label=dog + " wins", p=round(p, 4), ask=q, edge=round(net_edge(p, q), 4),
                    why=f"{dog} {dw}-{dd}-{dl} today vs {fav} {fw}-{fd}-{fl}")
    return None


def dog_rule(sport, m):
    """The Underdog Analyst's pick for a match, or None. Backtest vs real pre-match Kalshi prices (Nov 2026):
    CS2: underdog at 35-50c with a 5+ pt net edge -> won 52% at 41c, +20% (146 bets, both halves positive).
    eBasketball: underdog at 35-50c that our model makes the favourite, or that leads the head-to-head (3+ meetings)
    with a 3+ pt edge -> won 60-67% at ~48c, +20-35% (24-47 bets: small, so it runs as a paper test).
    eSoccer, NBA props, NHL/NBA winners: underdogs lost money, so there is no Underdog Analyst there."""
    if sport not in ("cs2", "ebasketball") or min(m.get("na", 0), m.get("nb", 0)) < 6:
        return None
    qa, qb = (m.get("pa") or {}).get("ask"), (m.get("pb") or {}).get("ask")
    if not qa or not qb or qa == qb:
        return None
    k = "A" if qa < qb else "B"
    q, p = (qa, m["ma"]) if k == "A" else (qb, m["mb"])
    if not 0.35 <= q < 0.50:
        return None
    e = net_edge(p, q)
    h = m.get("h2h") or [0, 0, 0]
    dw, dl = (h[0], h[2]) if k == "A" else (h[2], h[0])
    if sport == "cs2":
        ok, why = e >= 0.05, "edge"
    else:
        ok = p >= 0.5 or (dw + dl >= 3 and dw > dl and e >= 0.03)
        why = "model favourite" if p >= 0.5 else "leads head-to-head"
    if not ok:
        return None
    return dict(side=k, label=(m["a"] if k == "A" else m["b"]) + " wins", p=round(p, 4), ask=q, edge=round(e, 4), why=why)


def underdogs(sport, upcoming, done, now):
    if sport not in ("cs2", "ebasketball", "esoccer"):
        return None
    store = load(sport + "_dog")
    day_cache = {}
    if sport == "esoccer":
        for d in done:
            dd = us_day(d["start"])
            for pl, res in ((d["a"], {"A": "W", "T": "D", "B": "L"}[d["res"]]), (d["b"], {"A": "L", "T": "D", "B": "W"}[d["res"]])):
                day_cache.setdefault((pl, dd), []).append((d["start"], res))

    def day_rec(name, start):
        rs = [r for t, r in day_cache.get((name, us_day(start)), []) if t < start]
        return rs.count("W"), rs.count("D"), rs.count("L")
    for m in upcoming:
        if m["start"] <= now.isoformat()[:16]:
            continue
        if sport == "esoccer":
            d = esoccer_dog(m, day_rec)
            if d:
                add(store, m["id"], at=now.isoformat(timespec="minutes"), start=m["start"], game=f'{m["a"]} vs {m["b"]}',
                    market="Win", **d)
            continue
        d = dog_rule(sport, m)
        if d:
            add(store, m["id"], at=now.isoformat(timespec="minutes"), start=m["start"], game=f'{m["a"]} vs {m["b"]}',
                market="Win", **d)
    res = {m["id"]: m["res"] for m in done}
    for key, pk in store.items():
        if pk["status"] == "open" and key in res:
            settle(store, key, res[key] == pk["side"])
        elif pk["status"] == "open" and pk["start"] < (now - timedelta(days=2)).isoformat()[:16]:
            pk["status"] = "void"
    save(sport + "_dog", store)
    return dict(summary(store), paper=sport in ("ebasketball", "esoccer"))


# ------------------------------------------------------------------ NHL
MARKETS = {"goal": ("pGoal", "goal", 0.18, 0.20, "1+ goal"), "point": ("pPoint", "pts", 0.40, 0.45, "1+ point"),
           "assist": ("pAssist", "ast", 0.28, 0.32, "1+ assist")}


SNIPER_GPG = 0.35   # 🎯 scorer threshold (goals per game this season)


def weak_goalie(gi, lg_sv):
    """'backup' if fewer than 6 starts this season, 'weak' if his shrunk SV% is under .889 (backtest: +22% with value)."""
    if (gi.get("gs") or 0) < 6:
        return "backup"
    sa, sv = gi.get("sa") or 0, gi.get("sv") or 0
    if (sv + 400 * lg_sv) / (sa + 400) < 0.889:
        return "weak"
    return None


def _scale(p, r):
    return 1 - (1 - min(p, 0.99)) ** r


def nhl(out, hh, now):
    store = load("nhl")
    kal = out.get("kalshi") or {}
    kp_all = kal.get("players") or {}
    teams = {t["abbr"]: t for t in out["teams"]}
    gen = datetime.fromisoformat(out["generatedAt"])
    lg_sv = out["league"]["svPct"] or 0.9
    lg_sh = out["league"]["shPct"] or 0.1
    pairs = {}
    if hh:
        for sid, rows in hh["pairs"].items():
            for r in rows:
                pairs[(int(sid), r[0])] = r
    gstats = {int(k): v for k, v in (hh or {}).get("goalies", {}).items()}
    shooters = {int(k): v for k, v in (hh or {}).get("shooters", {}).items()}

    def missed(s):
        t = teams.get(s["team"])
        if not t or not s["log"]:
            return 0
        last = s["log"][-1][0]
        return sum(1 for g in t["games"] if g[0] > last)

    def matchup(s, gid):
        r = pairs.get((s["id"], gid), [gid, 0, 0, 0, 0])
        gp, sog, g, a = r[1], r[2], r[3], r[4]
        gs = gstats.get(gid)
        lga = 1 - lg_sv
        gf = ((gs[1] + 300 * lga) / (gs[0] + 300)) / lga if gs else 1.0
        sh = shooters.get(s["id"])
        shp = (sh[1] + 80 * lg_sh) / (sh[0] + 80) if sh else lg_sh
        xg = sog * shp * gf
        clamp = lambda x, lo, hi: max(lo, min(hi, x))
        pair_g = clamp((g + 2) / (xg + 2), 0.75, 1.35)
        pair_p = clamp((g + a + 2) / (gp * (s["ptsPg"] or 0) + 2), 0.75, 1.35)
        mg = clamp(gf * pair_g, 0.7, 1.45)
        mp = clamp(math.sqrt(gf) * pair_p, 0.7, 1.45)
        o = s["proj"].get("oppF") or 1
        return dict(pGoal=_scale(_scale(s["proj"]["pGoal"], 1 / o), mg), pPoint=_scale(_scale(s["proj"]["pPoint"], 1 / o), mp),
                    pAssist=_scale(_scale(s["proj"].get("pAssist") or 0, 1 / o), mp), gf=gf, pairG=pair_g,
                    conf="high" if sog >= 25 else "medium" if sog >= 8 else "low")

    for g in out["schedule"]:
        if g.get("state") not in ("FUT", "PRE"):
            continue
        for team, opp, side in ((g["away"], g["home"], "home"), (g["home"], g["away"], "away")):
            gk = (g.get("goalies") or {}).get(side)
            cands = []
            for s in out["skaters"]:
                if not s["active"] or s["team"] != team or s["gp"] < 8 or not s["log"] or missed(s) or s.get("inj"):
                    continue
                if (gen - datetime.fromisoformat(s["log"][-1][0] + "T12:00:00+00:00")).days > 12:
                    continue
                kp = kp_all.get(str(s["id"])) or kp_all.get(s["id"])
                if not kp or kp.get("game") != g["id"]:
                    continue
                m = matchup(s, gk["id"]) if gk else dict(pGoal=s["proj"]["pGoal"], pPoint=s["proj"]["pPoint"], pAssist=s["proj"].get("pAssist") or 0, gf=1, pairG=1, conf="low")
                form = {"hot": 3, "up": 1.5, "flat": 0, "down": -2, "cold": -4}.get(s["form"], 0)
                best = None
                for mid, (key, kk, floor, base, label) in MARKETS.items():
                    if mid in ("point", "assist"):
                        continue  # points and assists lost money (live record + 2-month backtest at Kalshi prices)
                    p = m[key]
                    if p < floor:
                        continue
                    km = next((x for x in kp.get(kk, []) if x["line"] == 1), None)
                    ask = km and km.get("ask")
                    if not ask or not 0 < ask < 1 or net_edge(p, ask) < MIN_NET:
                        continue
                    if mid == "goal" and ask >= GOAL_MAX_ASK:
                        continue  # goals at 30c+ lost (backtest -27%, live -18%): the market prices stars well
                    score = net_edge(p, ask) * 100 + p * 8 + form
                    if m["conf"] == "high" and m["pairG"] > 1.1 and mid == "goal":
                        score += 2
                    score += 1.5 if m["gf"] > 1.06 else -1.5 if m["gf"] < 0.94 else 0
                    if not best or score > best[0]:
                        best = (score, mid, label, p, ask, km.get("ticker"))
                if best:
                    cands.append((s, *best))
            cands.sort(key=lambda c: -c[1])
            chosen = cands[:1] + [c for c in cands[1:2] if net_edge(c[4], c[5]) >= MIN_NET]
            for s, score, mid, label, p, ask, tick in chosen:
                add(store, f'{g["id"]}:{s["id"]}:{mid}', at=now.isoformat(timespec="minutes"), start=g.get("start") or g["date"],
                    game=f'{g["away"]} @ {g["home"]}', gid=g["id"], pid=s["id"], label=f'{s["name"]} {label}', market=mid,
                    p=round(p, 4), ask=ask, edge=round(net_edge(p, ask), 4), t=tick)
    # 🎯 paper rule: scorer (0.35+ goals/game) vs a weak or backup goalie, only with value (any price)
    snip = load("nhl_sniper")
    gl = {x["id"]: x for x in out.get("goalies", [])}
    for g in out["schedule"]:
        if g.get("state") not in ("FUT", "PRE"):
            continue
        for team, side in ((g["away"], "home"), (g["home"], "away")):
            gk = (g.get("goalies") or {}).get(side)
            gi = gl.get(gk["id"]) if gk else None
            if not gi:
                continue
            why = weak_goalie(gi, lg_sv)
            if not why:
                continue
            for s in out["skaters"]:
                if not s["active"] or s["team"] != team or s["gp"] < 10 or s["g"] / s["gp"] < SNIPER_GPG or not s["log"] or missed(s) or s.get("inj"):
                    continue
                kp = kp_all.get(str(s["id"])) or kp_all.get(s["id"])
                if not kp or kp.get("game") != g["id"]:
                    continue
                km = next((x for x in kp.get("goal", []) if x["line"] == 1), None)
                ask = km and km.get("ask")
                if not ask or not 0 < ask < 1:
                    continue
                p = matchup(s, gk["id"])["pGoal"]
                if net_edge(p, ask) < 0.035:
                    continue
                add(snip, f'{g["id"]}:{s["id"]}:goal', at=now.isoformat(timespec="minutes"), start=g.get("start") or g["date"],
                    game=f'{g["away"]} @ {g["home"]}', gid=g["id"], pid=s["id"], label=f'{s["name"]} 1+ goal vs {gi["name"]} ({why})', market="goal",
                    p=round(p, 4), ask=ask, edge=round(net_edge(p, ask), 4), t=km.get("ticker"))
    # settle from game logs
    sk = {s["id"]: s for s in out["skaters"]}
    finished = {gg[8] for t in out["teams"] for gg in t["games"] if len(gg) > 8}
    for key, pk in store.items():
        if pk["status"] != "open" or pk["gid"] not in finished:
            continue
        s = sk.get(pk["pid"])
        row = next((r for r in (s["log"] if s else []) if len(r) > 13 and r[13] == pk["gid"]), None)
        if not row:
            settle(store, key, None)
            continue
        settle(store, key, {"goal": row[3] > 0, "point": row[5] > 0, "assist": row[4] > 0}[pk["market"]])
    save("nhl", store)
    for key, pk in snip.items():
        if pk["status"] != "open" or pk["gid"] not in finished:
            continue
        s = sk.get(pk["pid"])
        row = next((r for r in (s["log"] if s else []) if len(r) > 13 and r[13] == pk["gid"]), None)
        settle(snip, key, (row[3] > 0) if row else None)
    save("nhl_sniper", snip)
    out_sum = summary(store)
    out_sum["sniper"] = summary(snip)
    return out_sum


# ------------------------------------------------------------------ NBA player props (own Analyst)
def nba_props(markets, upcoming, finals, now):
    """1-2 picks per team per game among player props with a net edge of 3+ pts after the fee.
    Settled from the ESPN box score: stat >= line wins; a player who did not play is void."""
    store = load("nba")
    starts = {g["id"]: g["start"] for g in upcoming}
    names = {g["id"]: f'{g["away"]} @ {g["home"]}' for g in upcoming}
    now_iso = now.isoformat()[:16]
    best = {}
    # players whose props Kalshi prices far below us almost across the board: probably news (injury, role)
    per = {}
    for m in markets:
        if m.get("ask") and 0 < m["ask"] < 1:
            per.setdefault(m["pid"], []).append(net_edge(m["p"], m["ask"]))
    news = {pid for pid, es in per.items() if len(es) >= 3 and sorted(es)[len(es) // 2] > 0.10}
    for m in markets:
        if m["pid"] in news or m.get("inj"):   # on ESPN's injury report (out, day-to-day, suspended): skip
            continue
        st = starts.get(m["gid"])
        if not st or st[:16] <= now_iso or not m.get("ask") or not 0 < m["ask"] < 1:
            continue
        e = net_edge(m["p"], m["ask"])
        # 3+ pts after the fee; an edge over 15 pts usually means news the model cannot see (injury, minutes)
        if e < MIN_NET or e > 0.15 or m.get("gp", 0) < 8 or m.get("missed", 0) > 0:
            continue
        if m.get("lu") == "B" or (m.get("role") == "mixed" and m.get("lu") != "S"):
            continue  # off the bench today, or a player who goes in and out of the lineup (until ESPN confirms he starts)
        if not 0.35 <= m["ask"] <= 0.65:
            continue  # backtest vs real prices (Nov 25-28): props under 35c lost, 35-65c won
        if m["s"] not in ("pts", "pra"):
            continue  # same backtest: points and PRA won, rebounds / assists / threes lost
        score = e * 100 + m["p"] * 8
        k = (m["gid"], m["team"])
        best.setdefault(k, []).append((score, e, m))
    for (gid, team), cands in best.items():
        cands.sort(key=lambda c: -c[0])
        chosen, used = [], set()
        for score, e, m in cands:
            if m["pid"] in used:
                continue
            chosen.append((e, m))
            used.add(m["pid"])
            if len(chosen) == 2:
                break
        for e, m in chosen:
            add(store, m["t"], at=now.isoformat(timespec="minutes"), start=starts[gid], game=names.get(gid, gid), gid=gid, pid=m["pid"],
                label=f'{m["name"]} {m["line"]}+ {m["s"]}', market=m["s"], line=m["line"], p=round(m["p"], 4),
                ask=m["ask"], edge=round(e, 4), team=team)
    col = {"pts": 5, "reb": 6, "ast": 7, "tpm": 8}
    for key, pk in store.items():
        if pk["status"] != "open":
            continue
        g = finals.get(pk["gid"])
        if not g:
            if pk["start"] < (now - timedelta(days=3)).isoformat()[:16]:
                pk["status"] = "void"
            continue
        row = next((r for r in g["players"] if r[0] == pk["pid"]), None)
        if not row:
            settle(store, key, None)
            continue
        v = row[5] + row[6] + row[7] if pk["market"] == "pra" else row[col[pk["market"]]]
        settle(store, key, v >= pk["line"])
    save("nba", store)
    return summary(store)


# ------------------------------------------------------------------ CS2 map markets (own, experimental Analyst)
def cs2_maps(props, upcoming, now, results):
    """Map markets are thin: only real two-sided books (spread <= 6c), price 35-65c, net edge 5+."""
    store = load("cs2maps")
    starts = {m["id"]: m["start"] for m in upcoming}
    names = {m["id"]: f'{m["a"]} vs {m["b"]}' for m in upcoming}
    now_iso = now.isoformat()[:16]
    for x in props:
        st = starts.get(x["id"])
        if not st or st <= now_iso or not x.get("ask") or x.get("bid") is None:
            continue
        if x["ask"] - x["bid"] > 0.06 or not 0.35 <= x["ask"] <= 0.65:
            continue
        e = net_edge(x["p"], x["ask"])
        if e < 0.05:
            continue
        add(store, x["t"], at=now.isoformat(timespec="minutes"), start=st, game=names.get(x["id"], x["id"]),
            label=x["label"], market=x["kind"], p=round(x["p"], 4), ask=x["ask"], edge=round(e, 4))
    for key, pk in store.items():
        if pk["status"] == "open" and key in results:
            settle(store, key, results[key] == "yes")
        elif pk["status"] == "open" and pk["start"] < (now - timedelta(days=3)).isoformat()[:16]:
            pk["status"] = "void"
    save("cs2maps", store)
    return summary(store)
