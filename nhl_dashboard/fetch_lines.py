#!/usr/bin/env python3
"""Line-shopping log (paper only, nothing is shown yet): NBA prices from DFS apps, exchanges and sportsbooks.

For every NBA game it saves two snapshots through The Odds API:
  * early: 4–8 h before tip-off      * late: 30–100 min before tip-off
Each snapshot: player points / rebounds / assists (Underdog, PrizePicks, Novig, Polymarket, FanDuel, DraftKings…)
and the game winner (Kalshi, Polymarket, Novig and the sportsbooks).
Cost: ~10 credits per game per snapshot (~150 a day). Stops below MIN_LEFT credits.
Files: cache/lines/YYYY-MM-DD.json (one per US day). Results are matched later with ESPN box scores.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
DIR = HERE / "cache" / "lines"
ODDS = "https://api.the-odds-api.com/v4"
SPORT = "basketball_nba"
PROPS = "player_points,player_rebounds,player_assists"
REGIONS = "us,us_dfs,us_ex"
WINDOWS = {"early": (240, 480), "late": (30, 100)}   # minutes before tip-off
MIN_LEFT = 100   # fetch_odds.py keeps the credits this script needs


def get(path, **q):
    q["apiKey"] = os.environ["ODDS_API_KEY"]
    req = urllib.request.Request(f"{ODDS}{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "radar-odds/1.0"})
    with urllib.request.urlopen(req, timeout=40) as r:
        return json.loads(r.read().decode()), r.headers.get("x-requests-remaining")


def compact(ev):
    """{book: {market: [[player or team, point, name, price], ...]}}"""
    out = {}
    for b in ev.get("bookmakers", []):
        for m in b.get("markets", []):
            out.setdefault(b["key"], {})[m["key"]] = [[o.get("description") or o["name"], o.get("point"), o["name"], o["price"]] for o in m.get("outcomes", [])]
    return out


def main():
    if not os.environ.get("ODDS_API_KEY"):
        print("lines: no ODDS_API_KEY, skipped", file=sys.stderr)
        return
    now = datetime.now(timezone.utc)
    evs, left = get(f"/sports/{SPORT}/events")   # free
    due = []
    for e in evs:
        st = datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00"))
        mins = (st - now).total_seconds() / 60
        day = (st - timedelta(hours=10)).strftime("%Y-%m-%d")   # US day of the game
        for snap, (lo, hi) in WINDOWS.items():
            if lo <= mins <= hi:
                due.append((day, snap, e, round(mins)))
    if not due:
        print("lines: no NBA game in a snapshot window", file=sys.stderr)
        return
    DIR.mkdir(parents=True, exist_ok=True)
    files, bought = {}, 0
    h2h = None
    for day, snap, e, mins in due:
        f = files.setdefault(day, json.loads((DIR / f"{day}.json").read_text()) if (DIR / f"{day}.json").exists() else {})
        g = f.setdefault(e["id"], dict(home=e["home_team"], away=e["away_team"], start=e["commence_time"], snaps={}))
        if snap in g["snaps"]:
            continue
        if left is not None and int(float(left)) < MIN_LEFT:
            print(f"lines: only {left} credits left, stop", file=sys.stderr)
            break
        try:
            if h2h is None:
                h2h, left = get(f"/sports/{SPORT}/odds", regions=REGIONS, markets="h2h", oddsFormat="decimal")
                h2h = {x["id"]: compact(x) for x in h2h}
            d, left = get(f"/sports/{SPORT}/events/{e['id']}/odds", regions=REGIONS, markets=PROPS, oddsFormat="decimal")
        except urllib.error.HTTPError as err:
            print(f"lines {e['id']}: HTTP {err.code}", file=sys.stderr)
            continue
        g["snaps"][snap] = dict(t=now.isoformat(timespec="minutes"), mins=mins, h2h=(h2h or {}).get(e["id"], {}), props=compact(d))
        bought += 1
    for day, f in files.items():
        (DIR / f"{day}.json").write_text(json.dumps(f, separators=(",", ":")))
    print(f"lines: {bought} snapshots saved ({', '.join(f'{s} {e['away_team'].split()[-1]}@{e['home_team'].split()[-1]}' for _, s, e, _ in due)}) · credits left {left}", file=sys.stderr)


if __name__ == "__main__":
    main()
