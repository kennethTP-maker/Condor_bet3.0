#!/usr/bin/env python3
"""
Phone alerts (ntfy.sh) for the Analyst picks that fit the entry rules that have worked so far (Dec 1 review of settled picks):
  * eSoccer 🔥 picks bought at 65-75c (16/18 won, +28%), 30 min - 6 h before the start
  * NHL picks under 35c (+14% over 64), 30 min - 6 h before the start (picks made 6 h+ early lost -37%)
  * CS2 picks at 45-65c (+32%, few picks), starting within 24 h
Each pick is sent once. Needs the NTFY_TOPIC secret (the topic the phone's ntfy app subscribes to); without it, does nothing.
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
    ("esoccer", "eSoccer", "⚽", (0.65, 0.75), (30, 360), True, APP + "esoccer/#analyst", 99),
    ("nhl", "NHL", "🏒", (0.0, 0.35), (30, 360), False, APP + "#analyst", 3),
    ("cs2", "CS2", "🔫", (0.45, 0.65), (30, 1440), False, APP + "cs2/#analyst", 99),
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


SLUG = {"esoccer": ("kxesoccergame", "esoccer-game"), "cs2": ("kxcs2game", "counter-strike-2-game")}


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
    n = 0
    day = (now - timedelta(hours=6)).date().isoformat()   # Mexico City day
    for store, name, icon, (lo, hi), (m0, m1), fire_only, app, cap in RULES:
        try:
            picks = json.loads((HERE / "cache" / f"picks_{store}.json").read_text())
        except Exception:  # noqa: BLE001
            continue
        today = sum(1 for k, v in sent.items() if k in picks and (parse(v) - timedelta(hours=6)).date().isoformat() == day)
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
            start_mx = (parse(pk["start"]) - timedelta(hours=6)).strftime("%H:%M")
            title = f"{icon} {name}: {pk['label']}"
            top = max_price(pk["p"], hi)
            if top < round(pk["ask"] * 100):
                continue
            body = (f"Entra hasta {top}¢ (el analista la vio a {round(pk['ask'] * 100)}¢). Si está más cara, no entres\n"
                    f"{pk.get('game', '')} · empieza {start_mx} (hora centro MX), en {int(mins)} min\n"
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
