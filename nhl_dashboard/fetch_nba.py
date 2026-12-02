#!/usr/bin/env python3
"""
NBA Radar data builder: player props (points, rebounds, assists, threes, PRA) vs Kalshi.

  box scores   ESPN public API (scoreboard + summary per game), cached in cache/nba_games.json
  model        per player and stat: expected value from season / last 10 / last 5 (shrunk to the
               league average for players with few games) x minutes trend x opponent factor;
               the count follows a negative binomial whose dispersion (and a mean scale) are fitted
               on a leak-free backtest (each game predicted only from earlier games)
  Kalshi       open markets of KXNBAPTS / KXNBAREB / KXNBAAST / KXNBA3PT / KXNBAPRA ("Name: N+ ...")
  Analyst      own track record in cache/picks_nba.json (see picks.nba_props)

Writes site/nba/data/nba.json.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "nba_games.json"
SNAP = HERE / "cache" / "nba_snap.json"   # props as they were before tip-off, for games in progress / just finished
OUT = HERE / "site" / "nba" / "data" / "nba.json"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/basketball/nba"
KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
UA = {"User-Agent": "nba-radar/1.0", "Accept": "application/json"}
STATS = ("pts", "reb", "ast", "tpm", "pra")
SERIES = {"KXNBAPTS": "pts", "KXNBAREB": "reb", "KXNBAAST": "ast", "KXNBA3PT": "tpm", "KXNBAPRA": "pra"}
LABEL = {"pts": "points", "reb": "rebounds", "ast": "assists", "tpm": "threes", "pra": "pts+reb+ast"}
# Kalshi team codes that differ from ESPN's
K2E = {"GSW": "GS", "NOP": "NO", "NYK": "NY", "SAS": "SA", "UTA": "UTAH", "WAS": "WSH", "PHO": "PHX", "BRK": "BKN"}


def get_json(url, tries=6, headers=UA):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=40) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503) and i < tries - 1:
                time.sleep(2 * (i + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError):
            if i < tries - 1:
                time.sleep(2 * (i + 1))
                continue
            raise


def norm(name: str) -> str:
    n = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().upper()
    n = re.sub(r"\b(JR|SR|II|III|IV)\b\.?", "", n)
    return re.sub(r"[^A-Z]", "", n)


def season_start(today: date) -> date:
    y = today.year if today.month >= 9 else today.year - 1
    return date(y, 10, 20)


# ------------------------------------------------------------------ ESPN
def injuries(log):
    """ESPN injury report: athlete id -> status ('Out', 'Day-To-Day', 'Suspension') and the short note."""
    out = {}
    try:
        j = get_json(f"{ESPN}/injuries")
    except Exception as e:  # noqa: BLE001
        log(f"injuries: {e}")
        return out
    for t in j.get("injuries", []):
        for i in t.get("injuries", []):
            a = i.get("athlete") or {}
            pid = None
            for ln in a.get("links") or []:
                mm = re.search(r"/id/(\d+)", ln.get("href") or "")
                if mm:
                    pid = mm.group(1)
                    break
            if pid:
                out[pid] = dict(status=i.get("status") or "", note=(i.get("shortComment") or "")[:160], date=(i.get("date") or "")[:10])
    return out


def scoreboard(d: date):
    j = get_json(f"{ESPN}/scoreboard?dates={d.strftime('%Y%m%d')}")
    out = []
    for e in j.get("events", []):
        comp = e["competitions"][0]
        teams = {c["homeAway"]: c["team"]["abbreviation"] for c in comp["competitors"]}
        scores = {c["homeAway"]: c.get("score") for c in comp["competitors"]}
        out.append(dict(id=e["id"], date=d.isoformat(), start=e["date"], home=teams.get("home"), away=teams.get("away"),
                        status=e["status"]["type"]["name"], hs=scores.get("home"), as_=scores.get("away")))
    return out


def box(gid: str):
    j = get_json(f"{ESPN}/summary?event={gid}")
    rows = []
    for t in j.get("boxscore", {}).get("players", []):
        team = t["team"]["abbreviation"]
        st = t["statistics"][0] if t.get("statistics") else None
        if not st:
            continue
        keys = st.get("keys") or []
        for a in st.get("athletes", []):
            if a.get("didNotPlay") or not a.get("stats"):
                continue
            v = dict(zip(keys, a["stats"]))
            try:
                mins = int(float(v.get("minutes") or 0))
            except ValueError:
                mins = 0
            if mins <= 0:
                continue
            tpm = int((v.get("threePointFieldGoalsMade-threePointFieldGoalsAttempted") or "0-0").split("-")[0] or 0)
            pts, reb, ast = int(v.get("points") or 0), int(v.get("rebounds") or 0), int(v.get("assists") or 0)
            ath = a["athlete"]
            rows.append([ath["id"], ath["displayName"], team, (ath.get("position") or {}).get("abbreviation", ""),
                         mins, pts, reb, ast, tpm, 1 if a.get("starter") else 0])
    return rows


def lineup(gid: str):
    """ESPN's starters for a game (published around tip-off): athlete id -> 'S' starter / 'B' bench. Empty when not out yet."""
    j = get_json(f"{ESPN}/summary?event={gid}", tries=2)
    out = {}
    for t in j.get("boxscore", {}).get("players", []):
        for st in t.get("statistics") or []:
            for a in st.get("athletes", []):
                if "starter" in a and (a.get("athlete") or {}).get("id"):
                    out[a["athlete"]["id"]] = "S" if a["starter"] else "B"
    return out if any(v == "S" for v in out.values()) else {}


