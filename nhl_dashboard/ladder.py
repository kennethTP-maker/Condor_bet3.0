"""Challenge ladder: start with $5, put the whole bank on one pick at a time, stop at $100 (a win) or at the first loss.

The ladder only uses the safest picks of the Radars (the alert bot's rules, the likely side only):
  eSoccer / eBasketball 🔥 picks at 60–80¢ and CS2 picks at 55–65¢.
One bet at a time: the next step is the first pick that starts after the previous game is over.
It replays every settled pick since Nov 28 (when 🔥 started being saved) at the price the Analyst saw,
and shows the run in progress and the next pick to bet. Writes site/ladder/data/ladder.json.
"""
from __future__ import annotations

import json
import math
import os
import time
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).parent
CACHE = HERE / "cache"
OUT = HERE / "site" / "ladder" / "data" / "ladder.json"
START, GOAL = 5.0, 100.0
SINCE = "2026-11-28T22:00"
DUR = {"esoccer": 20, "ebasketball": 45, "cs2": 180}        # minutes until the result is in (CS2: a best-of-3)
BAND = {"esoccer": (0.60, 0.80), "ebasketball": (0.60, 0.80), "cs2": (0.55, 0.65)}
NAME = {"esoccer": "eSoccer", "ebasketball": "eBasketball", "cs2": "CS2"}
SLUG = {"esoccer": "kxesoccergame/esoccer-game", "ebasketball": "kxebasketballgame/ebasketball-game", "cs2": "kxcs2game/counter-strike-2-game"}
MIN_EDGE = 0.03
# Dec 16: from now on no CS2 and no eSoccer Valkyrie Cup steps. Replay since Nov 28: 7 goals, +$537 (vs 6, +$401),
# positive in both halves (+$253 / +$284), worst losing streak 13 ladders (vs 26). Valkyrie Cup steps: 58% won, -13%.
RULE_FROM = "2026-12-16T16:00"
SKIP_TOURS = {("esoccer", "Valkyrie Cup")}
# Dec 16 (user's call): players who keep breaking ladders are blocked from then on (their 🔥 picks at 60-80¢ since Nov 28:
# Nyvex 24/37 -4% and -14% lately, 9 ladders broken; Tyler 5/11 -30%; Francesco 12 picks -9%; Millie 26/44 -11%, 16 broken).
# A player on a hot run passes even if blocked or in a skipped league: 5+ 🔥 picks at 60-80¢ before this one, 85%+ won, ROI +10%+.
PLAYER_FROM = "2026-12-16T19:00"
BLOCK_PLAYERS = {("esoccer", "Nyvex"), ("ebasketball", "Tyler"), ("esoccer", "Francesco"), ("esoccer", "Millie")}
HOT = dict(n=5, hit=0.85, roi=0.10)
# Dec 4: each step is priced at Kalshi's live price when the app showed it as the next step (the user buys right away and
# never skips one), not at the price the Analyst saw when the pick was made (e.g. Elmatador seen at 72¢ while it was 55¢).
WIN = {"esoccer": (3, 35), "ebasketball": (15, 180), "cs2": (30, 1440)}   # minutes before the start, as the alerts
ENTRY = CACHE / "ladder_entry.json"
API = os.environ.get("KALSHI_API", "https://api.elections.kalshi.com/trade-api/v2")
HDR = json.loads(os.environ.get("KALSHI_HDR", "{}"))


def load(p):
    try:
        return json.loads(Path(p).read_text())
    except Exception:  # noqa: BLE001
        return None


def T(s):
    s = s if ("Z" in s or "+" in s) else s + "Z"
    return datetime.fromisoformat(s.replace("Z", "+00:00"))


def fee(p):
    return math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100


def max_price(p, hi):
    c = round(hi * 100)
    while c > 1 and p - c / 100 - fee(c / 100) < MIN_EDGE:
        c -= 1
    return c


def ok(p):
    lo, hi = BAND[p["sp"]]
    if p["sp"] != "cs2" and not p.get("fire"):
        return False
    return p.get("ask") is not None and lo <= p["ask"] <= hi


