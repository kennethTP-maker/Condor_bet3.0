#!/usr/bin/env python3
"""🧪 CS2 "fan" rules (paper test, Dec 6): each team's own profile from its results and Kalshi's map-by-map results.
Found on Nov 21 - Dec 5, then checked on Oct 1 - Nov 20 (never used to find them), same code, Kalshi's last
pre-match trade + 1c:

  MAIN  fast starter    35-55c, the team wins map 1 at least 15 pts more often than its opponent (bet: series winner)
                        Oct 1 - Nov 20: 131 bets, 60% won, +24% (positive in all 4 half-months). Dec 6: lowered
                        from 20 pts (the 15-20 pts band: 24/41, +20%); 10-15 pts only +4%, not used.
  STAR  gap of 30+ pts  Oct 1 - Dec 5: 60/92, 65% won, +37% (positive in all 4 half-months)
  plus  rested favourite  the opponent is an underdog (under 45c) that already played a series today, this team did not
        vs decider king   35-65c, the opponent won 70%+ of its map-3 deciders (luck that Kalshi pays for)
        alone they only break even (Oct 1 - Nov 20: +1%), so they are a 👀 watch list
  dropped  hot underdog (3+ wins in a row): +54% where it was found, -35% on Oct 1 - Nov 20

When rules point at both teams of a match, the match is skipped. Not in Best Bets or the phone alerts: only the
CS2 app's "Fan rules" tab, with its own record, until the live record confirms it.
Reads cache/cs2_matches.json (fetch_esoccer.py --sport cs2); keeps cache/cs2_maps.json (Kalshi map winners) and
cache/cs2_fan_picks.json; writes site/cs2/data/fan.json.
"""
import json, math, os, sys, time, urllib.parse, urllib.request, collections
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
MATCHES = HERE / "cache" / "cs2_matches.json"
MAPS = HERE / "cache" / "cs2_maps.json"
PICKS = HERE / "cache" / "cs2_fan_picks.json"
OUT = HERE / "site" / "cs2" / "data" / "fan.json"
API = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
HDR = dict(json.loads(os.environ.get("KALSHI_HDR", "{}")), **{"User-Agent": "radar-bot/1.0"})
RULES = {
    "m1": "🗺️ Fast starter",
    "rest": "😴 Rested vs tired",
    "dec": "🎲 Vs decider king",
}
M1_HI = 0.55   # map-1 rule price cap: 35-55c held on Oct 1 - Nov 20 (+22%); 55-65c lost (-6%)
M1_D = 0.15    # map-1 win-rate gap (Dec 6: 20 -> 15 pts; the 15-20 band held +20%, 10-15 only +4%)
STAR_D = 0.30  # ⭐ when the gap is 30+ pts (Oct 1 - Dec 5: 60/92, +37%)
# 📝 Paper rules added Dec 8 (tracked live only, not bet, review Dec 29). Oct 1 - Dec 5, Kalshi's last pre-match trade + 1c:
PAPER = HERE / "cache" / "cs2_fan_paper.json"
SS_RATE, SS_GAP = 0.70, 0.30   # "ss" stronger starter -> SERIES: wins map 1 70%+ (5+ series each) and 30+ pts over the rival:
                               #   117 bets, 71% won at 62c, +11% (+13% / +9% in the two halves)
M1U_GAP, M1U_CAP = 0.20, 0.50  # "m1u" underrated starter -> MAP 1: map-1 gap 20+ (smoothed) but Kalshi's map-1 price under 50c:
                               #   30 bets, 57% won at 38c, +43% (+41% / +45%); 15+ / under 50c: 46 bets, +23%
PAPER_RULES = {"ss": "💪 Stronger starter · series", "m1u": "🎯 Underrated starter · map 1"}


def gap(a, b):
    return a[1] / a[0] - b[1] / b[0] if a and b and a[0] and b[0] else None


def is_star(r):
    g = gap(r.get("m1"), r.get("om1"))
    return "m1" in r["rules"] and g is not None and g >= STAR_D
fee = lambda p: math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def get_json(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=HDR), timeout=40) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            if i == tries - 1:
                raise
            time.sleep(2.5 * (i + 1))