def role(rows):
    """Starts in his last 5 games: 5 -> 'start', 0 -> 'bench', 1-4 -> 'mixed'. Backtest (303 games): mixed-role players come off
    the bench 41-78% of the time, and a 9/10 prop hits 85% when he starts vs 79% off the bench."""
    k = sum(r[10] for r in rows[-5:])
    return k, ("start" if k == 5 else "bench" if k == 0 else "mixed")


def update_cache(today: date, log):
    cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
    start = season_start(today)
    # re-read the last 2 days (late finals) and every day not seen yet
    seen_days = {g["date"] for g in cache.values()}
    days = [start + timedelta(days=i) for i in range((today - start).days + 1)]
    days = [d for d in days if d.isoformat() not in seen_days or d >= today - timedelta(days=2)]
    games = []
    for d in days:
        try:
            games += scoreboard(d)
        except Exception as e:  # noqa: BLE001
            log(f"scoreboard {d}: {e}")
        time.sleep(0.15)
    need = [g for g in games if g["status"] == "STATUS_FINAL" and not (cache.get(g["id"]) or {}).get("players")]
    log(f"scoreboard days {len(days)}, games {len(games)}, box scores to fetch {len(need)}")
    with ThreadPoolExecutor(max_workers=6) as pool:
        boxes = list(pool.map(lambda g: (g, _safe_box(g["id"], log)), need))
    for g in games:
        old = cache.get(g["id"], {})
        g["players"] = old.get("players")
        cache[g["id"]] = g
    for g, rows in boxes:
        if rows:
            cache[g["id"]]["players"] = rows
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(cache, separators=(",", ":")))
    return cache


def _safe_box(gid, log):
    try:
        return box(gid)
    except Exception as e:  # noqa: BLE001
        log(f"box {gid}: {e}")
        return None


def upcoming_games(today: date, log, now=None):
    """The slate: every game of a US date stays (finished ones too, with the score) until 3 hours after
    the day's last game ends (last tip-off + ~2.5 h of play + 3 h); then the whole day goes."""
    now = now or datetime.now(timezone.utc)
    out = []
    for d in (today - timedelta(days=1), today, today + timedelta(days=1), today + timedelta(days=2)):
        try:
            gs = scoreboard(d)
        except Exception as e:  # noqa: BLE001
            log(f"scoreboard {d}: {e}")
            continue
        if not gs:
            continue
        done = all(g["status"] in ("STATUS_FINAL", "STATUS_POSTPONED", "STATUS_CANCELED") for g in gs)
        last = max(datetime.fromisoformat(g["start"].replace("Z", "+00:00")) for g in gs)
        if done and now > last + timedelta(hours=5, minutes=30):
            continue
        if d < today and not any(g["status"] == "STATUS_FINAL" or g["start"][:16] <= now.isoformat()[:16] for g in gs):
            continue
        out += gs
    return out