def picks():
    rows = []
    for sp, f in (("esoccer", "esoccer"), ("ebasketball", "ebasketball"), ("cs2", "cs2"), ("cs2", "cs2_dog")):
        for key, p in (load(CACHE / f"picks_{f}.json") or {}).items():
            if p.get("start") and p.get("ask") is not None:
                rows.append(dict(p, sp=sp, key=p.get("key") or key))
    seen, out = set(), []
    for p in sorted(rows, key=lambda p: p["start"]):
        k = (p["sp"], p["label"], p["start"][:16])
        if k not in seen:
            seen.add(k)
            out.append(p)
    tour = {}
    for sp in ("esoccer", "ebasketball"):
        for pl in (load(HERE / "site" / sp / "data" / f"{sp}.json") or {}).get("players") or []:
            if pl.get("tours"):
                tour[(sp, pl["name"])] = pl["tours"][0]
    base = [p for p in out if ok(p) and p["start"][:16] >= SINCE]
    def form(p):
        """the player's 🔥 picks at 60-80¢ settled before this one: (n, hit rate, ROI)"""
        who = (p["sp"], p["label"])
        L = [x for x in base if (x["sp"], x["label"]) == who and x["start"] < p["start"] and x.get("status") == "settled" and x.get("won") is not None]
        if not L:
            return 0, 0.0, 0.0
        cost = sum(x["ask"] + fee(x["ask"]) for x in L)
        return len(L), sum(1 for x in L if x["won"]) / len(L), sum((1 - x["ask"] if x["won"] else -x["ask"]) - fee(x["ask"]) for x in L) / cost
    def hot(p):
        n, h, r = form(p)
        return n >= HOT["n"] and h >= HOT["hit"] and r >= HOT["roi"]
    def allowed(p):
        if p["start"][:16] < RULE_FROM:
            return True
        if p["sp"] == "cs2":
            return False
        name = p["label"].replace(" wins", "")
        if p["start"][:16] >= PLAYER_FROM and hot(p):
            return True    # 🔥 hot player: passes even from a skipped league or the block list
        if p["start"][:16] >= PLAYER_FROM and (p["sp"], name) in BLOCK_PLAYERS:
            return False
        return (p["sp"], tour.get((p["sp"], name))) not in SKIP_TOURS
    return [p for p in base if allowed(p)]


def players_now():
    """for the app: blocked players and players on a hot run right now (with their 🔥 60-80¢ record)"""
    ps = []
    for sp, f in (("esoccer", "esoccer"), ("ebasketball", "ebasketball")):
        for key, p in (load(CACHE / f"picks_{f}.json") or {}).items():
            if p.get("start") and p.get("ask") is not None:
                ps.append(dict(p, sp=sp))
    seen, rows = set(), []
    for p in sorted(ps, key=lambda p: p["start"]):
        k = (p["sp"], p["label"], p["start"][:16])
        if k in seen or not ok(p) or p["start"][:16] < SINCE or p.get("status") != "settled" or p.get("won") is None:
            continue
        seen.add(k)
        rows.append(p)
    rec = {}
    for p in rows:
        a = rec.setdefault((p["sp"], p["label"].replace(" wins", "")), [0, 0, 0.0, 0.0])
        a[0] += 1; a[1] += bool(p["won"]); a[2] += p["ask"] + fee(p["ask"]); a[3] += (1 - p["ask"] if p["won"] else -p["ask"]) - fee(p["ask"])
    out = dict(hot=[], blocked=[])
    for (sp, name), (n, w, cost, pnl) in sorted(rec.items(), key=lambda kv: -kv[1][1]):
        row = dict(sport=sp, name=name, n=n, won=w, roi=round(pnl / cost, 3))
        if n >= HOT["n"] and w / n >= HOT["hit"] and pnl / cost >= HOT["roi"]:
            out["hot"].append(row)
        elif (sp, name) in BLOCK_PLAYERS:
            out["blocked"].append(row)
    return out


def kget(path, **q):
    for i in range(3):
        try:
            req = urllib.request.Request(f"{API}/{path}?{urllib.parse.urlencode(q)}", headers={"User-Agent": "ladder/1.0", "Accept": "application/json", **HDR})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read().decode())
        except Exception:  # noqa: BLE001
            time.sleep(1.5 * (i + 1))
    return None


