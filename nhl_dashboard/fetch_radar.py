#!/usr/bin/env python3
"""Opportunity Radar: one list of every bet type with a proven live edge, plus a sure-profit (arbitrage) scan of all Kalshi.

1. Arbitrage scan (at most once an hour): every open Kalshi event (~17,000 events, ~140,000 markets).
   - Game winners (series ending in GAME/MATCH, 2-3 outcomes incl. tie): buy YES on every outcome; sure profit if the
     asks plus fees add up to less than $1.
   - Line ladders (same team/game, "N+" or "over N" strikes): YES on the lower line + NO on the higher line always
     pays at least $1; sure profit if both asks plus fees cost less than $1.
   A study on Dec 15, 2026 found none: this is an alarm, not a money machine.
2. Proven edges: reads the other apps' data (run after them) and keeps only bet types with a positive live record:
   - Totals Desk "Strongest" rules (10+ settled, 55%+ won, +10% or better) and their open picks;
   - eBasketball / eSoccer 🔥 picks at the ladder's 60-80c band, per tournament, judged by every settled pick of the app
     (real Kalshi prices); a tournament with a losing record is left out.
"""
import json, math, os, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
SITE = HERE / "site"
OUT = SITE / "radar" / "data" / "radar.json"
ARB = HERE / "cache" / "radar_arb.json"
KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
HDR = json.loads(os.environ.get("KALSHI_HDR", "{}"))
STRONG = dict(n=10, hit=0.55, roi=0.10)
TYPE_MIN = dict(n=50, roi=0.0)     # eSports tournament: 50+ settled 🔥 picks and a positive return


def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def fnum(x):
    try:
        return float(x)
    except (TypeError, ValueError):
        return None


def get(path, **q):
    url = f"{KALSHI}/{path}" + ("?" + urllib.parse.urlencode(q) if q else "")
    for i in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "radar-opps/1.0", "Accept": "application/json", **HDR})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception as e:  # noqa: BLE001
            if i == 4:
                print(f"kalshi {path}: {e}", file=sys.stderr)
                return None
            time.sleep(2 * (i + 1))


def iso(dt):
    return dt.isoformat(timespec="minutes").replace("+00:00", "Z")


def arb_scan(now):
    try:
        prev = json.loads(ARB.read_text())
    except Exception:  # noqa: BLE001
        prev = {}
    if prev.get("at") and now - datetime.fromisoformat(prev["at"].replace("Z", "+00:00")) < timedelta(minutes=50):
        return prev
    events, cur, t0 = [], None, time.time()
    for _ in range(300):
        q = dict(status="open", limit=200, with_nested_markets="true")
        if cur:
            q["cursor"] = cur
        d = get("events", **q)
        if d is None:
            return prev or {}
        events += d.get("events", [])
        cur = d.get("cursor")
        if not cur or not d.get("events") or time.time() - t0 > 420:
            break
    found, nm = [], 0
    for e in events:
        ms = [m for m in (e.get("markets") or []) if m.get("status") in ("active", "open")]
        nm += len(ms)
        series = e.get("series_ticker", "")
        if re.search(r"(GAME|MATCH)$", series) and 2 <= len(ms) <= 3:
            asks = [fnum(m.get("yes_ask_dollars")) for m in ms]
            if all(a and 0 < a < 1 for a in asks):
                cost = sum(a + fee(a) for a in asks)
                if cost < 1:
                    found.append(dict(kind="All outcomes of a game", event=e["event_ticker"], title=e.get("title"),
                                      legs=[f"YES {m.get('yes_sub_title') or m['ticker']} at {round(a * 100)}¢" for m, a in zip(ms, asks)],
                                      profit=round(1 - cost, 3), cost=round(cost, 3), series=series))
        groups = {}
        for m in ms:
            k = fnum(m.get("floor_strike"))
            if k is None or m.get("strike_type") != "greater":
                continue
            base, last = m["ticker"].rsplit("-", 1)
            groups.setdefault(base + "|" + re.sub(r"[\d.]+$", "", last), []).append((k, m))
        for L in groups.values():
            L.sort(key=lambda x: x[0])
            for (k1, a), (k2, b) in zip(L, L[1:]):
                ya, nb = fnum(a.get("yes_ask_dollars")), fnum(b.get("no_ask_dollars"))
                if k2 > k1 and ya and nb and 0 < ya < 1 and 0 < nb < 1:
                    cost = ya + fee(ya) + nb + fee(nb)
                    if cost < 1:
                        found.append(dict(kind="Two lines of the same game", event=e["event_ticker"], title=e.get("title"),
                                          legs=[f"YES {a.get('yes_sub_title') or a['ticker']} at {round(ya * 100)}¢",
                                                f"NO {b.get('yes_sub_title') or b['ticker']} at {round(nb * 100)}¢"],
                                          profit=round(1 - cost, 3), cost=round(cost, 3), series=series))
    found.sort(key=lambda x: -x["profit"])
    out = dict(at=iso(now), events=len(events), markets=nm, found=found[:50], complete=not cur)
    hist = (prev.get("history") or [])[-47:] + [dict(at=out["at"], markets=nm, found=len(found))]
    out["history"] = hist
    ARB.write_text(json.dumps(out, separators=(",", ":")))
    return out


def load(rel):
    try:
        return json.loads((SITE / rel).read_text())
    except Exception:  # noqa: BLE001
        return {}