# ------------------------------------------------------------------ model
def nb_tail(mu: float, r: float, k: int) -> float:
    """P(X >= k) for a negative binomial with mean mu and dispersion r (variance mu + mu^2 / r)."""
    if k <= 0:
        return 1.0
    mu = max(mu, 1e-6)
    p = r / (r + mu)
    logp, log1p_ = math.log(p), math.log(1 - p)
    cdf = 0.0
    for x in range(k):
        cdf += math.exp(math.lgamma(x + r) - math.lgamma(r) - math.lgamma(x + 1) + r * logp + x * log1p_)
    return max(0.0, min(1.0, 1 - cdf))


def platt(p, a, b):
    p = min(max(p, 1e-4), 1 - 1e-4)
    z = a + b * math.log(p / (1 - p))
    return 1 / (1 + math.exp(-z))


def nb_logpmf(x: int, mu: float, r: float) -> float:
    mu = max(mu, 1e-6)
    p = r / (r + mu)
    return math.lgamma(x + r) - math.lgamma(r) - math.lgamma(x + 1) + r * math.log(p) + x * math.log(1 - p)


def statv(row, s):
    # row: [date, gid, team, opp, home, min, pts, reb, ast, tpm]
    return {"pts": row[6], "reb": row[7], "ast": row[8], "tpm": row[9], "pra": row[6] + row[7] + row[8]}[s]


def mean(xs):
    xs = list(xs)
    return sum(xs) / len(xs) if xs else 0.0


def expect(logs, s, lg_mean, opp_f=1.0):
    """Expected value of stat s for the next game from earlier games (logs sorted by date)."""
    n = len(logs)
    vals = [statv(r, s) for r in logs]
    season = (sum(vals) + 3 * lg_mean) / (n + 3)
    l10 = mean(vals[-10:]) if vals else season
    l5 = mean(vals[-5:]) if vals else season
    base = 0.5 * season + 0.3 * l10 + 0.2 * l5
    mins = [r[5] for r in logs]
    mt = max(0.85, min(1.15, (mean(mins[-5:]) / mean(mins)) if mins and mean(mins) else 1.0))
    return max(0.05, base * mt * opp_f)


def build_logs(cache):
    logs = defaultdict(list)          # pid -> rows
    info = {}                         # pid -> name, team, pos
    opp_allowed = defaultdict(lambda: defaultdict(list))   # team -> stat -> per-game totals allowed
    for g in sorted(cache.values(), key=lambda g: g["start"]):
        if not g.get("players"):
            continue
        tot = defaultdict(lambda: defaultdict(int))
        for p in g["players"]:
            pid, name, team, pos, mins, pts, reb, ast, tpm, st = p
            opp = g["home"] if team == g["away"] else g["away"]
            logs[pid].append([g["date"], g["id"], team, opp, 1 if team == g["home"] else 0, mins, pts, reb, ast, tpm, st])
            info[pid] = dict(name=name, team=team, pos=pos)
            for s, v in (("pts", pts), ("reb", reb), ("ast", ast), ("tpm", tpm), ("pra", pts + reb + ast)):
                tot[team][s] += v
        for team, sv in tot.items():
            opp = g["home"] if team == g["away"] else g["away"]
            for s, v in sv.items():
                opp_allowed[opp][s].append((g["start"], v))
    return logs, info, opp_allowed


def opp_factor(opp_allowed, team, s, before, lg_team):
    xs = [v for t, v in opp_allowed.get(team, {}).get(s, []) if t < before]
    if len(xs) < 3 or not lg_team:
        return 1.0
    f = ((sum(xs) + 5 * lg_team) / (len(xs) + 5)) / lg_team
    return max(0.9, min(1.1, f ** 0.7))