def update_maps(now):
    """Kalshi's settled 'map N winner' markets -> {series code: {"1": winner, "2": winner}}."""
    mp = json.loads(MAPS.read_text()) if MAPS.exists() else {}
    last = mp.pop("_last", None)
    since = int((datetime.fromisoformat(last) - timedelta(days=1)).timestamp()) if last else int((now - timedelta(days=90)).timestamp())
    cur, n = None, 0
    for _ in range(30):
        q = {"series_ticker": "KXCS2MAP", "status": "settled", "limit": 1000, "min_close_ts": since}
        if cur:
            q["cursor"] = cur
        try:
            d = get_json(f"{API}/markets?" + urllib.parse.urlencode(q))
        except Exception as e:  # noqa: BLE001
            print("maps fetch failed", e, file=sys.stderr)
            break
        for m in d.get("markets", []):
            if m.get("result") == "yes":
                parts = m["ticker"].split("-")
                if len(parts) >= 4:
                    mp.setdefault(parts[1], {})[parts[2]] = m.get("yes_sub_title")
                    n += 1
        cur = d.get("cursor")
        if not cur or not d.get("markets"):
            break
        time.sleep(0.4)
    mp["_last"] = now.isoformat(timespec="minutes")
    MAPS.write_text(json.dumps(mp, separators=(",", ":")))
    print(f"maps: {n} map results read, {len(mp) - 1} series", file=sys.stderr)
    mp.pop("_last")
    return mp


class Teams:
    """Each team's profile, learned match by match from what happened before."""

    def __init__(self):
        self.R = collections.defaultdict(lambda: 1500.0)
        self.T = collections.defaultdict(lambda: dict(games=[], m1=[0, 0], dec=[0, 0], up=[0, 0], last=None))

    def streak(self, t):
        s = 0
        for w in reversed(self.T[t]["games"]):
            if s == 0:
                s = 1 if w else -1
            elif (s > 0) == bool(w):
                s += 1 if w else -1
            else:
                break
        return s

    @staticmethod
    def rate(p, k=3):
        return p[1] / p[0] if p[0] >= k else None

    def learn(self, x, mp):
        a, b = x["a"], x["b"]
        s = 1.0 if x["res"] == "A" else 0.0
        e = 1 / (1 + 10 ** ((self.R[b] - self.R[a]) / 400))
        for t, o, won in ((a, b, s == 1), (b, a, s == 0)):
            P = self.T[t]
            P["games"].append(1 if won else 0)
            P["last"] = x["start"]
            if self.R[o] > self.R[t]:
                P["up"][0] += 1
                P["up"][1] += won
            if "1" in mp and "2" in mp:
                P["m1"][0] += 1
                P["m1"][1] += mp["1"] == t
                if mp["1"] != mp["2"]:
                    P["dec"][0] += 1
                    P["dec"][1] += won
        k = 40 if min(len(self.T[a]["games"]), len(self.T[b]["games"])) < 15 else 24
        self.R[a] += k * (s - e)
        self.R[b] -= k * (s - e)


def sameday(all_m, team, start):
    """Series the team already played (or is playing) earlier the same day."""
    return sum(1 for m in all_m if team in (m["a"], m["b"]) and m["start"][:10] == start[:10] and m["start"] < start)


def rules_for(T, t, o, q, oq, sd_t, sd_o):
    hits = []
    m1, om1 = T.rate(T.T[t]["m1"]), T.rate(T.T[o]["m1"])
    if 0.35 <= q < M1_HI and m1 is not None and om1 is not None and m1 - om1 >= M1_D:
        hits.append("m1")
    if oq < 0.45 and sd_o >= 1 and sd_t == 0:
        hits.append("rest")
    od = T.rate(T.T[o]["dec"])
    if 0.35 <= q < 0.65 and od is not None and od >= 0.7:
        hits.append("dec")
    return hits


