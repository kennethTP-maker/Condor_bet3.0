#!/usr/bin/env python3
"""
Player history and line-ups for the Soccer Props Radar (ESPN public API, no key).

* history(): every finished match of the 9 leagues over the last DAYS days, one ESPN summary per match, cached in
  cache/soccer_espn.json so each run only downloads the new ones (within a time budget). Per player and match:
  minutes, shots, shots on target, goals, assists, saves, started; and each team's corners (corner_table()).
* table(): per-player totals and per-90 rates with the last 5 matches.
* lineup(): starters / bench of an upcoming match (ESPN publishes them about an hour before kickoff).
* expect(): expected count of a stat in the next match = per-90 rate (shrunk toward the position average)
  × expected minutes (line-up when known, otherwise his recent starts) × match context (team / opponent goals).
"""
from __future__ import annotations

import json
import math
import re
import sys
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "soccer_espn.json"
BASE = "https://site.api.espn.com/apis/site/v2/sports/soccer/{}/"
DAYS = 75
STATS = ("sh", "sot", "g", "a", "sv")   # shots, shots on target, goals, assists, saves
AVG_TEAM_GOALS = 1.35
PRIOR_MIN = 270                          # shrink each player toward his position average with 3 matches' weight


def _get(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "radar-soccer/1.0", "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(1 + i)


def norm(s):
    s = unicodedata.normalize("NFKD", (s or "").lower()).encode("ascii", "ignore").decode()
    s = s.replace("oe", "o").replace("ue", "u").replace("ae", "a")
    return re.sub(r"[^a-z ]", "", s.replace("-", " ").replace(".", " ")).strip()


def pos_bucket(p):
    p = (p or "").upper()
    if p in ("G", "GK"):
        return "G"
    if p.startswith(("CD", "LB", "RB", "D", "WB", "SW")) or p.endswith("B"):
        return "D"
    if p.startswith(("F", "ST", "CF", "LW", "RW")) or p in ("AM-L", "AM-R"):
        return "F"
    return "M"


def parse_summary(d):
    """Compact player lines of a finished match: [espn_id, name, team, pos, minutes, sh, sot, g, a, sv, started]."""
    subs = {}   # athlete id -> (minute in, minute out)
    for k in d.get("keyEvents", []):
        if (k.get("type") or {}).get("type") != "substitution":
            continue
        mnt = int((k.get("clock") or {}).get("value", 0) // 60)
        ps = k.get("participants") or []
        if len(ps) >= 2:
            subs.setdefault(ps[0]["athlete"]["id"], [None, None])[0] = mnt
            subs.setdefault(ps[1]["athlete"]["id"], [None, None])[1] = mnt
    out = []
    for t in d.get("rosters", []):
        team = t["team"]["displayName"]
        for p in t.get("roster", []):
            a = p["athlete"]
            s = {x["name"]: x.get("value") or 0 for x in p.get("stats", [])}
            started = bool(p.get("starter"))
            mi, mo = subs.get(a["id"], [None, None])
            if started:
                mins = mo if mo is not None else (70 if p.get("subbedOut") else 90)
            elif p.get("subbedIn"):
                mins = 90 - (mi if mi is not None else 70)
            else:
                continue   # unused sub
            out.append([a["id"], a.get("displayName") or a.get("fullName"), team, (p.get("position") or {}).get("abbreviation", ""),
                        max(1, min(95, mins)), int(s.get("totalShots", 0)), int(s.get("shotsOnTarget", 0)),
                        int(s.get("totalGoals", 0)), int(s.get("goalAssists", 0)), int(s.get("saves", 0)), int(started)])
    return out


def parse_teams(d):
    """Team corners of a finished match: [[team name, corners], ...] (ESPN box score "wonCorners")."""
    out = []
    for t in (d.get("boxscore") or {}).get("teams", []):
        st = {x.get("name"): x.get("displayValue") for x in t.get("statistics", [])}
        try:
            out.append([t["team"]["displayName"], int(float(st.get("wonCorners")))])
        except Exception:  # noqa: BLE001
            return None
    return out if len(out) == 2 else None


def corner_table(C):
    """Per-team corner history (won / conceded) and the league average of total corners per match."""
    T, L = {}, {}
    for g in sorted(C.get("games", {}).values(), key=lambda g: g["d"]):
        tc = g.get("tc")
        if not tc:
            continue
        (a, ca), (b, cb) = tc
        T.setdefault(a, []).append((g["d"], ca, cb, g["lg"]))
        T.setdefault(b, []).append((g["d"], cb, ca, g["lg"]))
        x = L.setdefault(g["lg"], [0, 0])
        x[0] += ca + cb
        x[1] += 1
    return T, {k: v[0] / v[1] for k, v in L.items() if v[1] >= 10}


def history(leagues, budget=120, offline=False):
    """Download the finished matches we do not have yet. leagues = {code: espn_slug}."""
    try:
        C = json.loads(CACHE.read_text())
    except Exception:  # noqa: BLE001
        C = {}
    C.setdefault("games", {})
    C.setdefault("days", {})   # "slug|YYYYMMDD" -> True when every match of that day is cached
    if offline:
        return C
    t0, today = time.time(), datetime.now(timezone.utc).date()
    new = 0
    for back in range(1, DAYS + 1):   # newest days first: recent form matters most
        day = today - timedelta(days=back)
        for code, slug in leagues.items():
            if time.time() - t0 > budget:
                break
            key = f"{slug}|{day:%Y%m%d}"
            if C["days"].get(key):
                continue
            try:
                sb = _get(BASE.format(slug) + f"scoreboard?dates={day:%Y%m%d}")
            except Exception as e:  # noqa: BLE001
                print(f"espn {key}: {e}", file=sys.stderr)
                continue
            complete = True
            for e in sb.get("events", []):
                if e["status"]["type"]["state"] != "post":
                    complete = False
                    continue
                if e["id"] in C["games"]:
                    continue
                if time.time() - t0 > budget:
                    complete = False
                    break
                try:
                    d = _get(BASE.format(slug) + f"summary?event={e['id']}")
                    C["games"][e["id"]] = dict(d=day.isoformat(), lg=code, p=parse_summary(d), tc=parse_teams(d))
                    new += 1
                except Exception as ex:  # noqa: BLE001
                    print(f"espn summary {e['id']}: {ex}", file=sys.stderr)
                    complete = False
                time.sleep(0.1)
            if complete:
                C["days"][key] = True
            time.sleep(0.1)
    # back-fill team corners for matches cached before we kept them (a little each run)
    t1 = time.time()
    for gid, g in sorted(C["games"].items(), key=lambda kv: kv[1]["d"], reverse=True):
        if "tc" in g or g["lg"] not in leagues:
            continue
        if time.time() - t1 > budget / 2:
            break
        try:
            g["tc"] = parse_teams(_get(BASE.format(leagues[g["lg"]]) + f"summary?event={gid}"))
        except Exception as ex:  # noqa: BLE001
            print(f"espn corners {gid}: {ex}", file=sys.stderr)
            break
        time.sleep(0.1)
    cut = (today - timedelta(days=DAYS + 2)).isoformat()
    C["games"] = {k: v for k, v in C["games"].items() if v["d"] >= cut}
    C["days"] = {k: v for k, v in C["days"].items() if k.split("|")[1] >= cut.replace("-", "")}
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(C, separators=(",", ":")))
    print(f"espn history: +{new} matches, {len(C['games'])} cached ({time.time() - t0:.0f}s)", file=sys.stderr)
    return C


def table(C):
    """Per-player totals (by ESPN id) + name index + per-position per-90 averages."""
    P = {}
    for gid, g in sorted(C.get("games", {}).items(), key=lambda kv: kv[1]["d"]):
        for pid, name, team, pos, mins, sh, sot, gl, a, sv, st in g["p"]:
            x = P.setdefault(pid, dict(id=pid, name=name, team=team, pos=pos, b=pos_bucket(pos), apps=0, starts=0, min=0,
                                       startMin=0, sh=0, sot=0, g=0, a=0, sv=0, log=[]))
            x.update(team=team, pos=pos or x["pos"], b=pos_bucket(pos or x["pos"]))
            x["apps"] += 1
            x["starts"] += st
            x["min"] += mins
            x["startMin"] += mins if st else 0
            for k, v in zip(STATS, (sh, sot, gl, a, sv)):
                x[k] += v
            x["log"] = (x["log"] + [[g["d"], mins, sh, sot, gl, a, sv, st]])[-8:]
    avg = {}
    for b in "GDMF":
        xs = [x for x in P.values() if x["b"] == b and x["min"] >= 90]
        m = sum(x["min"] for x in xs) or 1
        avg[b] = {k: 90 * sum(x[k] for x in xs) / m for k in STATS}
    idx = {}
    for x in P.values():
        idx.setdefault(norm(x["name"]), []).append(x)
        parts = norm(x["name"]).split()
        if len(parts) >= 2:
            idx.setdefault(parts[0][0] + " " + parts[-1], []).append(x)
    return P, idx, avg


def find(idx, name, teams):
    """Match a Kalshi player name to ESPN, preferring someone who plays for one of the two teams."""
    from fetch_soccer import same_team   # same fuzzy team matcher as the odds anchor
    n = norm(name)
    parts = n.split()
    cands = idx.get(n) or (idx.get(parts[0][0] + " " + parts[-1]) if len(parts) >= 2 else None) or []
    if not cands and parts:   # one-word names (e.g. "Vitinha") or Kalshi using a short form
        cands = [x for k, v in idx.items() for x in v if k.split()[-1:] == parts[-1:]]
    on_team = [x for x in cands if any(same_team(x["team"], t) for t in teams)]
    pick = on_team or (cands if len(cands) == 1 else [])
    return max(pick, key=lambda x: x["min"]) if pick else None


def lineup(league_slug, event_id):
    """{normalised name: 'start' | 'bench'} once ESPN has the line-ups, else {}."""
    try:
        d = _get(BASE.format(league_slug) + f"summary?event={event_id}")
    except Exception:  # noqa: BLE001
        return {}
    out = {}
    for t in d.get("rosters", []):
        for p in t.get("roster", []):
            out[norm(p["athlete"].get("displayName", ""))] = "start" if p.get("starter") else "bench"
            out[p["athlete"]["id"]] = out[norm(p["athlete"].get("displayName", ""))]
    return out


def exp_minutes(x, status=None):
    avg_start = x["startMin"] / x["starts"] if x["starts"] else 80
    if status == "start":
        return avg_start
    if status == "bench":
        return 15
    recent = x["log"][-5:]
    p_start = sum(r[7] for r in recent) / len(recent) if recent else 0.5
    return p_start * avg_start + (1 - p_start) * 15


def expect(x, stat, avg, team_lam=None, opp_lam=None, status=None):
    """Expected count of `stat` for player x in the next match."""
    prior = avg.get(x["b"], {}).get(stat, 0)
    r90 = (x[stat] + prior * PRIOR_MIN / 90) / ((x["min"] + PRIOR_MIN) / 90)
    ctx = 1.0
    lam = opp_lam if stat == "sv" else team_lam
    if lam:
        ctx = min(1.45, max(0.7, (lam / AVG_TEAM_GOALS) ** 0.6))
    return r90 * exp_minutes(x, status) / 90 * ctx


def p_at_least(mu, n, stat):
    """P(X >= n): shots are over-dispersed (negative binomial, r = 5); the rest Poisson."""
    if mu <= 0:
        return 0.0
    if stat == "sh":
        r = 5.0
        q = r / (r + mu)
        cdf = sum(math.exp(math.lgamma(k + r) - math.lgamma(r) - math.lgamma(k + 1)) * q ** r * (1 - q) ** k for k in range(n))
    else:
        cdf = sum(math.exp(-mu) * mu ** k / math.factorial(k) for k in range(n))
    return max(0.0, min(1.0, 1 - cdf))