def fit(logs, opp_allowed, starts):
    """Leak-free backtest: fit mean scale c and NB dispersion r per stat; calibration tables."""
    lg = {s: mean(statv(r, s) for rows in logs.values() for r in rows) for s in STATS}
    lg_team = {s: mean(v for d in opp_allowed.values() for _, v in d.get(s, [])) for s in STATS}
    rows_bt = {s: [] for s in STATS}
    for pid, rows in logs.items():
        for i in range(5, len(rows)):
            prev, g = rows[:i], rows[i]
            for s in STATS:
                of = opp_factor(opp_allowed, g[3], s, starts.get(g[1], g[0]), lg_team[s])
                rows_bt[s].append((expect(prev, s, lg[s], of), statv(g, s)))
    params = {}
    for s in STATS:
        R = rows_bt[s][::2]
        best = None
        for c in (0.9, 0.95, 1.0, 1.05):
            for r in (1, 2, 3, 4, 6, 8, 12, 20, 40):
                ll = sum(nb_logpmf(y, mu * c, r) for mu, y in R)
                if best is None or ll > best[0]:
                    best = (ll, c, r)
        params[s] = dict(c=best[1], r=best[2], n=len(rows_bt[s]))
        # Platt step on top of the count model: p' = sigmoid(a + b * logit(p)), fitted on the backtest
        pts_ = []
        for mu, y in rows_bt[s][1::2]:
            for k in sorted({max(1, int(mu * best[1]) + d) for d in (-3, -1, 1, 3)}):
                pts_.append((nb_tail(mu * best[1], best[2], k), 1 if y >= k else 0))
        bestp = None
        for a100 in range(-40, 41, 5):
            for b100 in range(40, 131, 5):
                a, b = a100 / 100, b100 / 100
                ll = 0.0
                for pr, y in pts_:
                    q = platt(pr, a, b)
                    ll += math.log(q if y else 1 - q)
                if bestp is None or ll > bestp[0]:
                    bestp = (ll, a, b)
        params[s].update(a=bestp[1], b=bestp[2])
        # calibration (after the Platt step): P(X >= k) at thresholds around each expectation
        bins = defaultdict(lambda: [0, 0.0, 0])
        for mu, y in rows_bt[s]:
            for k in sorted({max(1, int(mu * best[1]) + d) for d in (-2, 0, 2)}):
                p = platt(nb_tail(mu * best[1], best[2], k), bestp[1], bestp[2])
                b = min(9, int(p * 10))
                bins[b][0] += 1
                bins[b][1] += p
                bins[b][2] += 1 if y >= k else 0
        params[s]["calib"] = [[b / 10, (b + 1) / 10, v[0], round(v[1] / v[0], 3), round(v[2] / v[0], 3)]
                              for b, v in sorted(bins.items()) if v[0] >= 50]
    return params, lg, lg_team


def data_record(logs, opp_allowed, starts, params, lg, lg_team, days=7):
    """No-price data picks: per player (20+ min/game, 8+ prior games) and stat, the line the model gives
    about 70-80% before the game; how often it hit over the last `days` days."""
    last = max((r[0] for rows in logs.values() for r in rows), default=None)
    if not last:
        return None
    cut = (date.fromisoformat(last) - timedelta(days=days - 1)).isoformat()
    out = {}
    for s in STATS:
        n = hit = 0
        psum = 0.0
        for pid, rows in logs.items():
            for i, g in enumerate(rows):
                if g[0] < cut or i < 8 or mean(r[5] for r in rows[:i]) < 20:
                    continue
                of = opp_factor(opp_allowed, g[3], s, starts.get(g[1], g[0]), lg_team[s])
                mu = expect(rows[:i], s, lg[s], of) * params[s]["c"]
                best = None
                for k in range(1, int(mu * 2) + 3):
                    p = platt(nb_tail(mu, params[s]["r"], k), params[s]["a"], params[s]["b"])
                    if 0.70 <= p < 0.80:
                        best = (k, p)
                if best:
                    n += 1
                    psum += best[1]
                    hit += statv(g, s) >= best[0]
        if n:
            out[s] = [n, round(hit / n, 4), round(psum / n, 4)]
    return dict(days=days, byStat=out)


# ------------------------------------------------------------------ Kalshi
def kalshi_open():
    rows = []
    for series in SERIES:
        cur = None
        while True:
            q = {"series_ticker": series, "status": "open", "limit": "1000"}
            if cur:
                q["cursor"] = cur
            try:
                d = get_json(f"{KALSHI}/markets?" + urllib.parse.urlencode(q))
            except Exception:  # noqa: BLE001
                break
            rows += d.get("markets", [])
            cur = d.get("cursor")
            time.sleep(0.6)
            if not cur or not d.get("markets"):
                break
    return rows


def slugs():
    out = {}
    for s in SERIES:
        try:
            t = get_json(f"{KALSHI}/series/{s}")["series"]["title"]
            out[s] = re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")
        except Exception:  # noqa: BLE001
            out[s] = "market"
        time.sleep(0.4)
    return out


TITLE_RE = re.compile(r"^(.+?): (\d+)\+")


