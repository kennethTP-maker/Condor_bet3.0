// 🤖 Ladder auto-entry (Dec 16): the Worker buys the ladder's next step on Kalshi by itself.
// Runs from the cron every 2 minutes. Only the ladder (eSoccer / eBasketball match winners), nothing else.
//
// How it works
//   - The ladder (site ladder/data/ladder.json, rebuilt every 20 min) names the next step: the first pick of "next"
//     the coach does not skip, with its market ticker (tk) and "enter up to" price (top, in cents).
//   - A run starts with START dollars. Each step puts the whole run bank on YES of that pick, with a limit order at the
//     live ask (never over "enter up to", never under 60¢), immediate-or-cancel: whatever does not fill right away is
//     cancelled, so no order is left waiting. One position at a time.
//   - A win: the bank is the payout ($1 per contract) plus the cash left over. A loss: the run is over. At GOAL the run
//     is done (the money stays in the Kalshi account) and a new run starts with START.
//   - Safety: mode from the public file ladder/auto.json in the repo (off | paper | live; anything else = off);
//     at most maxRunsPerDay new runs per US Eastern day (a hard cap of 5 here); never more than the Kalshi cash
//     balance; nothing after the start or less than 2 minutes before it; KV "auto-stop" stops everything.
//   - paper: the same decisions at the live ask, no order sent (to check it before real money).
// State in KV (STATUS) "auto-state". Public summary (counts only, never tickers or amounts): GET /auto-status.
import { signer, kalshi } from "./bets.js";

var KAPI = "https://api.elections.kalshi.com";
var KBASE = "/trade-api/v2";
var SITE = "https://kennethtp-maker.github.io/Condor_bet3.0/ladder/";
var SERIES = /^KX(ESOCCER|EBASKETBALL)GAME-/;
var WIN = { esoccer: [3, 35], ebasketball: [15, 180] };   // minutes before the start, as the ladder and the alerts
var DUR = { esoccer: 20, ebasketball: 45 };               // minutes until the result is usually in
var MIN_PRICE = 60, HARD_MAX_RUNS = 5, HARD_MAX_START = 25;
export var AUTO_VERSION = "2026-12-16a";

function etDay(ms) { return new Date(ms - 5 * 3600 * 1000).toISOString().slice(0, 10); }
// Kalshi taker fee for a whole order, rounded up to the cent
function feeTotal(count, cents) { var p = cents / 100; return Math.ceil(0.07 * count * p * (1 - p) * 100 - 1e-9) / 100; }

async function getJSON(url) {
  var r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0", "Accept": "application/json" }, cf: { cacheTtl: 0 } });
  if (!r.ok) throw new Error("GET " + url.split("?")[0].slice(-40) + " " + r.status);
  return r.json();
}
async function market(sign, tk) {
  try { return (await getJSON(KAPI + KBASE + "/markets/" + encodeURIComponent(tk))).market || null; }
  catch (e) { if (!sign) throw e; return ((await kalshi(sign, "/markets/" + encodeURIComponent(tk), "")) || {}).market || null; }
}
function askCents(m) {
  if (!m) return null;
  var a = m.yes_ask != null ? Number(m.yes_ask) : m.yes_ask_dollars != null ? Math.round(Number(m.yes_ask_dollars) * 100) : null;
  return a && a > 0 && a < 100 ? a : null;
}
async function post(sign, path, body) {
  var headers = await sign("POST", KBASE + path);
  headers["Content-Type"] = "application/json";
  headers["Accept"] = "application/json";
  var r = await fetch(KAPI + KBASE + path, { method: "POST", headers: headers, body: JSON.stringify(body) });
  var txt = await r.text();
  if (!r.ok) throw new Error("Kalshi POST " + path + " " + r.status + " " + txt.slice(0, 200));
  return JSON.parse(txt || "{}");
}
// contracts held now on YES of tk (live mode: the truth after an order)
async function held(sign, tk) {
  var j = await kalshi(sign, "/portfolio/positions", "ticker=" + encodeURIComponent(tk));
  var p = (j.market_positions || []).find(function (x) { return x.ticker === tk; });
  if (!p) return 0;
  var n = p.position != null ? Number(p.position) : Number(p.position_fp || 0);
  return n > 0 ? Math.floor(n) : 0;
}
async function cash(sign) {
  var j = await kalshi(sign, "/portfolio/balance", "");
  return j.balance != null ? Number(j.balance) / 100 : Number(j.balance_dollars || 0);
}

