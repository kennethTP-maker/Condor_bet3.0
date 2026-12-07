"""🧠 Ladder coach (Dec 7): learns which ladder-type picks lose more than their price says, and skips them.

What it studies: every favourite at 60-80¢ the bot saved with Kalshi's price just before the start
(cache/esoccer_prices.json, cache/ebasketball_prices.json) plus every ladder candidate pick (🔥 picks, CS2 picks).
For each one it knows the player, the opponent, the hour, the tournament, the price, and from the results
(cache/{sport}_matches.json) how the player's day was going: matches already played today, the last result,
minutes since the last match, how many times the same two players already met today.

A "skip" rule only turns on when it held twice: on the last FIND_DAYS days AND on the older days (never used to find
it), in both cases doing clearly worse against the price (residual = won - price) than the other picks of that window. It turns off by itself when it stops
holding. learn(cutoff) only uses matches that started before the cutoff, so the replay can learn day by day
(walk-forward) without looking ahead.
"""
from __future__ import annotations

import bisect
import json
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache"
LO, HI = 0.60, 0.80
FIND_DAYS = 5
MIN_N = 40            # picks needed in each window
FIND_RES = -0.06      # the rule's picks did 6+ pts worse vs their price than the other picks in the find window
CHECK_RES = -0.04     # and 4+ pts worse on the older days
SEED = CACHE / "ladder_coach_seed.json"   # Nov 6 - Dec 5 favourites at Kalshi's last pre-match trade + 1c (study of Dec 7)
ET = timezone(timedelta(hours=-5))
BLOCKS = [(0, 6, "night (12–6 AM)"), (6, 12, "morning (6 AM–12 PM)"), (12, 18, "afternoon (12–6 PM)"), (18, 24, "evening (6 PM–12 AM)")]


def T(s):
    s = s if ("Z" in s or "+" in s) else s + "Z"
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def load(p):
    try:
        return json.loads(Path(p).read_text())
    except Exception:  # noqa: BLE001
        return None


class History:
    """Each player's results by start time, to know how their day was going before a match."""
    def __init__(self, sport):
        self.by = defaultdict(list)          # player -> [(start, won, opp)]
        for x in (load(CACHE / f"{sport}_matches.json") or {}).values():
            if x.get("res") not in ("A", "B", "T") or not x.get("start"):
                continue
            s = T(x["start"])
            self.by[x["a"]].append((s, x["res"] == "A", x["b"]))
            self.by[x["b"]].append((s, x["res"] == "B", x["a"]))
        for v in self.by.values():
            v.sort(key=lambda r: r[0])
        self.keys = {k: [r[0] for r in v] for k, v in self.by.items()}

    def before(self, player, start):
        v, ks = self.by.get(player, []), self.keys.get(player, [])
        i = bisect.bisect_left(ks, start - timedelta(minutes=1))
        day0 = start.astimezone(ET).replace(hour=0, minute=0, second=0, microsecond=0)
        return [r for r in v[max(0, i - 30):i] if r[0] >= day0]


def features(r, H):
    st = T(r["start"])
    today = H.before(r["player"], st)
    otoday = H.before(r["opp"], st)
    hr = st.astimezone(ET).hour
    return dict(r, hour=next(n for a, b, n in BLOCKS if a <= hr < b), band=f"{int(r['q'] * 100) // 5 * 5}–{int(r['q'] * 100) // 5 * 5 + 5}¢",
                played=len(today), lastLost=bool(today) and not today[-1][1], oppLastWon=bool(otoday) and otoday[-1][1],
                gap=(st - today[-1][0]).total_seconds() / 60 if today else None,
                meet=sum(1 for z in today if z[2] == r["opp"]))


def universe():
    """Favourites at 60-80¢ with the last price before the start, plus the ladder candidate picks."""
    rows, seen = [], set()
    for r in load(SEED) or []:
        rows.append(r)
        seen.add((r["id"], r["player"]))
    for sp in ("esoccer", "ebasketball", "cs2"):
        H = History(sp)
        tours = {k: x.get("tour") or "" for k, x in (load(CACHE / f"{sp}_matches.json") or {}).items()}
        for k, x in (load(CACHE / f"{sp}_prices.json") or {}).items():
            if x.get("res") not in ("A", "B", "T"):
                continue
            for s, t, o in (("pa", x["a"], x["b"]), ("pb", x["b"], x["a"])):
                q = (x.get(s) or {}).get("ask")
                if q and LO <= q <= HI and (k, t) not in seen:
                    rows.append(features(dict(sp=sp, id=k, start=x["start"], player=t, opp=o, q=q, won=x["res"] == ("A" if s == "pa" else "B"),
                                              tour=tours.get(k, "")), H))
                    seen.add((k, t))
        files = [sp] + (["cs2_dog"] if sp == "cs2" else [])
        for f in files:
            for key, p in (load(CACHE / f"picks_{f}.json") or {}).items():
                if p.get("status") != "settled" or p.get("won") is None or p.get("ask") is None or " vs " not in (p.get("game") or ""):
                    continue
                k = str(p.get("key") or key).split("|")[0]
                t = p["label"].replace(" wins", "")
                a, b = p["game"].split(" vs ", 1)
                if (k, t) in seen or not (LO <= p["ask"] <= HI) or t not in (a, b):
                    continue
                seen.add((k, t))
                rows.append(features(dict(sp=sp, id=k, start=p["start"], player=t, opp=b if t == a else a, q=p["ask"], won=bool(p["won"]), tour=""), H))
    rows.sort(key=lambda r: r["start"])
    return rows


