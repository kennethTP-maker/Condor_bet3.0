#!/usr/bin/env python3
"""
CS2 team rosters from Liquipedia (MediaWiki API, free; CC-BY-SA). Kept in cache/liquipedia.json:
  team (as Kalshi names it) -> {"t": last check, "page": Liquipedia title or None, "ev": [[date, joindate|leavedate|inactivedate, player], ...]}

Why (Dec 2 check of 168 CS2 picks, Nov 2026, real pre-match Kalshi prices): picks on teams with a Liquipedia page and
no roster change in the 30 days before the match lost (73 bets, -5% in both halves of the month); picks on teams without
a page (small teams Kalshi prices worse) won +22% / +35%, and on teams that had just changed players +58% / +85% (12 bets).

Liquipedia's API rules: a descriptive User-Agent, gzip, at most 1 request every 2 s. Up to 20 pages per request; each team
is re-read once a day (once every 3 days when it has no page), at most MAX_REQ requests per run.
"""
from __future__ import annotations

import gzip
import json
import re
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache" / "liquipedia.json"
API = "https://liquipedia.net/counterstrike/api.php"
UA = "radar-cs2-research/1.0"
MAX_REQ = 6
DATE = re.compile(r"(\d{4}-\d{2}-\d{2})")


def _field(s, k):
    m = re.search(r"\|" + k + r"=([^|}]*)", s)
    d = DATE.search(m.group(1)) if m else None
    return d.group(1) if d else None


def roster_events(text):
    """Player joins / leaves / benchings on the team's CS2 roster tab (coaches and staff left out)."""
    i = text.find("==Player Roster==")
    j = text.find("|content2=", i)
    block = text[i:j] if i >= 0 and j > i else text
    ev = []
    for m in re.finditer(r"\{\{Person\|([^\n]*)", block):
        s = "|" + m.group(1)
        role = re.search(r"\|role=([^|}]*)", s)
        if role and any(x in role.group(1).lower() for x in ("coach", "analyst", "manager")):
            continue
        pid = re.search(r"id=([^|}]*)", s)
        for k in ("joindate", "leavedate", "inactivedate"):
            d = _field(s, k)
            if d:
                ev.append([d, k, pid.group(1) if pid else "?"])
    return ev


def _query(titles):
    url = API + "?" + urllib.parse.urlencode(dict(action="query", titles="|".join(titles), prop="revisions", rvprop="content",
                                                  rvslots="main", redirects=1, format="json"))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    raw = urllib.request.urlopen(req, timeout=60).read()
    try:
        raw = gzip.decompress(raw)
    except OSError:
        pass
    return json.loads(raw)


def load():
    try:
        return json.loads(CACHE.read_text())
    except Exception:  # noqa: BLE001
        return {}


def update(teams, log=print):
    """Refresh the teams that are due (the ones playing soon are passed in). Stops on any error (e.g. 429)."""
    lp = load()
    now = datetime.now(timezone.utc)
    def due(t):
        e = lp.get(t)
        if not e:
            return True
        age = (now - datetime.fromisoformat(e["t"])).total_seconds() / 3600
        return age >= (24 if e.get("page") else 72)
    todo = sorted({t for t in teams if t and due(t)}, key=lambda t: (t in lp, (lp.get(t) or {}).get("t", "")))
    n = 0
    for i in range(0, len(todo), 20):
        if n >= MAX_REQ:
            break
        chunk = todo[i:i + 20]
        try:
            d = _query(chunk)
        except Exception as e:  # noqa: BLE001
            log(f"liquipedia: {e}, stopping for this run")
            break
        n += 1
        alias = {}
        for k in ("normalized", "redirects"):
            for x in d.get("query", {}).get(k, []):
                alias[x["from"]] = x["to"]
        pages = {p["title"]: p for p in d.get("query", {}).get("pages", {}).values()}
        for t in chunk:
            title = alias.get(alias.get(t, t), alias.get(t, t))
            p = pages.get(title)
            ok = bool(p and "revisions" in p)
            lp[t] = dict(t=now.isoformat(timespec="minutes"), page=title if ok else None,
                         ev=roster_events(p["revisions"][0]["slots"]["main"]["*"]) if ok else [])
        time.sleep(3)
    CACHE.parent.mkdir(parents=True, exist_ok=True)
    CACHE.write_text(json.dumps(lp, separators=(",", ":")))
    log(f"liquipedia: {n} requests, {len(todo)} teams were due, {sum(1 for v in lp.values() if v.get('page'))}/{len(lp)} with a page")
    return lp


def status(lp, team, day, days=30):
    """'nopage' | 'changed' | 'stable' | None (not looked up yet), for a match on `day` (YYYY-MM-DD)."""
    e = lp.get(team)
    if not e:
        return None
    if not e.get("page"):
        return "nopage"
    d0 = (date.fromisoformat(day) - timedelta(days=days)).isoformat()
    return "changed" if any(d0 <= d < day for d, _, _ in e["ev"]) else "stable"
