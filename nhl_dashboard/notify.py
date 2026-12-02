#!/usr/bin/env python3
"""
Phone alerts (ntfy.sh) for the Analyst picks that fit the entry rules that have worked so far (Dec 1 review of settled picks):
  * eSoccer 🔥 picks once Kalshi's real market opens, 10-35 min before the start (first real price 30-10 min before: +23%)
  * NHL picks under 35c (+14% over 64), 30 min - 6 h before the start (picks made 6 h+ early lost -37%)
  * CS2 picks at 45-65c (+32%, few picks), starting within 24 h
  * eBasketball 🔥 picks at 40-80c, 15 min - 3 h before the start (+23% / +7%, Dec 2 review)
Each pick is sent once, and only while Kalshi's live price is still at or under the max price (else it waits). Needs the NTFY_TOPIC secret (the topic the phone's ntfy app subscribes to); without it, does nothing.
`python notify.py --dry` prints what would be sent.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
SENT = HERE / "cache" / "notified.json"
APP = "https://kennethtp-maker.github.io/Condor_bet3.0/"
RULES = [  # (store, app name, icon, price range, minutes before the start, 🔥 only, link to the app, max alerts per day)
    # eSoccer: Kalshi's book is empty (1-contract quotes) until ~10-30 min before; trades on 🔥 picks at the first real
    # price 30-10 min before won +23% (n=28), after 10 min only +2% (Dec 1 check of 120 picks' trades)
    # eSoccer moved to the Cloudflare Worker (cloudflare/alerts.js): it checks every 2 min, the market opens ~9 min before
    ("nhl", "NHL", "🏒", (0.0, 0.35), (30, 360), False, APP + "#analyst", 3),
    ("cs2", "CS2", "🔫", (0.45, 0.65), (30, 1440), False, APP + "cs2/#analyst", 99),
    # eBasketball 🔥 only (Dec 2 review, real Kalshi trades): 34 picks, won 74%, +23% / +7% in the two halves, 94% could
    # be bought at the shown price (picks come 45-160 min before the start). The rest of eBasketball lost -11%.
    ("ebasketball", "eBasketball", "🏀", (0.40, 0.80), (15, 180), True, APP + "ebasketball/#analyst", 99),
]
MIN_EDGE = 0.03   # the most to pay: our probability minus Kalshi's fee minus 3 pts


def fee(p):
    import math
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def max_price(p, hi):
    c = int(hi * 100)
    while c > 1 and p - c / 100 - fee(c / 100) < MIN_EDGE:
        c -= 1
    return c


SLUG = {"esoccer": ("kxesoccergame", "esoccer-game"), "cs2": ("kxcs2game", "counter-strike-2-game"),
        "ebasketball": ("kxebasketballgame", "ebasketball-game")}


KALSHI = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")


def live_ask(key, pk):
    """Kalshi's Yes ask right now for the pick's side, or None."""
    import urllib.parse
    try:
        if pk.get("t"):   # NHL: the market ticker
            url = f"{KALSHI}/markets/{pk['t']}"
        else:             # eSports: the event ticker; pick the market whose team matches the pick
            url = f"{KALSHI}/markets?" + urllib.parse.urlencode({"event_ticker": key})
        req = urllib.request.Request(url, headers={"User-Agent": "radar-notify/1.0", "Accept": "application/json"})
        if "workers.dev" in url:
            req.add_header("Origin", "https://kennethtp-maker.github.io")
        d = json.loads(urllib.request.urlopen(req, timeout=20).read().decode())
    except Exception:  # noqa: BLE001
        return None
    ms = d.get("markets") or [d.get("market") or {}]
    if not pk.get("t"):
        name = pk["label"].rsplit(" wins", 1)[0].strip().lower()
        ms = [m for m in ms if name and name in (m.get("yes_sub_title") or "").lower()]
    if len(ms) != 1 or ms[0].get("status") not in ("active", "open", None):
        return None
    a, size = ms[0].get("yes_ask_dollars"), ms[0].get("yes_ask_size_fp")
    if a in (None, ""):
        return None
    if size not in (None, "") and float(size) * float(a) < 5:   # not even $5 for sale at that price: no real market yet
        return None
    return float(a)


def parse(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


def main():
    dry = "--dry" in sys.argv
    topic = os.environ.get("NTFY_TOPIC", "").strip()
    if not topic and not dry:
        print("notify: no NTFY_TOPIC, skipped", file=sys.stderr)
        return
    now = datetime.now(timezone.utc)
    try:
        sent = json.loads(SENT.read_text())
    except Exception:  # noqa: BLE001
        sent = {}
    # the first eSoccer alerts (Dec 1, 20:23 UTC) went out early, without the live-price check: let those picks alert again
    sent = {k: v for k, v in sent.items() if not (k.startswith("KXESOCCERGAME") and v < "2026-12-01T20:45")}
    n = 0
    day = (now - timedelta(hours=5)).date().isoformat()   # the user's day (UTC-5)
    # eSports: each match's teams and tournament, as Kalshi names them (the same two players can meet twice in a row)
    games = {}
    for sp in ("esoccer", "cs2", "ebasketball"):
        try:
            for u in json.loads((HERE / "site" / sp / "data" / f"{sp}.json").read_text()).get("upcoming", []):
                games[u["id"]] = u
        except Exception:  # noqa: BLE001
            pass
    for store, name, icon, (lo, hi), (m0, m1), fire_only, app, cap in RULES:
        try:
            picks = json.loads((HERE / "cache" / f"picks_{store}.json").read_text())
        except Exception:  # noqa: BLE001
            continue
        today = sum(1 for k, v in sent.items() if k in picks and (parse(v) - timedelta(hours=5)).date().isoformat() == day)
        for key, pk in sorted(picks.items(), key=lambda kv: -(kv[1].get("edge") or 0)):
            if today >= cap:
                break
            if pk.get("status") != "open" or key in sent or not pk.get("ask") or not pk.get("start"):
                continue
            mins = (parse(pk["start"]) - now).total_seconds() / 60
            if not m0 <= mins <= m1 or not lo <= pk["ask"] <= hi or (fire_only and not pk.get("fire")):
                continue
            if store in SLUG and str(key).startswith("KX"):
                link = f"https://kalshi.com/markets/{SLUG[store][0]}/{SLUG[store][1]}/{key.lower()}"
            else:
                link = app
            start_mx = (parse(pk["start"]) - timedelta(hours=5)).strftime("%I:%M %p").lstrip("0").lower()
            title = f"{icon} {name}: {pk['label']}"
            top = max_price(pk["p"], hi)
            now_ask = live_ask(key, pk)
            # only when Kalshi's price right now is still at or under the max: otherwise wait (checked again every 20 min)
            if now_ask is None or round(now_ask * 100) > top or now_ask < lo:
                continue
            g = games.get(key) or {}
            who = pk.get("game", "")
            if g.get("ta") and g.get("tb") and g["ta"] != g.get("a"):
                who = f'{g["ta"]} ({g["a"]}) vs {g["tb"]} ({g["b"]})'
            if g.get("tour") and g["tour"] != "?":
                who += f' · {g["tour"]}'
            body = (f"Precio ahora: {round(now_ask * 100)}¢ · entra hasta {top}¢. Si ya está más cara, no entres\n"
                    f"{who} · empieza {start_mx} (tu hora), en {int(mins)} min\n"
                    f"Nuestro modelo: {round(pk['p'] * 100)}% · apuesta fija $5")
            if dry:
                print(title, "|", body.replace("\n", " | "), "|", link)
            else:
                try:
                    msg = dict(topic=topic, title=title, message=body, click=link, tags=["moneybag"], priority=4)
                    req = urllib.request.Request("https://ntfy.sh/", data=json.dumps(msg).encode(), method="POST",
                                                 headers={"Content-Type": "application/json"})
                    urllib.request.urlopen(req, timeout=20).read()
                except Exception as e:  # noqa: BLE001
                    print(f"notify {key}: {e}", file=sys.stderr)
                    continue
            sent[key] = now.isoformat(timespec="minutes")
            n += 1
            today += 1
    cut = (now - timedelta(days=3)).isoformat()
    sent = {k: v for k, v in sent.items() if v >= cut[:16]}
    if not dry:
        SENT.write_text(json.dumps(sent, separators=(",", ":")))
    print(f"OK notify: {n} alerts", file=sys.stderr)


if __name__ == "__main__":
    main()