def paper_picks(T, all_m, now, mp):
    """📝 the two Dec 8 paper rules. Picks are rebuilt until kick-off; settled from the series / Kalshi's map-1 result."""
    now16 = now.isoformat()[:16]
    store = json.loads(PAPER.read_text()) if PAPER.exists() else {}
    store = {k: v for k, v in store.items() if v["start"][:16] <= now16}
    sm = lambda p: (p[1] + 1) / (p[0] + 2)
    open_ = []
    for x in all_m:
        if x.get("res") or x.get("status") != "open" or x["start"][:16] <= now16 or x["start"] > (now + timedelta(hours=36)).isoformat()[:16]:
            continue
        code = x["id"].split("-")[1]
        for side, t, o, q in (("A", x["a"], x["b"], (x.get("pa") or {}).get("ask")), ("B", x["b"], x["a"], (x.get("pb") or {}).get("ask"))):
            m1, om1 = T.T[t]["m1"], T.T[o]["m1"]
            if m1[0] < 5 or om1[0] < 5:
                continue
            base = dict(id=x["id"], start=x["start"], tour=x.get("tour"), team=t, opp=o, side=side, m1=list(m1), om1=list(om1),
                        at=now.isoformat(timespec="minutes"), status="open", won=None)
            if q and 0.05 <= q <= 0.95 and m1[1] / m1[0] >= SS_RATE and gap(m1, om1) >= SS_GAP:
                p = dict(base, rule="ss", ask=q, url=f"https://kalshi.com/markets/kxcs2game/counter-strike-2-game/{x['id'].lower()}")
                store[f"ss|{x['id']}|{t}"] = p; open_.append(p)
            if sm(m1) - sm(om1) >= M1U_GAP:
                try:
                    mk = get_json(f"{API}/markets?" + urllib.parse.urlencode({"event_ticker": f"KXCS2MAP-{code}-1"})).get("markets", [])
                except Exception:  # noqa: BLE001
                    mk = []
                for m in mk:
                    if (m.get("yes_sub_title") or "").strip().lower() != t.strip().lower():
                        continue
                    try:
                        a1 = float(m.get("yes_ask_dollars") or 0)
                    except ValueError:
                        a1 = 0
                    if 0.05 <= a1 < M1U_CAP:
                        p = dict(base, rule="m1u", ask=a1, t=m["ticker"],
                                 url=f"https://kalshi.com/markets/kxcs2map/counter-strike-2-map-winner/kxcs2map-{code.lower()}-1")
                        store[f"m1u|{x['id']}|{t}"] = p; open_.append(p)
                time.sleep(0.2)
    M = {x["id"]: x for x in all_m}
    for p in store.values():
        if p["status"] != "open":
            continue
        x, code = M.get(p["id"]), p["id"].split("-")[1]
        won = None
        if p["rule"] == "ss" and x and x.get("res") in ("A", "B"):
            won = x["res"] == p["side"]
        elif p["rule"] == "m1u" and (mp.get(code) or {}).get("1"):
            won = mp[code]["1"].strip().lower() == p["team"].strip().lower()
        if won is not None:
            p.update(status="settled", won=won, pnl=round((1 / (p["ask"] + fee(p["ask"])) - 1) if won else -1, 4))
        elif p["start"] < (now - timedelta(days=3)).isoformat()[:16]:
            p["status"] = "void"
    PAPER.write_text(json.dumps(store, separators=(",", ":")))
    rows = list(store.values())
    agg = lambda rs: dict(n=sum(1 for r in rs if r["status"] == "settled"), won=sum(1 for r in rs if r.get("won")),
                          pnl=round(sum(r.get("pnl") or 0 for r in rs if r["status"] == "settled"), 3), open=sum(1 for r in rs if r["status"] == "open"))
    return dict(rules=PAPER_RULES, since="2026-12-08", review="2026-12-29", open=sorted(open_, key=lambda p: p["start"]),
                record={k: agg([r for r in rows if r["rule"] == k]) for k in PAPER_RULES},
                recent=sorted([r for r in rows if r["status"] != "open"], key=lambda r: r["start"], reverse=True)[:40],
                backtest=dict(ss=dict(n=117, won=0.71, price=0.62, roi=0.11, halves=[0.13, 0.09]),
                              m1u=dict(n=30, won=0.57, price=0.38, roi=0.43, halves=[0.41, 0.45])))