class Entry:
    """Real entry price of a step, as the user plays the ladder: they buy as soon as the app shows the pick as the next
    step (when the previous game is over, or when the pick appears), at Kalshi's live price then, and never skip one.
    Price = the first Kalshi trade from that moment until the start (+1¢ for the spread); no trade = the Analyst's price.
    Cached in cache/ladder_entry.json."""
    def __init__(self):
        try:
            self.c = json.loads(ENTRY.read_text())
        except Exception:  # noqa: BLE001
            self.c = {}
        if "v" not in self.c:
            self.c = {"v": 3, "tk": {}, "q": {}}
        self.calls = 0

    def ticker(self, p):
        k = f'{p["key"]}|{p["label"]}'
        if k not in self.c["tk"]:
            ev = str(p["key"])
            mk = kget("markets", event_ticker=ev) if ev.startswith("KX") else {"markets": []}
            self.calls += 1
            if mk is None:
                return None
            name = p["label"].replace(" wins", "").lower()
            ms = [m for m in mk.get("markets", []) if name in (m.get("yes_sub_title") or "").lower()]
            self.c["tk"][k] = ms[0]["ticker"] if len(ms) == 1 else ""
        return self.c["tk"][k] or None

    def price(self, p, shown):
        st = T(p["start"])
        shown = max(shown, T(p["at"])) if p.get("at") else shown
        k = f'{p["key"]}|{p["label"]}|{shown.isoformat()[:16]}'
        if k in self.c["q"]:
            return self.c["q"][k]
        tk = self.ticker(p)
        if not tk:
            return None
        tr = kget("markets/trades", ticker=tk, min_ts=int(shown.timestamp()), max_ts=int(st.timestamp()), limit=1000)
        self.calls += 1
        if tr is None:
            return None
        ts = sorted(tr.get("trades") or [], key=lambda t: t["created_time"])
        q = round(float(ts[0]["yes_price_dollars"]) + 0.01, 2) if ts else None
        self.c["q"][k] = q
        time.sleep(0.1)
        return q

    def save(self):
        ENTRY.write_text(json.dumps(self.c, separators=(",", ":")))
        print(f"ladder: {self.calls} Kalshi calls for entry prices")


def step(p, bank_before, entry=None):
    entry = entry if isinstance(entry, float) else None
    q = entry if entry is not None else p["ask"]
    return dict(sport=p["sp"], label=p["label"], game=p.get("game", ""), start=p["start"], ask=q, seen=p["ask"], live=entry is not None,
                top=max_price(p["p"], BAND[p["sp"]][1]), p=round(p["p"], 4), won=p.get("won"), before=round(bank_before, 2))


def gain(q, won):
    c = q + fee(q)
    return (1 / c - 1) if won else -1.0


def replay(ps, E, skip=None):
    """The ladder over every settled pick. skip(p) -> reason: the coach's skipped picks are passed over."""
    runs, cur, bank, free, skipped = [], [], START, T(SINCE), []
    for p in ps:
        if p.get("status") != "settled" or p.get("won") is None:
            continue
        s = T(p["start"])
        if s < free:
            continue
        if skip and skip(p):
            skipped.append(dict(label=p["label"], start=p["start"], won=p["won"], why=skip(p)))
            continue
        q = E.price(p, free)   # the live price when the app showed it as the next step
        free = s + timedelta(minutes=DUR[p["sp"]])
        st = step(p, bank, q)
        bank = bank * (1 + gain(st["ask"], p["won"])) if p["won"] else 0.0
        st["after"] = round(bank, 2)
        cur.append(st)
        if not p["won"] or bank >= GOAL:
            runs.append(dict(steps=cur, goal=bank >= GOAL, wins=sum(1 for x in cur if x["won"]),
                             best=round(max([START] + [x["after"] for x in cur]), 2), end=cur[-1]["start"]))
            cur, bank = [], START
    return runs, cur, bank, free, skipped


def summ(runs, cur, bank):
    done = len(runs)
    steps = [x for r in runs for x in r["steps"]] + cur
    return dict(attempts=done, goal=sum(1 for r in runs if r["goal"]), spent=round(done * START, 2),
                won=round(sum(r["best"] for r in runs if r["goal"]), 2),
                best=max([r["best"] for r in runs] + [round(bank, 2)]),
                bestWins=max([r["wins"] for r in runs] + [sum(1 for x in cur if x["won"])]),
                avgWins=round(sum(r["wins"] for r in runs) / done, 1) if done else 0,
                steps=len(steps), stepsWon=sum(1 for x in steps if x["won"]))


