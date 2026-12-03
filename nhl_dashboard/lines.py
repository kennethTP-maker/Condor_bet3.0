#!/usr/bin/env python3
"""Line Shop (paper test, separate app): builds site/lines/data/lines.json from cache/lines/*.json (fetch_lines.py).

1) DFS picks: Underdog / PrizePicks props whose line is the same as at the sportsbooks. The books' no-vig probability
   (average of every book with both sides) says how often the pick should win. A 2-pick on Underdog/PrizePicks pays ×3,
   so each pick must win more than 57.7% to make money.
2) Best price for the game winner across Kalshi, Polymarket, Novig and the sportsbooks, and the arbitrages
   (both teams at the best prices cost less than the payout).
Results come from ESPN box scores (cached in cache/lines_results.json). Nothing here is a real bet.
"""
from __future__ import annotations

import json
import re
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
DIR = HERE / "cache" / "lines"
RES = HERE / "cache" / "lines_results.json"
OUT = HERE / "site" / "lines" / "data" / "lines.json"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba/"
DFS = {"underdog": "Underdog", "prizepicks": "PrizePicks"}
EXCH = {"kalshi": "Kalshi", "polymarket": "Polymarket", "polymarket_us": "Polymarket US", "novig": "Novig", "prophetx": "ProphetX"}
SKIP_FAIR = set(DFS) | {"dabble_us_dfs", "pick6", "parlayplay", "betr_us_dfs", "underdog_us", "polymarket", "polymarket_us", "kalshi"}
BREAK_EVEN = 1 / 3 ** 0.5        # 57.7%: a 2-pick pays ×3
STAT = {"player_points": "pts", "player_rebounds": "reb", "player_assists": "ast"}
NAME = {"player_points": "points", "player_rebounds": "rebounds", "player_assists": "assists"}
norm = lambda x: re.sub(r"[^a-z]", "", x.lower().replace(" jr.", "").replace(" sr.", "").replace(" iii", "").replace(" ii", ""))


def jget(url):
    for _ in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            pass
    return None


def box(day, res):
    """ESPN results of one US day: {team-pair key: {winner, players {norm name: {pts, reb, ast}}}}"""
    if day in res:
        return res[day]
    sb = jget(ESPN + "scoreboard?dates=" + day.replace("-", ""))
    if not sb:
        return None
    out, done = {}, True
    for e in sb.get("events", []):
        if e["status"]["type"]["name"] != "STATUS_FINAL":
            done = False
            continue
        c = e["competitions"][0]
        teams = {t["team"]["displayName"]: float(t.get("score") or 0) for t in c["competitors"]}
        s = jget(ESPN + "summary?event=" + e["id"]) or {}
        pl = {}
        for t in s.get("boxscore", {}).get("players", []):
            for st in t["statistics"]:
                lab = st.get("labels") or []
                for a in st["athletes"]:
                    if a.get("didNotPlay") or not a.get("stats"):
                        continue
                    v = dict(zip(lab, a["stats"]))
                    num = lambda k: float(v.get(k) or 0) if str(v.get(k, "0")).replace(".", "").isdigit() else 0.0
                    pl[norm(a.get("athlete", {}).get("displayName", "?"))] = dict(pts=num("PTS"), reb=num("REB"), ast=num("AST"))
        out["|".join(sorted(teams))] = dict(winner=max(teams, key=teams.get), players=pl)
    if done and out:
        res[day] = out
    return out


def fair_props(props):
    """(market, player, point) -> (over probability, books) from sportsbooks with both sides."""
    acc = {}
    for bk, mk in props.items():
        if bk in SKIP_FAIR:
            continue
        for m, outs in mk.items():
            sides = {}
            for pl, pt, side, price in outs:
                sides.setdefault((pl, pt), {})[side] = price
            for (pl, pt), s in sides.items():
                if s.get("Over", 0) > 1.05 and s.get("Under", 0) > 1.05:
                    io, iu = 1 / s["Over"], 1 / s["Under"]
                    acc.setdefault((m, pl, pt), []).append(io / (io + iu))
    return {k: (sum(v) / len(v), len(v)) for k, v in acc.items() if len(v) >= 2}


