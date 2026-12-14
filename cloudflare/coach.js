// 🧠 Ladder coach, part 2 (Dec 7): your real Kalshi buys compared with the ladder.
// Runs from the cron every 2 minutes, even while the Discord bet messages are paused (it only reads).
// Only eSoccer / eBasketball / CS2 match buys are checked. A buy is classified ~40 min later, once the site's ladder
// data (ladder.json, rebuilt every 20 min) knows the pick: off-ladder pick, the other side, after the start, paid over
// "enter up to", or not the ladder's step at that time. Never the amount: counts per day and, for Discord, the pick and
// its price. The detail goes to the Discord channel (only when the bet messages are not paused; kept until then).
// KV (STATUS) "coach-state" = { cursor, seen, queue, days: { "YYYY-MM-DD": { checked, ok, offLadder, ... } }, outbox }.
// Public summary (counts only): GET /coach.
import { signer, kalshi, priceCents, discord, allowedSeries } from "./bets.js";

var LADDER = "https://kennethtp-maker.github.io/Condor_bet3.0/ladder/data/ladder.json";
var SERIES = ["KXESOCCERGAME", "KXEBASKETBALLGAME", "KXCS2GAME"];
var WAIT_S = 40 * 60;
var KINDS = ["offLadder", "otherSide", "late", "overpaid", "notStep"];
var TEXT = { offLadder: "not a ladder pick", otherSide: "the other side of a ladder pick", late: "bought after the start",
             overpaid: "paid over \"enter up to\"", notStep: "not the ladder's step at that time" };

function etDay(sec) { return new Date(sec * 1000 - 5 * 3600 * 1000).toISOString().slice(0, 10); }

export async function checkCoach(env) {
  if (!env.KALSHI_KEY_ID || !env.KALSHI_PRIVATE_KEY || !env.STATUS) return "not configured";
  var raw = await env.STATUS.get("coach-state");
  var st = raw ? JSON.parse(raw) : null;
  var nowS = Math.floor(Date.now() / 1000);
  if (!st) {   // first run: start from now, do not judge old bets
    await env.STATUS.put("coach-state", JSON.stringify({ cursor: nowS, since: new Date().toISOString(), seen: [], queue: [], days: {}, outbox: [] }));
    return "initialised";
  }
  var changed = false, sign = await signer(env);
  // 1) new buys of ladder sports -> queue (one entry per market and side, average entry price)
  var fills = (await kalshi(sign, "/portfolio/fills", "limit=200&min_ts=" + (st.cursor - 5))).fills || [];
  var maxTs = st.cursor;
  fills.forEach(function (f) {
    var id = f.fill_id || f.trade_id || (f.ticker + f.created_time);
    var t = Math.floor(new Date(f.created_time).getTime() / 1000);
    if (t > maxTs) maxTs = t;
    if (st.seen.indexOf(id) >= 0 || f.action !== "buy" || SERIES.indexOf(String(f.ticker).split("-")[0]) < 0) return;
    st.seen.push(id);
    var px = priceCents(f), c = Number(f.count || f.count_fp || 1) || 1;   // the count only averages the price, never kept
    var q = st.queue.find(function (x) { return x.tk === f.ticker && x.side === f.side; });
    if (!q) { q = { tk: f.ticker, side: f.side, t: t, px: 0, w: 0 }; st.queue.push(q); }
    if (px != null) { q.px = Math.round((q.px * q.w + px * c) / (q.w + c)); q.w = 1; }   // weight reset: no count stored
    q.t = Math.min(q.t, t);
    changed = true;
  });
  if (maxTs > st.cursor) { st.cursor = maxTs; changed = true; }
  st.seen = st.seen.slice(-400);
  // 2) classify the buys older than 40 min with the ladder's candidate picks
  var ready = st.queue.filter(function (q) { return nowS - q.t >= WAIT_S; });
  if (ready.length) {
    var L = null;
    try { L = await (await fetch(LADDER + "?t=" + nowS, { cf: { cacheTtl: 0 } })).json(); } catch (e) { L = null; }
    if (L && L.cands) {
      ready.forEach(function (q) {
        var c = L.cands.find(function (x) { return x.tk === q.tk; });
        var ev = q.tk.split("-").slice(0, 2).join("-");
        var flags = [];
        if (!c) flags.push(L.cands.some(function (x) { return x.tk && x.tk.indexOf(ev + "-") === 0; }) ? "otherSide" : "offLadder");
        else if (q.side === "no") flags.push("otherSide");
        else {
          if (q.t * 1000 > Date.parse(c.start.length === 16 ? c.start + "Z" : c.start)) flags.push("late");
          if (q.px && q.px > c.top) flags.push("overpaid");
          if (!c.step) flags.push("notStep");
        }
        var d = etDay(q.t);
        var day = st.days[d] || (st.days[d] = { checked: 0, ok: 0 });
        day.checked++;
        if (!flags.length) day.ok++;
        flags.forEach(function (k) { day[k] = (day[k] || 0) + 1; });
        if (flags.length && allowedSeries(q.tk)) st.outbox.push("🧠 LADDER COACH | " + (c ? c.label : q.tk) + (q.px ? " @ " + q.px + "¢" : "") + " | " +
          flags.map(function (k) { return TEXT[k] + (k === "overpaid" && c ? " (" + c.top + "¢)" : ""); }).join(" · "));
      });
      st.queue = st.queue.filter(function (q) { return nowS - q.t < WAIT_S; });
      changed = true;
    }
  }
  // 3) detail to Discord (respects the pause), at most 10 lines per message
  if (!st.outboxReset1214) { st.outbox = []; st.outboxReset1214 = true; changed = true; }   // drop what piled up while paused
  if (st.outbox.length && env.DISCORD_WEBHOOK && !(await env.STATUS.get("bets-stop"))) {
    await discord(env, st.outbox.slice(0, 10).join("\n"));
    st.outbox = st.outbox.slice(10);
    changed = true;
  }
  st.outbox = st.outbox.slice(-30);
  var keep = etDay(nowS - 60 * 86400);
  Object.keys(st.days).forEach(function (d) { if (d < keep) delete st.days[d]; });
  if (changed) await env.STATUS.put("coach-state", JSON.stringify(st));
  return ready.length ? "classified " + ready.length : "no news";
}

// counts only, for the ladder page
export async function coachSummary(env) {
  var raw = env.STATUS ? await env.STATUS.get("coach-state") : null;
  if (!raw) return { ready: false };
  var st = JSON.parse(raw), nowS = Math.floor(Date.now() / 1000), d7 = etDay(nowS - 6 * 86400);
  var sum = function (pred) {
    var o = { checked: 0, ok: 0 }; KINDS.forEach(function (k) { o[k] = 0; });
    Object.keys(st.days).forEach(function (d) { if (pred(d)) Object.keys(st.days[d]).forEach(function (k) { o[k] = (o[k] || 0) + st.days[d][k]; }); });
    return o;
  };
  return { ready: true, since: st.since, waiting: st.queue.length, week: sum(function (d) { return d >= d7; }), all: sum(function () { return true; }),
           days: Object.keys(st.days).sort().slice(-14).map(function (d) { return Object.assign({ day: d }, st.days[d]); }) };
}
