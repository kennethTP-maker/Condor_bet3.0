#!/usr/bin/env python3
"""🧪 CS2 "fan" rules (paper test, Dec 6): each team's own profile from its results and Kalshi's map-by-map results,
and four rules that beat Kalshi's prices in the Nov 21 - Dec 5 study (both weeks):

  1. map-1 starter   35-65c, the team wins map 1 at least 20 pts more often than its opponent      (59 bets, +21%)
  2. hot underdog    under 45c, the team won its last 3+ series                                      (47 bets, +54%)
  3. rested favourite  the opponent is an underdog (under 45c) that already played a series today,
                       and this team did not                                                         (15 bets, +16%)
  4. vs decider king 35-65c, the opponent won 70%+ of its map-3 deciders (they don't repeat: fade it) (53 bets, +14%)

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
    "m1": "🗺️ Map-1 starter",
    "dog": "🔥 Hot underdog",
    "rest": "😴 Rested vs tired",
    "dec": "🎲 Vs decider king",
}
BACKTEST = {   # Nov 21 - Dec 5 study at Kalshi's last pre-match trade + 1c (the rules were found here)
    "m1": dict(n=59, won=37, roi=0.21, w1=0.28, w2=0.14),
    "dog": dict(n=47, won=25, roi=0.54, w1=0.03, w2=0.88),
    "rest": dict(n=15, won=13, roi=0.16, w1=0.13, w2=0.18),
    "dec": dict(n=53, won=32, roi=0.14, w1=0.13, w2=0.15),
    "all": dict(n=136, won=81, roi=0.29, w1=0.15, w2=0.39),
    "agree": dict(n=20, won=16, roi=0.60),
}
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
    if 0.35 <= q < 0.65 and m1 is not None and om1 is not None and m1 - om1 >= 0.2:
        hits.append("m1")
    if q < 0.45 and T.streak(t) >= 3:
        hits.append("dog")
    if oq < 0.45 and sd_o >= 1 and sd_t == 0:
        hits.append("rest")
    od = T.rate(T.T[o]["dec"])
    if 0.35 <= q < 0.65 and od is not None and od >= 0.7:
        hits.append("dec")
    return hits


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
        pick = dict(id=x["id"], start=x["start"], tour=x.get("tour"), team=t, opp=o, side=side, ask=q, rules=hits,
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
    record["all"] = agg(rows)
    record["agree"] = agg([r for r in rows if len(r["rules"]) >= 2])
    recent = sorted([r for r in rows if r["status"] != "open"], key=lambda r: r["start"], reverse=True)[:60]
    # replayed history (Oct 1 - Dec 5, same code, Kalshi's last pre-match trade + 1c): cache/cs2_fan_replay.json
    RP = HERE / "cache" / "cs2_fan_replay.json"
    rep = json.loads(RP.read_text()) if RP.exists() else []
    replay = {k: agg([r for r in rep if k in r["rules"]]) for k in RULES}
    replay["all"] = agg(rep)
    replay["agree"] = agg([r for r in rep if len(r["rules"]) >= 2])
    by_month = {}
    for r in rep:
        by_month.setdefault(r["start"][:7], []).append(r)
    replay["months"] = {m: agg(v) for m, v in sorted(by_month.items())}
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
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=now.isoformat(timespec="seconds"), rules=RULES, backtest=BACKTEST, open=sorted(open_, key=lambda p: p["start"]),
                                   record=record, recent=recent, replay=replay, replayRecent=replay_recent, teams=lists, mapSeries=len(mp)), separators=(",", ":")))
    print(f"OK {OUT} open={len(open_)} record={record['all']}", file=sys.stderr)


if __name__ == "__main__":
    main()
