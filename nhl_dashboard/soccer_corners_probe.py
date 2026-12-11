#!/usr/bin/env python3
"""One-off probe: which sportsbooks on The Odds API list soccer corners markets (and at what lines).
Prints books, market keys and a few lines; never prints the key. Costs ~1 credit per market x book group x match."""
import json, os, sys, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from soccer_books import PROBE_BOOKS, ODDS

KEY = os.environ.get("ODDS_API_KEY", "").strip()
MKS = ["alternate_totals_corners", "totals_corners", "alternate_spreads_corners", "team_totals_corners"]
SPORTS = ["soccer_epl", "soccer_italy_serie_a", "soccer_germany_bundesliga"]


def get(path, **q):
    q["apiKey"] = KEY
    req = urllib.request.Request(f"{ODDS}{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "radar-soccer/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=40) as r:
            return json.loads(r.read().decode()), r.headers.get("x-requests-remaining")
    except urllib.error.HTTPError as e:
        return {"error": e.code, "msg": e.read().decode()[:200]}, None


if not KEY:
    sys.exit("no ODDS_API_KEY")
now = datetime.now(timezone.utc)
for sp in SPORTS:
    ev, _ = get(f"/sports/{sp}/events")
    if not isinstance(ev, list) or not ev:
        print(sp, "no events", ev)
        continue
    ev = [e for e in ev if now + timedelta(hours=2) < datetime.fromisoformat(e["commence_time"].replace("Z", "+00:00"))][:1]
    for e in ev:
        print(f"\n== {sp}: {e['home_team']} vs {e['away_team']} {e['commence_time']}")
        for mk in MKS:
            for books in PROBE_BOOKS:
                d, left = get(f"/sports/{sp}/events/{e['id']}/odds", bookmakers=books, markets=mk, oddsFormat="decimal")
                if "error" in d:
                    print(f"  {mk} [{books.split(',')[0]}..]: HTTP {d['error']} {d['msg']}")
                    continue
                for b in d.get("bookmakers", []):
                    for m in b.get("markets", []):
                        o = m.get("outcomes", [])
                        print(f"  {mk:28s} {b['key']:16s} {len(o):3d} outcomes  e.g. " + "; ".join(f"{x.get('name')} {x.get('point')} @{x.get('price')}" for x in o[:4]))
                print(f"  ({mk} group {books.split(',')[0]}..: credits left {left})")