function fresh(cfg) { return { bank: cfg.start, steps: 0, open: null, days: {}, runs: { stepsWon: 0, lost: 0, goal: 0 }, log: [] }; }
function note(st, txt) { st.log.unshift({ at: new Date(Date.now()).toISOString(), txt: String(txt).replace(/KX[A-Z0-9.-]+/g, "•").slice(0, 160) }); st.log = st.log.slice(0, 30); }

export async function checkAuto(env) {
  if (!env.STATUS) return "no KV";
  if (await env.STATUS.get("auto-stop")) return "stopped (KV auto-stop)";
  var cfg;
  try { cfg = await getJSON(SITE + "auto.json?t=" + Date.now()); } catch (e) { return "no auto.json"; }
  var mode = cfg.mode === "live" || cfg.mode === "paper" ? cfg.mode : "off";
  cfg.start = Math.min(Math.max(Number(cfg.start) || 5, 1), HARD_MAX_START);
  cfg.goal = Math.max(Number(cfg.goal) || 100, cfg.start * 2);
  cfg.maxRunsPerDay = Math.min(Math.max(Number(cfg.maxRunsPerDay) || 3, 0), HARD_MAX_RUNS);
  var key = "auto-state-" + (mode === "live" ? "live" : "paper");   // paper and live keep separate runs
  var raw = await env.STATUS.get(key);
  var st = raw ? JSON.parse(raw) : fresh(cfg);
  var before = JSON.stringify(st);
  st.mode = mode;
  var save = async function (res) {
    st.last = { at: new Date(Date.now()).toISOString(), result: String(res).replace(/KX[A-Z0-9.-]+/g, "•").slice(0, 160) };
    var s = JSON.stringify(st);
    if (s !== before) { await env.STATUS.put(key, s); await env.STATUS.put("auto-last-mode", mode); }
    return res;
  };
  if (mode === "off" && !st.open) return save("off");
  if (mode === "live" && (!env.KALSHI_KEY_ID || !env.KALSHI_PRIVATE_KEY)) return save("no Kalshi keys");
  var sign = env.KALSHI_KEY_ID ? await signer(env) : null;
  var now = Date.now();

  // 1) an open step: wait for Kalshi's result
  if (st.open) {
    var m = await market(sign, st.open.tk);
    var res = m && m.result ? String(m.result).toLowerCase() : "";
    if (res !== "yes" && res !== "no") {
      // a voided market (settled with no yes/no result): the money comes back, the run goes on
      if (m && /settled|finalized/i.test(String(m.status || "")) && now - Date.parse(st.open.start) > 6 * 3600 * 1000) {
        st.bank = Math.round((st.open.left + st.open.count * st.open.price / 100) * 100) / 100;
        note(st, "step voided: money back"); st.open = null; return save("void");
      }
      return save("waiting for the result");
    }
    var won = res === "yes";
    st.steps += 1;
    if (won) {
      st.runs.stepsWon = (st.runs.stepsWon || 0) + 1;
      st.bank = Math.round((st.open.left + st.open.count) * 100) / 100;
      note(st, "step " + st.steps + " won");
      if (st.bank >= cfg.goal) { st.runs.goal += 1; note(st, "🏆 goal reached"); st.bank = cfg.start; st.steps = 0; st.newRun = true; }
    } else {
      st.runs.lost += 1;
      note(st, "step " + st.steps + " lost: run over");
      st.bank = cfg.start; st.steps = 0; st.newRun = true;
    }
    st.open = null;
    return save(won ? "won" : "lost");
  }
  if (mode === "off") return save("off");

  // 2) no open step: is the ladder's next step ready to buy?
  var L = await getJSON(SITE + "data/ladder.json?t=" + now);
  var nx = (L.next || []).find(function (x) { return !x.coach; });
  if (!nx || !nx.tk || !SERIES.test(nx.tk) || !WIN[nx.sport]) return save("no step");
  if (st.lastTk === nx.tk) return save("step already handled");
  var start = Date.parse(nx.start);
  var mins = (start - now) / 60000;
  if (mins < Math.max(2, WIN[nx.sport][0]) || mins > WIN[nx.sport][1]) return save("not in the entry window");
  // every new run (its first step) counts against the daily cap
  var day = etDay(now);
  if (st.steps === 0) {
    var used = st.days[day] || 0;
    if (used >= cfg.maxRunsPerDay) return save("daily cap reached");
  }
  var mk = await market(sign, nx.tk);
  var ask = askCents(mk);
  var top = Math.min(Number(nx.top) || 0, 99);
  if (!ask) return save("no ask");
  if (ask > top || ask < MIN_PRICE) return save("price out of range");
  if (mk.status && !/active|open/i.test(mk.status)) return save("market not open");
  var bank = st.bank;
  if (mode === "live") bank = Math.min(bank, await cash(sign));
  var count = Math.floor(bank / (ask / 100));
  while (count > 0 && count * ask / 100 + feeTotal(count, ask) > bank + 1e-9) count--;
  if (count < 1) return save("bank too small");
  var cost = count * ask / 100 + feeTotal(count, ask);
  if (mode === "live") {
    var id = "ladder-" + nx.tk + "-" + now;
    var o = await post(sign, "/portfolio/orders", { ticker: nx.tk, client_order_id: id.slice(0, 60), side: "yes", action: "buy",
      count: count, type: "limit", yes_price: ask, time_in_force: "immediate_or_cancel" });
    var filled = await held(sign, nx.tk);
    st.lastTk = nx.tk;
    if (filled < 1) { note(st, "order not filled (price moved)"); return save("not filled " + ((o.order || {}).status || "")); }
    count = filled;
    cost = count * ask / 100 + feeTotal(count, ask);
  }
  st.lastTk = nx.tk;
  if (st.steps === 0) st.days[day] = (st.days[day] || 0) + 1;
  var keep = Object.keys(st.days).sort().slice(-10); var d2 = {}; keep.forEach(function (k) { d2[k] = st.days[k]; }); st.days = d2;
  st.newRun = false;
  st.open = { tk: nx.tk, count: count, price: ask, left: Math.max(0, Math.round((st.bank - cost) * 100) / 100), at: new Date(now).toISOString(), start: nx.start };
  note(st, (mode === "live" ? "bought" : "paper buy") + " step " + (st.steps + 1) + " at " + ask + "¢");
  return save((mode === "live" ? "bought" : "paper") + " step " + (st.steps + 1));
}

// public: counts and switches only (no tickers, no amounts)
export async function autoStatus(env) {
  var mode = (env.STATUS && (await env.STATUS.get("auto-last-mode"))) || "off";
  var out = { version: AUTO_VERSION, mode: mode, stopped: !!(env.STATUS && (await env.STATUS.get("auto-stop"))),
              configured: !!(env.KALSHI_KEY_ID && env.KALSHI_PRIVATE_KEY) };
  for (var k of ["paper", "live"]) {
    var raw = env.STATUS ? await env.STATUS.get("auto-state-" + k) : null;
    if (!raw) continue;
    var st = JSON.parse(raw);
    out[k] = { step: st.steps + (st.open ? 1 : 0), waitingResult: !!st.open, runs: st.runs, runsToday: st.days[etDay(Date.now())] || 0,
               last: st.last, log: (st.log || []).map(function (x) { return { at: x.at, txt: x.txt.replace(/ at \d+¢/, "") }; }) };
  }
  var err = env.STATUS ? await env.STATUS.get("auto-error") : null;
  if (err) out.lastError = JSON.parse(err);
  return out;
}
