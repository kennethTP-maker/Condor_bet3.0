#!/usr/bin/env python3
"""Sharp vs Kalshi right now: Pinnacle no-vig fair (saved odds_log, 0 credits) vs live Kalshi asks, edge after the fee."""
import json, re, math, urllib.request, urllib.parse, sys
from datetime import datetime, timedelta, timezone
L = json.load(open(__import__("pathlib").Path(__file__).parent / "cache" / "odds_log.json"))
W = "https://radar-live.kenneth-tp.workers.dev/kalshi/markets"
def kget(series):
    out, cur = [], None
    for _ in range(5):
        q = {"series_ticker": series, "status": "open", "limit": 1000}
        if cur: q["cursor"] = cur
        r = urllib.request.Request(W + "?" + urllib.parse.urlencode(q), headers={"Origin": "https://kennethtp-maker.github.io", "User-Agent": "x"})
        d = json.load(urllib.request.urlopen(r, timeout=30)); out += d.get("markets", []); cur = d.get("cursor")
        if not cur: break
    return out
fee = lambda p: math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100
norm = lambda s: re.sub(r"[^a-z0-9 ]", "", s.lower().replace("&", "and").replace("st.", "state" if False else "st")).strip()
now = datetime.now(timezone.utc)
evs = [v for k, v in L.items() if not k.startswith("_") and v["start"] > now.isoformat()[:19]]
M = ["JAN","FEB","MAR","APR","MAY","JUN","JUL","AUG","SEP","OCT","NOV","DEC"]
rows = []
for series in sorted({v["series"] for v in evs}):
    km = kget(series)
    byev = {}
    for m in km: byev.setdefault(m["event_ticker"], []).append(m)
    for e in [v for v in evs if v["series"] == series]:
        st = datetime.fromisoformat(e["start"].replace("Z", "+00:00"))
        dkeys = {(st - timedelta(hours=h)).strftime("%y") + M[(st - timedelta(hours=h)).month - 1] + (st - timedelta(hours=h)).strftime("%d") for h in (5, 8, 0)}
        teams = {norm(t): t for t in e["last"]["fair"]}
        for evt, ms in byev.items():
            if evt.split("-")[1][:7] not in dkeys: continue
            mp = {}
            for m in ms:
                sub = norm(m.get("yes_sub_title") or "")
                if sub in ("tie", "draw"): mp["Draw"] = m; continue
                hit = [t for n, t in teams.items() if n.startswith(sub) or sub.startswith(n)]
                if len(hit) == 1: mp[hit[0]] = m
            if sum(1 for k in mp if k != "Draw") == 2:
                for team, m in mp.items():
                    f = e["last"]["fair"].get(team)
                    a = float(m.get("yes_ask_dollars") or 0)
                    if f is None or not 0 < a < 1: continue
                    rows.append((round(f - a - fee(a), 3), series, team, e["home"], e["away"], e["start"], f, a, e["last"]["src"], len(e["last"]["books"]), m["ticker"]))
                break
rows.sort(reverse=True)
print("matched sides", len(rows), "games", len({r[3]+r[4] for r in rows}))
for r in rows[:25]: print(f"{r[0]:+.3f} {r[1]:13} {r[2]:28} {r[4]} @ {r[3]} {r[5][5:16]} fair={r[6]:.3f} ask={r[7]:.2f} {r[8]} books={r[9]}")
import statistics
print("median edge", statistics.median(x[0] for x in rows))