def money(x):
    try:
        return round(float(x), 4)
    except (TypeError, ValueError):
        return None


# ------------------------------------------------------------------ main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-kalshi", action="store_true")
    args = ap.parse_args()
    log = lambda m: print(m, file=sys.stderr)  # noqa: E731
    t0 = time.time()
    now = datetime.now(timezone.utc)
    today = (now - timedelta(hours=8)).date()   # US date
    cache = update_cache(today, log)
    upcoming = upcoming_games(today, log, now)
    starts = {g["id"]: g["start"] for g in cache.values()}
    logs, info, opp_allowed = build_logs(cache)
    params, lg, lg_team = fit(logs, opp_allowed, starts)
    log("model " + json.dumps({s: {k: v for k, v in p.items() if k != "calib"} for s, p in params.items()}))

    # players: season averages and recent form
    by_name = defaultdict(list)
    players = []
    for pid, rows in logs.items():
        nfo = info[pid]
        gp = len(rows)
        last = rows[-1][0]
        players.append(dict(id=pid, name=nfo["name"], team=nfo["team"], pos=nfo["pos"], gp=gp, last=last,
                            st5=role(rows)[0], role=role(rows)[1],
                            mpg=round(mean(r[5] for r in rows), 1),
                            avg={s: round(mean(statv(r, s) for r in rows), 1) for s in STATS},
                            l10={s: [statv(r, s) for r in rows[-10:]] for s in STATS},
                            log=[[r[0], r[3], r[4], r[5], r[6], r[7], r[8], r[9]] for r in rows[-15:]]))
        by_name[norm(nfo["name"])].append(pid)
    pinfo = {p["id"]: p for p in players}

    # upcoming games index by date + teams
    gidx = {}
    for g in upcoming:
        gidx[(g["date"], frozenset((g["home"], g["away"])))] = g

    finals_by_team = defaultdict(list)
    for g in cache.values():
        if g.get("players"):
            finals_by_team[g["home"]].append(g["date"])
            finals_by_team[g["away"]].append(g["date"])
    markets = []
    if not args.no_kalshi:
        sl = slugs()
        rows = kalshi_open()
        log(f"kalshi open prop markets {len(rows)}")
        for m in rows:
            series = m["ticker"].split("-")[0]
            s = SERIES.get(series)
            t = TITLE_RE.match(m.get("title") or "")
            if not s or not t:
                continue
            name, line = t.group(1).strip(), int(t.group(2))
            ev = m["event_ticker"]
            suf = ev.split("-")[1] if "-" in ev else ""
            mm = re.match(r"^(\d{2})([A-Z]{3})(\d{2})([A-Z]+)$", suf)
            tcode = re.match(r"^([A-Z]{2,4}?)[A-Z]", m["ticker"].split("-")[2]) if len(m["ticker"].split("-")) > 2 else None
            cands = by_name.get(norm(name), [])
            pid = cands[0] if len(cands) == 1 else None
            if len(cands) > 1 and tcode:
                pid = next((c for c in cands if pinfo[c]["team"] == K2E.get(tcode.group(1), tcode.group(1))), None)
            if not pid:
                continue
            p = pinfo[pid]
            team = p["team"]
            game = None
            if mm:
                months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
                gd = date(2000 + int(mm.group(1)), months.index(mm.group(2)) + 1, int(mm.group(3))).isoformat()
                game = next((g for (d, ts), g in gidx.items() if d == gd and team in ts), None)
            if not game:
                continue
            opp = game["home"] if team == game["away"] else game["away"]
            rws = logs[pid]
            of = opp_factor(opp_allowed, opp, s, game["start"], lg_team[s])
            mu = expect(rws, s, lg[s], of) * params[s]["c"]
            prob = platt(nb_tail(mu, params[s]["r"], line), params[s]["a"], params[s]["b"])
            # games the team played after his last game (out injured / not in the rotation)
            missed = sum(1 for g in finals_by_team.get(team, []) if g > rws[-1][0])
            vals = [statv(r, s) for r in rws]
            l10 = vals[-10:]
            vs = [statv(r, s) for r in rws if r[3] == opp]
            markets.append(dict(
                t=m["ticker"], ev=ev, s=s, pid=pid, name=p["name"], team=team, opp=opp, gid=game["id"], line=line,
                ask=money(m.get("yes_ask_dollars")), bid=money(m.get("yes_bid_dollars")), p=round(prob, 4), mu=round(mu, 2),
                l10=[sum(1 for v in l10 if v >= line), len(l10)], l20=[sum(1 for v in vals[-20:] if v >= line), len(vals[-20:])], season=[sum(1 for v in vals if v >= line), len(vals)],
                vs=[sum(1 for v in vs if v >= line), len(vs)], gp=len(rws), missed=missed, st5=role(rws)[0], role=role(rws)[1],
                url=f"https://kalshi.com/markets/{series.lower()}/{sl.get(series, 'market')}/{ev.lower()}"))
        log(f"markets matched to players and games: {len(markets)}")

    # started games: keep the props exactly as they were before tip-off (Kalshi's in-game prices are live,
    # and finished games' markets close), plus each player's stat so far / final from ESPN's box score
    snap = {}
    try:
        snap = json.loads(SNAP.read_text())
    except Exception:  # noqa: BLE001
        pass
    now_iso = now.isoformat()[:16]
    slate = {g["id"]: g for g in upcoming}
    started_ids = {gid for gid, g in slate.items() if g["start"][:16] <= now_iso}
    for gid in slate:
        if gid not in started_ids:
            rows_g = [m for m in markets if m["gid"] == gid]
            if rows_g:
                snap[gid] = rows_g
    snap = {gid: v for gid, v in snap.items() if gid in slate}
    SNAP.write_text(json.dumps(snap, separators=(",", ":")))
    live = {}
    for gid in started_ids:
        g = slate[gid]
        rows_b = (cache.get(gid) or {}).get("players") if g["status"] == "STATUS_FINAL" else None
        if not rows_b and g["status"] not in ("STATUS_POSTPONED", "STATUS_CANCELED"):
            rows_b = _safe_box(gid, log)
        live[gid] = {r[0]: dict(pts=r[5], reb=r[6], ast=r[7], tpm=r[8], pra=r[5] + r[6] + r[7]) for r in (rows_b or [])}
    markets = [m for m in markets if m["gid"] not in started_ids]
    for gid in started_ids:
        for m in snap.get(gid, []):
            v = live.get(gid, {}).get(m["pid"])
            markets.append(dict(m, v=v[m["s"]] if v else None, final=slate[gid]["status"] == "STATUS_FINAL"))

    # confirmed lineups: games starting within 90 min or in play (ESPN lists the starters around tip-off)
    lu = {}
    soon = (now + timedelta(minutes=90)).isoformat()[:16]
    for gid, g in slate.items():
        if g["start"][:16] <= soon and g["status"] not in ("STATUS_FINAL", "STATUS_POSTPONED", "STATUS_CANCELED"):
            try:
                lu.update(lineup(gid))
            except Exception as e:  # noqa: BLE001
                log(f"lineup {gid}: {e}")
    for m in markets:
        if m["pid"] in lu:
            m["lu"] = lu[m["pid"]]
    log(f"lineups: {sum(1 for v in lu.values() if v == 'S')} starters known")

    sys.path.insert(0, str(HERE))
    import picks
    finals = {g["id"]: g for g in cache.values() if g.get("players")}
    inj = injuries(log)
    log(f"injury report: {len(inj)} players ({sum(1 for v in inj.values() if v['status'] == 'Out')} out)")
    for m in markets:
        if m["pid"] in inj:
            m["inj"] = inj[m["pid"]]["status"]
    for p in players:
        if p["id"] in inj:
            p["inj"] = inj[p["id"]]
    picks.attach_clv_trades("nba", now)
    track = picks.nba_props(markets, upcoming, finals, now)
    log(f"picks: {track['all']}")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    out = dict(
        generatedAt=now.isoformat(timespec="seconds"), season=f"{season_start(today).year}-{str(season_start(today).year + 1)[2:]}",
        games=sorted(upcoming, key=lambda g: g["start"]),
        players=sorted(players, key=lambda p: -p["avg"]["pts"]),
        markets=markets, picks=track,
        model=dict(params=params, league=lg, labels=LABEL, gamesCounted=len(finals),
                   dataRecord=data_record(logs, opp_allowed, starts, params, lg, lg_team)),
    )
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    log(f"OK {OUT} ({OUT.stat().st_size / 1e6:.2f} MB) players={len(players)} games={len(upcoming)} markets={len(markets)} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