def starters_today(T, all_m, now):
    """🗓️ the next 36 h matches where at least one team is a fast starter (wins map 1 in 65%+ of 5+ series):
    both teams' map-1 records, the series and map-1 prices, and whether a paper rule fits. Info only."""
    now16 = now.isoformat()[:16]
    sm = lambda p: (p[1] + 1) / (p[0] + 2)
    out = []
    for x in all_m:
        if x.get("res") or x.get("status") != "open" or x["start"][:16] <= now16 or x["start"] > (now + timedelta(hours=36)).isoformat()[:16]:
            continue
        a, b = x["a"], x["b"]
        ma, mb = list(T.T[a]["m1"]), list(T.T[b]["m1"])
        strong = [t for t, m in ((a, ma), (b, mb)) if m[0] >= 5 and m[1] / m[0] >= 0.65]
        if not strong:
            continue
        code = x["id"].split("-")[1]
        m1 = {}
        try:
            for m in get_json(f"{API}/markets?" + urllib.parse.urlencode({"event_ticker": f"KXCS2MAP-{code}-1"})).get("markets", []):
                try:
                    q = float(m.get("yes_ask_dollars") or 0)
                except ValueError:
                    q = 0
                m1[(m.get("yes_sub_title") or "").strip().lower()] = q if 0 < q < 1 else None
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.2)
        qa, qb = (x.get("pa") or {}).get("ask"), (x.get("pb") or {}).get("ask")
        fits = []
        for t, o, mt, mo, q in ((a, b, ma, mb, qa), (b, a, mb, ma, qb)):
            if mt[0] < 5 or mo[0] < 5:
                continue
            if q and 0.05 <= q <= 0.95 and mt[1] / mt[0] >= SS_RATE and gap(mt, mo) >= SS_GAP:
                fits.append(dict(rule="ss", team=t))
            q1 = m1.get(t.strip().lower())
            if q1 and 0.05 <= q1 < M1U_CAP and sm(mt) - sm(mo) >= M1U_GAP:
                fits.append(dict(rule="m1u", team=t))
        out.append(dict(id=x["id"], start=x["start"], tour=x.get("tour"), a=a, b=b, ma=ma, mb=mb, qa=qa, qb=qb,
                        m1a=m1.get(a.strip().lower()), m1b=m1.get(b.strip().lower()), strong=strong, fits=fits,
                        url=f"https://kalshi.com/markets/kxcs2game/counter-strike-2-game/{x['id'].lower()}",
                        url1=f"https://kalshi.com/markets/kxcs2map/counter-strike-2-map-winner/kxcs2map-{code.lower()}-1"))
    return sorted(out, key=lambda r: r["start"])


