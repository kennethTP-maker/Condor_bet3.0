"""NHL per-game stats from the official game boxscores (api-web.nhle.com).

Dec 17 2026: the NHL stats REST API (api.nhle.com/stats/rest) started answering "Unsupported request" to every
skater / goalie / team query, so fetch_nhl.py builds the same per-game rows from each finished game's boxscore:
  https://api-web.nhle.com/v1/schedule/{date}               -> the season's games, a week at a time
  https://api-web.nhle.com/v1/gamecenter/{id}/boxscore      -> players and goalies of one game
Finished games are cached in cache/nhl_box_<season>.json (only the fields used), so each run downloads only new games.

The rows keep the field names of the old stats reports, so the rest of fetch_nhl.py is unchanged. Not in the boxscore:
power-play assists, short-handed points, game-winning goals and shot attempts (ppPoints = power-play goals,
shPoints / gameWinningGoals = 0, totalShotAttempts = shots on goal).
"""
from __future__ import annotations

import json
import sys
from datetime import date, timedelta
from pathlib import Path

WEB = "https://api-web.nhle.com/v1"
CACHE = Path(__file__).parent / "cache"


def secs(t):
    try:
        m, s = str(t or "0:0").split(":")
        return int(m) * 60 + int(s)
    except Exception:  # noqa: BLE001
        return 0


def compact(b):
    """only what the rows need from one boxscore"""
    out = dict(id=b["id"], date=b["gameDate"], last=(b.get("gameOutcome") or {}).get("lastPeriodType") or "REG", teams={})
    for side in ("awayTeam", "homeTeam"):
        t = b[side]
        pl = (b.get("playerByGameStats") or {}).get(side) or {}
        sk = [[p["playerId"], (p.get("name") or {}).get("default"), p.get("position"), p.get("goals", 0), p.get("assists", 0),
               p.get("points", 0), p.get("sog", 0), p.get("plusMinus", 0), p.get("pim", 0), p.get("powerPlayGoals", 0),
               secs(p.get("toi")), p.get("faceoffWinningPctg"), p.get("hits", 0), p.get("blockedShots", 0),
               p.get("takeaways", 0), p.get("giveaways", 0)]
              for p in (pl.get("forwards") or []) + (pl.get("defense") or [])]
        go = [[p["playerId"], (p.get("name") or {}).get("default"), p.get("shotsAgainst", 0), p.get("saves", 0),
               p.get("goalsAgainst", 0), secs(p.get("toi")), p.get("savePctg"), bool(p.get("starter")), p.get("decision")]
              for p in pl.get("goalies") or []]
        out["teams"]["away" if side == "awayTeam" else "home"] = dict(ab=t["abbrev"], score=t.get("score", 0), sog=t.get("sog", 0), sk=sk, go=go)
    return out


def season_games(season: str, start_d: date, end_d: date, get_json) -> list[dict]:
    """finished regular-season games of the season up to end_d"""
    games, d = {}, start_d
    while d <= end_d:
        try:
            wk = get_json(f"{WEB}/schedule/{d.isoformat()}")
        except Exception as e:  # noqa: BLE001
            print("schedule error", d, e, file=sys.stderr)
            d += timedelta(days=7)
            continue
        for day in wk.get("gameWeek", []):
            for g in day.get("games", []):
                if g.get("gameType") == 2 and str(g.get("season")) == season and g.get("gameState") in ("OFF", "FINAL"):
                    games[g["id"]] = day["date"]
        d += timedelta(days=7)
    return [dict(id=k, date=v) for k, v in sorted(games.items(), key=lambda kv: (kv[1], kv[0]))]


def load_boxes(season: str, games: list[dict], get_json, pool) -> list[dict]:
    p = CACHE / f"nhl_box_{season}.json"
    try:
        cache = json.loads(p.read_text())
    except Exception:  # noqa: BLE001
        cache = {}
    need = [g["id"] for g in games if str(g["id"]) not in cache]

    def one(gid):
        try:
            b = get_json(f"{WEB}/gamecenter/{gid}/boxscore")
            if b.get("gameState") not in ("OFF", "FINAL"):
                return gid, None
            return gid, compact(b)
        except Exception as e:  # noqa: BLE001
            print("boxscore error", gid, e, file=sys.stderr)
            return gid, None

    for gid, c in pool.map(one, need):
        if c:
            cache[str(gid)] = c
    CACHE.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(cache, separators=(",", ":")))
    print(f"boxscores: {len(cache)} games ({len(need)} new)", file=sys.stderr)
    return [cache[str(g["id"])] for g in games if str(g["id"]) in cache]


def season_rows(season: str, start_d: date, end_d: date, get_json, pool, names: dict | None = None):
    """-> sk_rows, rt_rows, go_rows, tm_rows with the old stats-report field names. names: playerId -> full name."""
    names = names or {}
    boxes = load_boxes(season, season_games(season, start_d, end_d, get_json), get_json, pool)
    sk, rt, go, tm = [], [], [], []
    for b in boxes:
        A, H = b["teams"]["away"], b["teams"]["home"]
        for me, op, hr in ((A, H, "R"), (H, A, "H")):
            won = me["score"] > op["score"]
            otl = not won and b["last"] in ("OT", "SO")
            base = dict(gameId=b["id"], gameDate=b["date"], teamAbbrev=me["ab"], opponentTeamAbbrev=op["ab"], homeRoad=hr)
            tm.append(dict(base, wins=1 if won else 0, otLosses=1 if otl else 0, losses=0 if won or otl else 1,
                           goalsFor=me["score"], goalsAgainst=op["score"], shotsForPerGame=me["sog"], shotsAgainstPerGame=op["sog"]))
            for (pid, nm, pos, g, a, pts, sog, pm, pim, ppg, toi, fo, hit, blk, tk, gv) in me["sk"]:
                if toi <= 0:
                    continue
                sk.append(dict(base, playerId=pid, skaterFullName=names.get(pid) or nm, positionCode=pos, goals=g, assists=a,
                               points=pts, shots=sog, plusMinus=pm, penaltyMinutes=pim, ppPoints=ppg, ppGoals=ppg, shPoints=0,
                               gameWinningGoals=0, timeOnIcePerGame=toi, faceoffWinPct=fo))
                rt.append(dict(gameId=b["id"], playerId=pid, hits=hit, blockedShots=blk, takeaways=tk, giveaways=gv, totalShotAttempts=sog))
            for (pid, nm, sa, sv, ga, toi, svp, starter, dec) in me["go"]:
                if toi <= 0:
                    continue
                go.append(dict(base, playerId=pid, goalieFullName=names.get(pid) or nm, shotsAgainst=sa, saves=sv, goalsAgainst=ga,
                               timeOnIce=toi, savePct=svp, gamesStarted=1 if starter else 0, wins=1 if dec == "W" else 0,
                               losses=1 if dec == "L" else 0, otLosses=1 if dec == "O" else 0,
                               shutouts=1 if dec == "W" and ga == 0 and starter else 0))
    return sk, rt, go, tm
