#!/usr/bin/env python3
"""One-time probe: which books does our Odds API key return for DFS (Underdog, PrizePicks…) and exchanges (Novig, Polymarket, Kalshi…)?

Runs once (skips when cache/odds_probe.json exists). Cost: about 30 credits.
  * h2h for the next NBA games with regions us, us2, us_ex
  * player points/rebounds/assists for the next 2 NBA games with regions us_dfs, us_ex, us
Saves the answers (no key) to cache/odds_probe.json so the comparison with Kalshi can be done offline.
"""
import json, os, sys, urllib.parse, urllib.request
from pathlib import Path
OUT = Path(__file__).parent / "cache" / "odds_probe.json"
ODDS = "https://api.the-odds-api.com/v4"
def get(path, **q):
    q["apiKey"] = os.environ["ODDS_API_KEY"]
    try:
        with urllib.request.urlopen(urllib.request.Request(f"{ODDS}{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "radar-odds/1.0"}), timeout=40) as r:
            return json.loads(r.read().decode()), r.headers.get("x-requests-remaining")
    except urllib.error.HTTPError as e:
        return {"error": e.code, "body": e.read().decode()[:500]}, None
    except Exception as e:  # noqa: BLE001
        return {"error": str(e)}, None
def main():
    if OUT.exists() or not os.environ.get("ODDS_API_KEY"):
        return
    res = {}
    res["h2h_nba"], left = get("/sports/basketball_nba/odds", regions="us,us2,us_ex", markets="h2h", oddsFormat="decimal")
    evs, _ = get("/sports/basketball_nba/events")
    evs = evs if isinstance(evs, list) else []
    res["props"] = []
    for e in evs[:2]:
        d, left = get(f"/sports/basketball_nba/events/{e['id']}/odds", regions="us_dfs,us_ex,us", markets="player_points,player_rebounds,player_assists", oddsFormat="decimal")
        res["props"].append(d)
    res["credits_left"] = left
    OUT.write_text(json.dumps(res, separators=(",", ":")))
    books = lambda d: sorted({b["key"] for e in (d if isinstance(d, list) else [d]) if isinstance(e, dict) for b in e.get("bookmakers", [])})
    print("probe h2h books:", books(res["h2h_nba"]), "| props books:", sorted({k for p in res["props"] for k in books(p)}), "| credits left", left, file=sys.stderr)
if __name__ == "__main__":
    main()