def dfs_legs(snap):
    fair = fair_props(snap["props"])
    legs = {}
    for bk in DFS:
        for m, outs in snap["props"].get(bk, {}).items():
            for pl, pt, side, price in outs:
                f = fair.get((m, pl, pt))
                if not f or side != "Over":
                    continue
                po, n = f
                pick = "Over" if po >= 0.5 else "Under"
                k = (m, pl, pt, pick)
                leg = legs.setdefault(k, dict(market=m, stat=NAME[m], player=pl, line=pt, pick=pick, p=round(max(po, 1 - po), 4), books=n, apps=[]))
                leg["apps"].append(DFS[bk])
    return sorted(legs.values(), key=lambda x: -x["p"])


def winner(snap, home, away):
    best, ex = {}, {}
    for bk, mk in snap["h2h"].items():
        for team, _, _, price in mk.get("h2h", []):
            if price > best.get(team, (0, ""))[0]:
                best[team] = (price, bk)
            if bk in EXCH:
                ex.setdefault(EXCH[bk], {})[team] = price
    if len(best) != 2:
        return None
    s = sum(1 / v[0] for v in best.values())
    return dict(best={t: dict(price=v[0], book=v[1]) for t, v in best.items()}, arb=round(1 / s - 1, 4) if s < 1 else None, exch=ex)


def main():
    now = datetime.now(timezone.utc)
    try:
        res = json.loads(RES.read_text())
    except Exception:  # noqa: BLE001
        res = {}
    games, record = [], []
    for f in sorted(DIR.glob("*.json")) if DIR.exists() else []:
        day = f.stem
        D = json.loads(f.read_text())
        started = any(datetime.fromisoformat(g["start"].replace("Z", "+00:00")) < now - timedelta(hours=3) for g in D.values())
        bx = box(day, res) if started else None
        for gid, g in D.items():
            snaps = g["snaps"]
            snap = snaps.get("late") or snaps.get("early")
            if not snap:
                continue
            item = dict(id=gid, day=day, home=g["home"], away=g["away"], start=g["start"], snap=snap["t"], which="late" if "late" in snaps else "early",
                        legs=dfs_legs(snap), win=winner(snap, g["home"], g["away"]))
            r = (bx or {}).get("|".join(sorted([g["home"], g["away"]])))
            if r:
                for leg in item["legs"]:
                    v = r["players"].get(norm(leg["player"]))
                    if v is None or leg["line"] is None:
                        continue
                    x = v[STAT[leg["market"]]]
                    leg["won"] = (x > leg["line"]) if leg["pick"] == "Over" else (x < leg["line"])
                    leg["actual"] = x
                    if x == leg["line"]:
                        leg["won"] = None
                item["winner"] = r["winner"]
                record.append(item)
            elif datetime.fromisoformat(g["start"].replace("Z", "+00:00")) > now - timedelta(hours=4):
                games.append(item)
    try:
        RES.write_text(json.dumps(res, separators=(",", ":")))
    except Exception:  # noqa: BLE001
        pass

    def stats(legs):
        v = [l for l in legs if l.get("won") is not None]
        n, w = len(v), sum(1 for l in v if l["won"])
        return dict(n=n, won=w, rate=round(w / n, 4) if n else None)
    allv = [l for g in record for l in g["legs"]]
    buckets = [dict(lo=lo, hi=hi, **stats([l for l in allv if lo <= l["p"] < hi])) for lo, hi in ((0.5, 0.54), (0.54, 0.577), (0.577, 0.62), (0.62, 1.0))]
    arbs = [dict(day=g["day"], game=f"{g['away']} @ {g['home']}", arb=g["win"]["arb"], best=g["win"]["best"]) for g in record if g.get("win") and g["win"]["arb"]]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(
        generatedAt=now.isoformat(timespec="seconds"), breakEven=round(BREAK_EVEN, 4),
        games=sorted(games, key=lambda g: g["start"]),
        record=dict(days=len({g["day"] for g in record}), games=len(record), buckets=buckets,
                    good=stats([l for l in allv if l["p"] >= BREAK_EVEN]), arbs=arbs,
                    list=[dict(day=g["day"], game=f"{g['away']} @ {g['home']}", legs=[l for l in g["legs"] if l["p"] >= 0.54]) for g in sorted(record, key=lambda g: g["start"], reverse=True)][:60]),
    ), separators=(",", ":")))
    print(f"lines: {len(games)} upcoming games, {len(record)} settled games, picks ≥{BREAK_EVEN:.1%}: {stats([l for l in allv if l['p'] >= BREAK_EVEN])}")


if __name__ == "__main__":
    main()
