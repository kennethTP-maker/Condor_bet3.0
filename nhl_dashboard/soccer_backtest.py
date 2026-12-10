#!/usr/bin/env python3
"""
Soccer Analyst backtest: what would the Picks have done over the last DAYS days?

For every settled Kalshi match (1X2) of the 9 leagues:
  * kickoff = Kalshi's expected expiration of the 1X2 - 3 h
  * prices at kickoff - 1 h from Kalshi's hourly candlesticks: 1X2 (3 markets), Over 2.5, BTTS
  * Pinnacle's no-vig 1X2 from cache/odds_log.json when its snapshot is from before kickoff - 45 min
  * the same model as the live page (fetch_soccer.fit) -> the same three calls: ML, Over/Under 2.5, BTTS
  * graded with Kalshi's settlement (yes / no). Buy 1 contract at the ask (NO = 1 - bid), Kalshi fee included.
No look-ahead: only prices from before kickoff are used. Processed matches are cached (cache/soccer_bt.json), so the
daily run only adds the new ones. Output: site/soccer/data/backtest.json (strategies, by market, by day, every pick).
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path

import fetch_soccer as fs

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "soccer_bt.json"
OUT = HERE / "site" / "soccer" / "data" / "backtest.json"
DAYS = int(os.environ.get("BT_DAYS", "30"))
BUDGET = int(os.environ.get("BT_BUDGET", "420"))
K = fs.KALSHI


def settled(series, since):
    out, cur = [], None
    for _ in range(10):
        q = {"series_ticker": series, "status": "settled", "limit": 1000, "min_close_ts": since}
        if cur:
            q["cursor"] = cur
        d = fs.get(f"{K}/markets?" + urllib.parse.urlencode(q))
        out += d.get("markets", [])
        cur = d.get("cursor")
        time.sleep(0.3)
        if not cur:
            break
    return out


def price_at(series, ticker, t):
    """(ask, bid) of the last hourly candle that ends by time t."""
    a = int((t - timedelta(hours=8)).timestamp())
    b = int(t.timestamp())
    d = fs.get(f"{K}/series/{series}/markets/{ticker}/candlesticks?" + urllib.parse.urlencode(
        {"start_ts": a, "end_ts": b, "period_interval": 60}))
    time.sleep(0.25)
    cs = [c for c in d.get("candlesticks", []) if c["end_period_ts"] <= b]
    for c in reversed(cs):
        ask, bid = fs.fnum((c.get("yes_ask") or {}).get("close_dollars")), fs.fnum((c.get("yes_bid") or {}).get("close_dollars"))
        if ask and bid is not None and 0 < ask < 1:
            return ask, bid
    return None


def pinnacle_before(league, home, away, day, t):
    try:
        log = json.loads(fs.ODDS_LOG.read_text())
    except Exception:  # noqa: BLE001
        return None
    sport = fs.LEAGUES[league][1]
    for k, e in log.items():
        if k.startswith("_") or e.get("sport") != sport:
            continue
        if abs((datetime.fromisoformat(e["start"].replace("Z", "+00:00")).date() - day).days) > 1:
            continue
        if not (fs.same_team(e["home"], home) and fs.same_team(e["away"], away)):
            continue
        for snap in (e.get("last"), e.get("first")):
            if snap and datetime.fromisoformat(snap["t"]) <= t + timedelta(minutes=15):
                f = snap.get("fair") or {}
                if f.get(e["home"]) and f.get(e["away"]) and f.get("Draw"):
                    return dict(H=f[e["home"]], A=f[e["away"]], T=f["Draw"], src=snap.get("src"))
    return None


def calls(lam, px, names):
    """The same three calls as the Picks tab, with the price paid and the market that settles them."""
    out, c = [], {}
    ph = {s: fs.game_prob(lam[0], lam[1], dict(kind="win", half="", side=s), c) for s in "HTA"}
    s = max(ph, key=ph.get)
    if px.get("win" + s):
        out.append(dict(type="ML", text=("Draw" if s == "T" else names[s] + " to win"), p=ph[s], yes=True, key="win" + s))
    if px.get("o25"):
        po = fs.game_prob(lam[0], lam[1], dict(kind="total", half="", line=2.5), c)
        out.append(dict(type="Total", text=("Over" if po >= 0.5 else "Under") + " 2.5 goals", p=max(po, 1 - po), yes=po >= 0.5, key="o25"))
    if px.get("btts"):
        pb = fs.game_prob(lam[0], lam[1], dict(kind="btts", half=""), c)
        out.append(dict(type="BTTS", text="Both teams score: " + ("YES" if pb >= 0.5 else "NO"), p=max(pb, 1 - pb), yes=pb >= 0.5, key="btts"))
    for x in out:
        ask, bid, res = px[x["key"]]
        x["price"] = ask if x["yes"] else round(1 - bid, 4)
        x["e"] = round(x["p"] - x["price"] - fs.kfee(x["price"]), 4)
        x["won"] = (res == "yes") == x["yes"]
        x["pnl"] = round((1 - x["price"] if x["won"] else -x["price"]) - fs.kfee(x["price"]), 4)
        x["p"] = round(x["p"], 4)
    return out


def main():
    now = datetime.now(timezone.utc)
    since = int((now - timedelta(days=DAYS)).timestamp())
    try:
        C = json.loads(CACHE.read_text())
    except Exception:  # noqa: BLE001
        C = {}
    t0 = time.time()
    series_ok = fs.kalshi_series()
    new = 0
    for lg in fs.LEAGUES:
        if time.time() - t0 > BUDGET:
            break
        need = {f"KX{lg}GAME", f"KX{lg}TOTAL", f"KX{lg}BTTS"}
        if f"KX{lg}GAME" not in series_ok:
            continue
        try:
            mk = {s: settled(s, since) for s in need if s in series_ok}
        except Exception as e:  # noqa: BLE001
            print(f"bt {lg}: {e}", file=sys.stderr)
            continue
        games = {}
        for s, ms in mk.items():
            for m in ms:
                code = m["event_ticker"].split("-", 1)[1]
                games.setdefault(code, {}).setdefault(s, []).append(m)
        for code, by in games.items():
            gid = f"{lg}-{code}"
            if gid in C or time.time() - t0 > BUDGET:
                continue
            g1 = by.get(f"KX{lg}GAME", [])
            if len(g1) != 3 or not g1[0].get("expected_expiration_time"):
                continue
            ko = datetime.fromisoformat(g1[0]["expected_expiration_time"].replace("Z", "+00:00")) - timedelta(hours=3)
            if ko > now:
                continue
            dm = re.match(r"(\d\d)([A-Z]{3})(\d\d)([A-Z]+)$", code)
            if not dm:
                continue
            names = {m["ticker"].rsplit("-", 1)[1]: m.get("yes_sub_title") for m in g1 if not m["ticker"].endswith("-TIE")}
            teams = dm.group(4)
            pair = next(((h, a) for h in names for a in names if h != a and h + a == teams), None)
            if not pair:
                C[gid] = None
                continue
            h, a = pair
            N = {"H": names[h], "A": names[a]}
            t = ko - timedelta(hours=1)
            px = {}
            try:
                for m in g1:
                    suf = m["ticker"].rsplit("-", 1)[1]
                    side = "T" if suf == "TIE" else "H" if suf == h else "A"
                    q = price_at(f"KX{lg}GAME", m["ticker"], t)
                    if q:
                        px["win" + side] = (q[0], q[1], m.get("result"))
                o25 = next((m for m in by.get(f"KX{lg}TOTAL", []) if fs.fnum(m.get("floor_strike")) == 2.5), None)
                if o25:
                    q = price_at(f"KX{lg}TOTAL", o25["ticker"], t)
                    if q:
                        px["o25"] = (q[0], q[1], o25.get("result"))
                bt = next(iter(by.get(f"KX{lg}BTTS", [])), None)
                if bt:
                    q = price_at(f"KX{lg}BTTS", bt["ticker"], t)
                    if q:
                        px["btts"] = (q[0], q[1], bt.get("result"))
            except Exception as e:  # noqa: BLE001
                print(f"bt candles {gid}: {e}", file=sys.stderr)
                continue
            if not all(("win" + s) in px for s in "HTA"):
                C[gid] = None
                continue
            day = ko.date()
            anc = pinnacle_before(lg, N["H"], N["A"], day, t)
            targets = []
            if anc:
                targets += [(dict(kind="win", half="", side=s), anc[s], 3.0) for s in "HAT"]
            else:
                mids = {s: (px["win" + s][0] + px["win" + s][1]) / 2 for s in "HTA"}
                tot = sum(mids.values())
                targets += [(dict(kind="win", half="", side=s), v / tot, 2.0) for s, v in mids.items()]
            if "o25" in px:
                targets.append((dict(kind="total", half="", line=2.5), (px["o25"][0] + px["o25"][1]) / 2, 1.0))
            if "btts" in px:
                targets.append((dict(kind="btts", half=""), (px["btts"][0] + px["btts"][1]) / 2, 1.0))
            lam, _ = fs.fit(targets)
            if not lam:
                C[gid] = None
                continue
            C[gid] = dict(league=lg, home=N["H"], away=N["A"], ko=ko.isoformat().replace("+00:00", "Z"), lam=lam,
                          anchor=(anc or {}).get("src") or "kalshi", picks=calls(lam, px, N))
            new += 1
    cut = (now - timedelta(days=DAYS + 5)).isoformat()
    C = {k: v for k, v in C.items() if v is None or v["ko"] >= cut}
    CACHE.write_text(json.dumps(C, separators=(",", ":")))
    write(C, now)
    print(f"backtest: +{new} matches, {sum(1 for v in C.values() if v)} simulated ({time.time() - t0:.0f}s)", file=sys.stderr)


STRATS = {   # Analyst rules compared on the same matches
    "value": ("✅ Value only (edge ≥ +3¢)", lambda x: x["e"] >= 0.03),
    "strong": ("⭐ Strong: 60%+ at a fair price", lambda x: x["p"] >= 0.6 and x["e"] >= -0.035 and x["price"] <= 0.9),
    "fair": ("👍 Any call at a fair price", lambda x: x["e"] >= -0.035),
    "all": ("Every call (ML + total + BTTS)", lambda x: True),
}


def agg(xs):
    if not xs:
        return dict(n=0)
    cost = sum(x["price"] + fs.kfee(x["price"]) for x in xs)
    pnl = sum(x["pnl"] for x in xs)
    return dict(n=len(xs), won=sum(x["won"] for x in xs), pnl=round(pnl, 2), roi=round(pnl / cost, 4) if cost else None,
                avgP=round(sum(x["p"] for x in xs) / len(xs), 4), avgPrice=round(sum(x["price"] for x in xs) / len(xs), 4))


def write(C, now):
    rows = []
    for gid, g in C.items():
        if not g:
            continue
        for x in g["picks"]:
            rows.append(dict(x, gid=gid, league=g["league"], game=f"{g['home']} vs {g['away']}", ko=g["ko"], anchor=g["anchor"]))
    rows.sort(key=lambda x: x["ko"])
    out = dict(generatedAt=now.isoformat(timespec="seconds"), days=DAYS, matches=sum(1 for g in C.values() if g),
               first=rows[0]["ko"] if rows else None, last=rows[-1]["ko"] if rows else None, strategies={})
    for k, (name, f) in STRATS.items():
        xs = [x for x in rows if f(x)]
        days = {}
        for x in xs:
            days.setdefault(x["ko"][:10], []).append(x)
        eq, run = [], 0.0
        for d in sorted(days):
            run += sum(x["pnl"] for x in days[d])
            eq.append([d, round(run, 2), len(days[d])])
        out["strategies"][k] = dict(name=name, all=agg(xs), byType={t: agg([x for x in xs if x["type"] == t]) for t in ("ML", "Total", "BTTS")},
                                    pinnacle=agg([x for x in xs if x["anchor"] != "kalshi"]), kalshiOnly=agg([x for x in xs if x["anchor"] == "kalshi"]),
                                    byLeague={lg: agg([x for x in xs if x["league"] == lg]) for lg in sorted({x["league"] for x in xs})},
                                    equity=eq)
    buckets = []
    for lo, hi in ((0.0, 0.5), (0.5, 0.55), (0.55, 0.6), (0.6, 0.65), (0.65, 0.7), (0.7, 0.8), (0.8, 1.01)):
        xs = [x for x in rows if lo <= x["p"] < hi]
        buckets.append(dict(lo=lo, hi=hi, n=len(xs), rate=round(sum(x["won"] for x in xs) / len(xs), 4) if xs else None,
                            avgP=round(sum(x["p"] for x in xs) / len(xs), 4) if xs else None))
    out["calibration"] = buckets
    out["list"] = [{k: x[k] for k in ("ko", "league", "game", "type", "text", "p", "price", "e", "won", "pnl", "anchor")} for x in rows[-400:]][::-1]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, separators=(",", ":")))


if __name__ == "__main__":
    if "--write" in sys.argv:   # re-write the page data from the cache only
        write(json.loads(CACHE.read_text()), datetime.now(timezone.utc))
    else:
        main()