def totals_types(now):
    T = load("totals/data/totals.json")
    R = T.get("record") or {}
    out = []
    for r in T.get("rules") or []:
        a = R.get(r["id"])
        if not a or a["n"] < STRONG["n"] or a["won"] / a["n"] < STRONG["hit"] or a["roi"] < STRONG["roi"]:
            continue
        best = {}
        for x in T.get("picks") or []:
            if x["rule"] != r["id"] or x["enterBy"] < iso(now):
                continue
            if x["ev"] not in best or abs(x["price"] - (r["lo"] + r["hi"]) / 2) < abs(best[x["ev"]]["price"] - (r["lo"] + r["hi"]) / 2):
                best[x["ev"]] = x
        picks = [dict(label=x["label"], game=x.get("title"), start=x["start"], enterBy=x["enterBy"], price=x["price"], side=x["side"].upper(),
                      max=round(r["hi"] - 0.01, 2), url=x.get("url")) for x in sorted(best.values(), key=lambda x: x["start"])]
        out.append(dict(id="tot_" + r["id"], app="Totals Desk", href="../totals/#strong", sport=r["sport"], name=r["name"],
                        test=r.get("lane") == "test", n=a["n"], won=a["won"], roi=a["roi"], usd5=a.get("usd5"), picks=picks,
                        why="Live record since Dec 11 (Totals Desk), fee included."))
    return out


def esports_types(now):
    lad = load("ladder/data/ladder.json")
    lo, hi = (lad.get("rules") or {}).get("ebasketball", [0.6, 0.8])
    out = []
    for sport, icon, nice in (("ebasketball", "🏀", "eBasketball"), ("esoccer", "⚽", "eSoccer")):
        d = load(f"{sport}/data/{sport}.json")
        tour_of = {}
        for p in d.get("players") or []:
            if p.get("tours"):
                tour_of[p["name"]] = p["tours"][0]
        # Jan 2: every 🔥 pick of the app in the band, not only the ones the ladder played (Valhalla Cup 4 read 36 of 38;
        # the whole list was 76%, so the page and the eSoccer app told two different stories)
        rec, ms = {}, json.loads((HERE / "cache" / f"{sport}_matches.json").read_text())
        for key, s in json.loads((HERE / "cache" / f"picks_{sport}.json").read_text()).items():
            if s.get("status") != "settled" or s.get("won") not in (True, False) or not s.get("fire") or not lo <= s["ask"] <= hi:
                continue
            t = (ms.get(key) or {}).get("tour") or tour_of.get(s["label"].replace(" wins", ""), "All matches" if sport == "ebasketball" else "?")
            a = rec.setdefault(t, [0, 0, 0.0, 0.0])
            a[0] += 1
            a[1] += bool(s["won"])
            a[2] += s["ask"] + fee(s["ask"])
            a[3] += (1 - s["ask"] if s["won"] else -s["ask"]) - fee(s["ask"])
        for tour, (n, w, cost, pnl) in sorted(rec.items(), key=lambda kv: -kv[1][3] / max(kv[1][2], 1e-9)):
            if tour == "?":
                continue
            roi = pnl / cost if cost else 0
            ok = n >= TYPE_MIN["n"] and roi > TYPE_MIN["roi"]
            picks = []
            for m in d.get("upcoming") or []:
                if (m.get("tour") or ("All matches" if sport == "ebasketball" else None)) != tour or not m.get("fire") or m["start"] < iso(now):
                    continue
                for side in m["fire"]:
                    ask = ((m.get("pa") if side == "A" else m.get("pb")) or {}).get("ask")
                    if ask is None or not lo <= ask <= hi:
                        continue
                    who = m["a"] if side == "A" else m["b"]
                    picks.append(dict(label=f"{who} wins", game=f"{m['a']} vs {m['b']}", start=m["start"], enterBy=m["start"], price=ask, side="YES",
                                      max=hi, url=f"https://kalshi.com/markets/kx{sport}game/{sport}-game/{m['id'].lower()}"))
            out.append(dict(id=f"{sport}_{tour}", app=f"{nice} Radar", href=f"../{sport}/", sport=f"{icon} {nice}", name=f"{tour} · 🔥 picks at {round(lo * 100)}–{round(hi * 100)}¢",
                            test=False, n=n, won=w, roi=round(roi, 4), usd5=round(5 * pnl / cost * n, 2) if cost else 0, picks=sorted(picks, key=lambda x: x["start"]) if ok else [],
                            ok=ok, why="Every 🔥 pick of the app at this price (real Kalshi prices, fee included)."))
    return out


def main():
    now = datetime.now(timezone.utc)
    try:
        arb = arb_scan(now)
    except Exception as e:  # noqa: BLE001
        print(f"arb scan: {e}", file=sys.stderr)
        arb = {}
    types = totals_types(now) + esports_types(now)
    good = sorted([t for t in types if t.get("ok", True)], key=lambda t: -t["roi"])
    weak = [t for t in types if not t.get("ok", True)]
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(generatedAt=iso(now), arb=arb, types=good, weak=weak, strong=STRONG, typeMin=TYPE_MIN), ensure_ascii=False))
    print(f"OK radar: {len(good)} proven types, {sum(len(t['picks']) for t in good)} open picks · arb {arb.get('markets', 0)} markets, {len(arb.get('found') or [])} found")


if __name__ == "__main__":
    main()