def project(steps, since, now, days=30, sims=4000):
    """📈 30-day projection (Dec 7): many simulated months drawn from the ladder's own steps (their prices), at the
    current step win rate and at lower ones. Assumes every step is played at that pace and price."""
    import random
    n = len(steps)
    if n < 20:
        return None
    w = sum(1 for x in steps if x["won"])
    span = max(1.0, (now - T(since)).total_seconds() / 86400)
    spd, asks = n / span, [x["ask"] for x in steps]
    p0 = w / n
    z = 1.96
    lo = (p0 + z * z / (2 * n) - z * math.sqrt(p0 * (1 - p0) / n + z * z / (4 * n * n))) / (1 + z * z / n)
    hi = (p0 + z * z / (2 * n) + z * math.sqrt(p0 * (1 - p0) / n + z * z / (4 * n * n))) / (1 + z * z / n)
    rnd = random.Random(7)
    def month(pw):
        cash, bank, put, goals = 0.0, START, START, 0
        for _ in range(int(spd * days)):
            q = rnd.choice(asks)
            if rnd.random() < pw:
                bank *= 1 / (q + fee(q))
                if bank >= GOAL:
                    cash += bank; goals += 1; bank, put = START, put + START
            else:
                bank, put = START, put + START
        return cash - put, goals, put
    rows = []
    for pw in sorted({round(p0, 3), round(p0 - 0.02, 3), round(p0 - 0.04, 3), round(p0 - 0.07, 3), round(p0 - 0.10, 3)}, reverse=True):
        R = [month(pw) for _ in range(sims)]
        net = sorted(r[0] for r in R)
        q = lambda f: round(net[min(len(net) - 1, int(f * len(net)))])
        rows.append(dict(win=pw, now=pw == round(p0, 3), median=q(0.5), bad=q(0.1), good=q(0.9),
                         pLoss=round(sum(1 for x in net if x < 0) / len(net), 3),
                         goals=sorted(r[1] for r in R)[len(R) // 2], put=sorted(r[2] for r in R)[len(R) // 2]))
    return dict(days=days, steps=n, won=w, win=round(p0, 3), ci=[round(lo, 3), round(hi, 3)], perDay=round(spd, 1),
                avgAsk=round(sum(asks) / n, 3), breakeven=round(sum(q + fee(q) for q in asks) / n, 3), rows=rows)


def main():
    now = datetime.now(timezone.utc)
    ps = picks()
    runs, cur, bank, free = [], [], START, T(SINCE)
    pending = None
    E = Entry()
    # 🧠 the coach: rules learned from every favourite at 60-80¢ (ladder_coach.py). The replay learns day by day
    # (only what was known before each day), the next steps use what it knows now.
    import ladder_coach as LC
    rows = LC.universe()
    hist = {sp: LC.History(sp) for sp in NAME}
    by_day = {}
    def rules_for(start):
        d = T(start).astimezone(LC.ET).replace(hour=0, minute=0, second=0, microsecond=0)
        if d not in by_day:
            by_day[d] = [x for x in LC.learn(rows, d.astimezone(timezone.utc)) if x["on"]]
        return by_day[d]
    def coach_skip(p, rules=None):
        rs = rules if rules is not None else rules_for(p["start"])
        return LC.skip_reason(rs, LC.pick_row(p, p["sp"], hist[p["sp"]])) if rs else None
    c_runs, c_cur, c_bank, _, c_skipped = replay(ps, E, coach_skip)
    rules_now = LC.learn(rows, now)
    on_now = [x for x in rules_now if x["on"]]
    for p in ps:
        if p.get("status") != "settled" or p.get("won") is None:
            continue
        s = T(p["start"])
        if s < free:
            continue
        q = E.price(p, free)   # the live price when the app showed it as the next step
        free = s + timedelta(minutes=DUR[p["sp"]])
        st = step(p, bank, q)          # no trade from then to the start: the Analyst's price
        bank = bank * (1 + gain(st["ask"], p["won"])) if p["won"] else 0.0
        st["after"] = round(bank, 2)
        cur.append(st)
        if not p["won"] or bank >= GOAL:
            runs.append(dict(steps=cur, goal=bank >= GOAL, wins=sum(1 for x in cur if x["won"]),
                             best=round(max([START] + [x["after"] for x in cur]), 2), end=cur[-1]["start"]))
            cur, bank = [], START
    # a pick of the run already bet but not settled yet
    for p in ps:
        if p.get("status") == "settled" or T(p["start"]) < free:
            continue
        if T(p["start"]) <= now:
            pending = step(p, bank, E.price(p, free))
            free = T(p["start"]) + timedelta(minutes=DUR[p["sp"]])
        break
    nxt = []
    for p in ps:
        if p.get("status") == "settled" or T(p["start"]) <= now or T(p["start"]) < free:
            continue
        k = str(p.get("key") or "")
        link = f"https://kalshi.com/markets/{SLUG[p['sp']]}/{k.lower()}" if k.startswith("KX") else None
        # tk: the market ticker, so the Worker's auto-entry (cloudflare/auto.js) can buy the step itself
        nxt.append(dict(step(p, bank), top=max_price(p["p"], BAND[p["sp"]][1]), link=link, coach=coach_skip(p, on_now),
                        tk=E.ticker(p) if k.startswith("KX") else None))
        if len(nxt) >= 5:
            break
    # every candidate pick around now, with its market ticker: the Worker compares your real Kalshi buys with them
    # (ladder coach, part 2). "step" = it was (or is) the ladder's step at that time.
    step_ids = {(x["label"], x["start"]) for r in runs for x in r["steps"]} | {(x["label"], x["start"]) for x in cur}
    if pending:
        step_ids.add((pending["label"], pending["start"]))
    first_ok = next((x for x in nxt if not x.get("coach")), None)
    if first_ok:
        step_ids.add((first_ok["label"], first_ok["start"]))
    lo_c, hi_c = (now - timedelta(hours=48)).isoformat()[:16], (now + timedelta(hours=36)).isoformat()[:16]
    cands = []
    for p in ps:
        if not (lo_c <= p["start"][:16] <= hi_c):
            continue
        tk = E.ticker(p) if str(p.get("key") or "").startswith("KX") else None
        cands.append(dict(tk=tk, label=p["label"], start=p["start"], top=max_price(p["p"], BAND[p["sp"]][1]),
                          step=(p["label"], p["start"]) in step_ids))
    E.save()
    done = len(runs)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dict(
        generatedAt=now.isoformat(timespec="seconds"), start=START, goal=GOAL, since=SINCE, priced="live",
        rules={k: list(v) for k, v in BAND.items()}, dur=DUR, ruleFrom=RULE_FROM, skipTours=sorted(t for _, t in SKIP_TOURS), players=players_now(), hotRule=HOT,
        summary=dict(attempts=done, goal=sum(1 for r in runs if r["goal"]), spent=round(done * START, 2),
                     won=round(sum(r["best"] for r in runs if r["goal"]), 2),
                     best=max([r["best"] for r in runs] + [round(bank, 2)]),
                     bestWins=max([r["wins"] for r in runs] + [sum(1 for x in cur if x["won"])]),
                     avgWins=round(sum(r["wins"] for r in runs) / done, 1) if done else 0),
        projection=project([x for r in runs for x in r["steps"]] + cur, SINCE, now),
        current=dict(bank=round(bank, 2), steps=cur, pending=pending), next=nxt, runs=runs[::-1], cands=cands,
        coach=dict(studied=len(rows), since=rows[0]["start"][:10] if rows else None, rules=LC.public(rules_now),
                   findDays=LC.FIND_DAYS, minN=LC.MIN_N, findVs=LC.FIND_RES, checkVs=LC.CHECK_RES,
                   replay=dict(plain=summ(runs, cur, bank), coach=summ(c_runs, c_cur, c_bank), skipped=c_skipped[-40:],
                               daysWithRules=sum(1 for v in by_day.values() if v))),
    ), separators=(",", ":")))
    print(f"ladder: {done} attempts, {sum(1 for r in runs if r['goal'])} reached ${GOAL:.0f}, current ${bank:.2f} after {len(cur)} steps")


if __name__ == "__main__":
    main()