def main():
    now = datetime.now(timezone.utc)
    now16 = now.isoformat()[:16]
    M = json.loads(MATCHES.read_text())
    mp = update_maps(now)
    all_m = sorted(M.values(), key=lambda m: m["start"])
    T = Teams()
    for x in all_m:
        if x.get("res") in ("A", "B"):
            T.learn(x, mp.get(x["id"].split("-")[1], {}))
    store = json.loads(PICKS.read_text()) if PICKS.exists() else {}
    # drop the not-yet-started picks: they are rebuilt with the latest prices (a pick counts as it stood at kick-off)
    store = {k: v for k, v in store.items() if v["start"][:16] <= now16}
    open_ = []
    for x in all_m:
        if x.get("res") or x.get("status") != "open" or x["start"][:16] <= now16 or x["start"] > (now + timedelta(hours=36)).isoformat()[:16]:
            continue
        qa, qb = (x.get("pa") or {}).get("ask"), (x.get("pb") or {}).get("ask")
        if not (qa and qb and 0 < qa < 1 and 0 < qb < 1):
            continue
        sa, sb = sameday(all_m, x["a"], x["start"]), sameday(all_m, x["b"], x["start"])
        ha = rules_for(T, x["a"], x["b"], qa, qb, sa, sb)
        hb = rules_for(T, x["b"], x["a"], qb, qa, sb, sa)
        if ha and hb:
            continue   # the rules disagree: skip the match
        if not (ha or hb):
            continue
        t, o, q, hits, side = (x["a"], x["b"], qa, ha, "A") if ha else (x["b"], x["a"], qb, hb, "B")
        tier = "star" if "m1" in hits and gap(T.T[t]["m1"], T.T[o]["m1"]) >= STAR_D else "main" if "m1" in hits else "watch"
        pick = dict(tier=tier, id=x["id"], start=x["start"], tour=x.get("tour"), team=t, opp=o, side=side, ask=q, rules=hits,
                    mult=round(1 / (q + fee(q)), 2), elo=round(T.R[t]), oelo=round(T.R[o]), streak=T.streak(t), ostreak=T.streak(o),
                    m1=T.T[t]["m1"], om1=T.T[o]["m1"], odec=T.T[o]["dec"], sd=sa if side == "A" else sb, osd=sb if side == "A" else sa,
                    at=now.isoformat(timespec="minutes"), status="open", won=None)
        store[x["id"] + "|" + t] = pick
        open_.append(pick)
    # settle
    for p in store.values():
        x = M.get(p["id"])
        if p["status"] == "open" and x and x.get("res") in ("A", "B"):
            won = x["res"] == p["side"]
            p.update(status="settled", won=won, pnl=round((1 / (p["ask"] + fee(p["ask"])) - 1) if won else -1, 4))
        elif p["status"] == "open" and p["start"] < (now - timedelta(days=3)).isoformat()[:16]:
            p["status"] = "void"
    PICKS.write_text(json.dumps(store, separators=(",", ":")))

    def agg(rs):
        s = [r for r in rs if r["status"] == "settled"]
        return dict(n=len(s), won=sum(1 for r in s if r["won"]), pnl=round(sum(r["pnl"] for r in s), 3), open=sum(1 for r in rs if r["status"] == "open"))
    rows = list(store.values())
    record = {k: agg([r for r in rows if k in r["rules"]]) for k in RULES}
    record["main"] = agg([r for r in rows if "m1" in r["rules"]])
    record["star"] = agg([r for r in rows if is_star(r)])
    record["watch"] = agg([r for r in rows if "m1" not in r["rules"]])
    recent = sorted([r for r in rows if r["status"] != "open"], key=lambda r: r["start"], reverse=True)[:60]
    # replayed history (Oct 1 - Dec 5, same code, Kalshi's last pre-match trade + 1c): cache/cs2_fan_replay.json
    RP = HERE / "cache" / "cs2_fan_replay.json"
    rep = json.loads(RP.read_text()) if RP.exists() else []
    replay = {k: agg([r for r in rep if k in r["rules"]]) for k in RULES}
    replay["main"] = agg([r for r in rep if "m1" in r["rules"]])
    replay["star"] = agg([r for r in rep if is_star(r)])
    replay["watch"] = agg([r for r in rep if "m1" not in r["rules"]])
    halves = [("Oct 1-15", "2026-10-01", "2026-10-16"), ("Oct 16-31", "2026-10-16", "2026-11-01"), ("Nov 1-20", "2026-11-01", "2026-11-21"), ("Nov 21 - Dec 5 (found here)", "2026-11-21", "2026-12-06")]
    replay["periods"] = [dict(name=n, main=agg([r for r in rep if "m1" in r["rules"] and a <= r["start"] < b]),
                              star=agg([r for r in rep if is_star(r) and a <= r["start"] < b]),
                              watch=agg([r for r in rep if "m1" not in r["rules"] and a <= r["start"] < b])) for n, a, b in halves]
    replay_recent = sorted(rep, key=lambda r: r["start"], reverse=True)[:80]

    # team profiles for the tab (teams with 8+ series)
    prof = []
    for t, P in T.T.items():
        if len(P["games"]) < 8:
            continue
        prof.append(dict(team=t, n=len(P["games"]), win=round(sum(P["games"]) / len(P["games"]), 3), l10=round(sum(P["games"][-10:]) / len(P["games"][-10:]), 2),
                         elo=round(T.R[t]), streak=T.streak(t), m1=P["m1"], dec=P["dec"], up=P["up"], last=P["last"]))
    recent_cut = (now - timedelta(days=21)).isoformat()[:16]
    active = [p for p in prof if (p["last"] or "") >= recent_cut]
    r_ = lambda p, k=6: (p[1] / p[0]) if p[0] >= k else -1
    lists = dict(
        elo=sorted(active, key=lambda p: -p["elo"])[:12],
        hot=sorted([p for p in active if p["streak"] >= 4], key=lambda p: -p["streak"])[:12],
        cold=sorted([p for p in active if p["streak"] <= -4], key=lambda p: p["streak"])[:10],
        m1=sorted([p for p in active if p["m1"][0] >= 6], key=lambda p: -r_(p["m1"]))[:10],
        m1bad=sorted([p for p in active if p["m1"][0] >= 6], key=lambda p: r_(p["m1"]))[:8],
        up=sorted([p for p in active if p["up"][0] >= 5], key=lambda p: -r_(p["up"], 5))[:10],
        dec=sorted([p for p in active if p["dec"][0] >= 3 and p["dec"][1] / p["dec"][0] >= 0.7], key=lambda p: -p["dec"][1] / p["dec"][0])[:10],
    )
    try:
        paper = paper_picks(T, all_m, now, mp)
    except Exception as e:  # noqa: BLE001
        print("paper rules failed", e, file=sys.stderr)
        paper = None
    try:
        today = starters_today(T, all_m, now)
    except Exception as e:  # noqa: BLE001
        print("starters today failed", e, file=sys.stderr)
        today = []
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=now.isoformat(timespec="seconds"), rules=RULES, open=sorted(open_, key=lambda p: p["start"]),
                                   record=record, recent=recent, replay=replay, replayRecent=replay_recent, teams=lists, mapSeries=len(mp), paper=paper, today=today), separators=(",", ":")))
    print(f"OK {OUT} open={len(open_)} main={record['main']}", file=sys.stderr)


if __name__ == "__main__":
    main()