SPORT = {"esoccer": "eSoccer", "ebasketball": "eBasketball", "cs2": "CS2"}


def candidates(rows):
    """Every skip rule worth checking: (id, text, test)."""
    C = [(f"sp:{s}", f"{SPORT[s]} picks", lambda r, s=s: r["sp"] == s) for s in SPORT]
    C += [(f"band:{b}", f"price {b}", lambda r, b=b: r["band"] == b) for b in sorted({r["band"] for r in rows})]
    C += [(f"hour:{n}", f"the {n}", lambda r, n=n: r["hour"] == n) for _, _, n in BLOCKS]
    C += [(f"tour:{t}", t, lambda r, t=t: r["tour"] == t) for t in sorted({r["tour"] for r in rows if r["tour"]})]
    cnt = defaultdict(int)
    for r in rows:
        cnt[("p", r["player"])] += 1
        cnt[("o", r["opp"])] += 1
    C += [(f"player:{n}", f"{n} as the favourite", lambda r, n=n: r["player"] == n) for (k, n), c in cnt.items() if k == "p" and c >= 2 * MIN_N]
    C += [(f"opp:{n}", f"playing against {n}", lambda r, n=n: r["opp"] == n) for (k, n), c in cnt.items() if k == "o" and c >= 2 * MIN_N]
    C += [("lastLost", "the favourite lost his previous match today", lambda r: r["lastLost"]),
          ("oppLastWon", "the opponent won his previous match today", lambda r: r["oppLastWon"]),
          ("meet3", "3rd+ meeting of the same two players today", lambda r: r["meet"] >= 2),
          ("b2b", "back to back: the favourite played less than 30 min ago", lambda r: r["gap"] is not None and r["gap"] < 30),
          ("tired", "the favourite's 8th+ match today", lambda r: r["played"] >= 7),
          ("first", "the favourite's first match of the day", lambda r: r["played"] == 0)]
    return C


def stat(rs):
    n = len(rs)
    return dict(n=n, won=sum(r["won"] for r in rs), res=round(sum(r["won"] - r["q"] for r in rs) / n, 3) if n else None)


def learn(rows, cutoff):
    """Rules learned only from matches that started before the cutoff."""
    cut = cutoff.isoformat()[:16]
    past = [r for r in rows if r["start"][:16] < cut]
    split = (cutoff - timedelta(days=FIND_DAYS)).isoformat()[:16]
    find, check = [r for r in past if r["start"][:16] >= split], [r for r in past if r["start"][:16] < split]
    out = []
    for rid, text, f in candidates(past):
        a, b = stat([r for r in find if f(r)]), stat([r for r in check if f(r)])
        ra, rb = stat([r for r in find if not f(r)]), stat([r for r in check if not f(r)])
        da = a["res"] - ra["res"] if a["n"] and ra["n"] else None
        db = b["res"] - rb["res"] if b["n"] and rb["n"] else None
        if a["n"] >= MIN_N and da <= FIND_RES:     # looked bad recently: on if it also held on the older days, else watched
            on = b["n"] >= MIN_N and db is not None and db <= CHECK_RES
            out.append(dict(id=rid, text=text, on=on, find=dict(a, vs=round(da, 3)), check=dict(b, vs=None if db is None else round(db, 3)), test=f))
    return sorted(out, key=lambda x: (not x["on"], x["find"]["vs"]))


def skip_reason(rules, r):
    hits = [x["text"] for x in rules if x["on"] and x["test"](r)]
    return " · ".join(hits) or None


def pick_row(p, sport, H):
    """A ladder pick as a coach row (for the rules)."""
    t = p["label"].replace(" wins", "")
    a, b = (p.get("game") or " vs ").split(" vs ", 1) if " vs " in (p.get("game") or "") else ("", "")
    return features(dict(sp=sport, id=str(p.get("key") or ""), start=p["start"], player=t, opp=b if t == a else a, q=p.get("ask") or 0.7,
                         won=bool(p.get("won")), tour=p.get("tour") or ""), H)


def public(rules):
    return [{k: v for k, v in x.items() if k != "test"} for x in rules]
