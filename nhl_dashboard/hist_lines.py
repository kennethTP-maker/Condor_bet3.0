#!/usr/bin/env python3
"""One-time historical test (Line Shop + Parlays): NBA prices ~1 h before tip-off for ~70 games of this season.

For each game: player points/rebounds/assists from sportsbooks + DFS (regions us, us_dfs) and the alternate lines
("25+ points", like Kalshi's props) from FanDuel and DraftKings. Saved to cache/hist_lines.json; analysed offline.
Budget: stops after BUDGET credits or below MIN_LEFT. Runs once (skips when the file exists and is complete).
"""
import json, os, random, sys, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path
OUT = Path(__file__).parent / "cache" / "hist_lines.json"
ODDS = "https://api.the-odds-api.com/v4/historical/sports/basketball_nba"
BUDGET, MIN_LEFT, PER_DAY = 6500, 11000, 7
MAIN = "player_points,player_rebounds,player_assists"
ALT = "player_points_alternate,player_rebounds_alternate,player_assists_alternate"
def get(path, **q):
    q["apiKey"] = os.environ["ODDS_API_KEY"]
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{ODDS}{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "radar-odds/1.0"}), timeout=60) as r:
            return json.loads(r.read().decode()), r.headers.get("x-requests-remaining"), r.headers.get("x-requests-last")
    except urllib.error.HTTPError as e:
        return {"error": e.code, "body": e.read().decode()[:400]}, None, None
def main():
    if not os.environ.get("ODDS_API_KEY"):
        return
    res = json.loads(OUT.read_text()) if OUT.exists() else {"games": {}, "log": []}
    if res.get("done"):
        return
    random.seed(7)
    d0, d1 = datetime(2026, 10, 22, tzinfo=timezone.utc), datetime(2026, 12, 1, tzinfo=timezone.utc)
    days = sorted(random.sample([d0 + timedelta(days=i) for i in range((d1 - d0).days)], 10))
    spent, left = 0, None
    for day in days:
        key = day.strftime("%Y-%m-%d")
        if any(g["day"] == key for g in res["games"].values()):
            continue
        evs, left, cost = get("/events", date=day.strftime("%Y-%m-%dT22:00:00Z"))
        if "error" in evs:
            res["log"].append(dict(step="events", day=key, **evs)); res["done"] = True; break
        spent += int(float(cost or 0))
        todays = [e for e in evs.get("data", []) if 0 < (datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00")) - day.replace(hour=22)).total_seconds() / 3600 < 8]
        for e in todays[:PER_DAY]:
            if spent >= BUDGET or (left and int(float(left)) < MIN_LEFT):
                res["log"].append(dict(step="stop", spent=spent, left=left)); res["done"] = True; break
            t = (datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00")) - timedelta(minutes=60)).strftime("%Y-%m-%dT%H:%M:%SZ")
            m, left, c1 = get(f"/events/{e['id']}/odds", date=t, regions="us,us_dfs", markets=MAIN, oddsFormat="decimal")
            a, left2, c2 = get(f"/events/{e['id']}/odds", date=t, bookmakers="fanduel,draftkings", markets=ALT, oddsFormat="decimal")
            left = left2 or left
            spent += int(float(c1 or 0)) + int(float(c2 or 0))
            if "error" in m:
                res["log"].append(dict(step="odds", id=e["id"], **m))
                if m["error"] in (401, 403, 422): res["done"] = True; break
                continue
            res["games"][e["id"]] = dict(day=key, home=e["home_team"], away=e["away_team"], start=e["commence_time"], at=m.get("timestamp"),
                                         main=m.get("data", {}).get("bookmakers", []), alt=(a.get("data") or {}).get("bookmakers", []) if "error" not in a else a)
        if res.get("done"):
            break
        OUT.write_text(json.dumps(res, separators=(",", ":")))
    else:
        res["done"] = True
    res["spent"] = res.get("spent", 0) + spent; res["left"] = left
    OUT.write_text(json.dumps(res, separators=(",", ":")))
    print(f"hist lines: {len(res['games'])} games, spent {spent} credits, left {left}, log {res['log'][-2:]}", file=sys.stderr)
if __name__ == "__main__":
    main()
