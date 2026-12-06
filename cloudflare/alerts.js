// Phone alerts (ntfy) for every app, checked by the Worker every 2 minutes (GitHub's 20-minute runs are often late or
// skipped: on Dec 2 there was a 1-hour gap). The Analyst's picks come from the site data (rebuilt by GitHub); the live
// Kalshi price is checked here, and an alert goes out once per pick, only when Kalshi sells at least $5 at or under our
// max price (our probability - Kalshi's fee - 3 pts).
// Rules (live records, Dec 1-2 reviews with real Kalshi trades):
//   eSoccer 🔥 picks + 🔥 matches of the Matches tab, 3-35 min before (books only get real size ~10-30 min before): +13%
//   eBasketball 🔥 picks, 15 min - 3 h before: 74% won, +23% / +7% by half (the rest of eBasketball lost)
//   CS2 picks at 45-65c, up to 24 h before: +13%
//   NHL Strong goal picks under 35c, 30 min - 6 h before, max 3 a day (Dec 6: Nov 27 - Dec 6 16 of 56, +30%; other goals -4%, assists -4%, points -21%)
// Secret NTFY_TOPIC (the phone's ntfy topic); KV STATUS keeps the picks already sent ("alerts-sent").
var BASE = "https://kennethtp-maker.github.io/Condor_bet3.0/";
var KAPI = "https://api.elections.kalshi.com/trade-api/v2/markets";
var MIN_EDGE = 0.03;
var RULES = [
  { sport: "esoccer", name: "eSoccer", icon: "⚽", data: "esoccer/data/esoccer.json", win: [3, 35], lo: 0.40, hi: 0.80, fire: true, extra: true,
    link: "https://kalshi.com/markets/kxesoccergame/esoccer-game/", every: 2 },
  { sport: "ebasketball", name: "eBasketball", icon: "🏀", data: "ebasketball/data/ebasketball.json", win: [15, 180], lo: 0.40, hi: 0.80, fire: true,
    link: "https://kalshi.com/markets/kxebasketballgame/ebasketball-game/", every: 2 },
  { sport: "cs2", name: "CS2", icon: "🔫", data: "cs2/data/cs2.json", win: [30, 1440], lo: 0.45, hi: 0.65, fire: false,
    link: "https://kalshi.com/markets/kxcs2game/counter-strike-2-game/", every: 10 },
  { sport: "nhl", name: "NHL", icon: "🏒", data: "data/nhl.json", win: [30, 360], lo: 0.0, hi: 0.35, fire: false, cap: 3, market: "goal", rating: "Strong",
    link: null, app: BASE + "#analyst", every: 6 }
];
var MAX_KALSHI = 22;   // Kalshi calls per run (50 subrequests per run, shared with the Discord bets check)

function fee(p) { return Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100; }
function maxPrice(p, hi) {
  var c = Math.round(hi * 100);
  while (c > 1 && p - c / 100 - fee(c / 100) < MIN_EDGE) c--;
  return c;
}
function ms(iso) { return new Date(iso.replace("Z", "").replace("+00:00", "") + "Z").getTime(); }
function localTime(iso) {   // the user's phone: UTC-5
  var d = new Date(ms(iso) - 5 * 3600 * 1000);
  var h = d.getUTCHours(), m = d.getUTCMinutes();
  return ((h % 12) || 12) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? " am" : " pm");
}
// KV's free plan allows 1,000 writes a day (Dec 2: used up by writing the status every 2 minutes, so the sent list
// could not be saved). Now KV is written only when an alert goes out (plus a status line every 30 min), and the sent
// list is also kept in the Worker's cache as a backup for when KV refuses a write.
var CACHE_KEY = "https://radar-alerts.internal/alerts-sent";
// picks already alerted by the old GitHub alerts (notify.py) before the move, so they don't go out twice (drop after Dec 6)
var SEED = {"2026020436:8483495:assist": "2026-12-01T20:23:00.000Z", "2026020440:8477476:goal": "2026-12-01T20:23:00.000Z", "2026020436:8482679:goal": "2026-12-01T20:23:00.000Z", "KXCS2GAME-26DEC020400REVSPI": "2026-12-01T20:23:00.000Z", "KXCS2GAME-26DEC020600MZPENVY": "2026-12-01T20:23:00.000Z", "KXCS2GAME-26DEC021400FALTTG": "2026-12-01T20:23:00.000Z", "KXCS2GAME-26DEC020630NAVIJSTA": "2026-12-01T20:41:00.000Z", "KXCS2GAME-26DEC030900MELNIC": "2026-12-02T14:02:00.000Z", "KXCS2GAME-26DEC030630NIPAUR": "2026-12-02T16:02:00.000Z"};
async function readSent(env) {
  var a = {}, b = {};
  try { a = JSON.parse((await env.STATUS.get("alerts-sent")) || "{}"); } catch (e) { /* keep going */ }
  try { var c = await caches.default.match(CACHE_KEY); if (c) b = await c.json(); } catch (e) { /* no cache */ }
  for (var k in b) if (!a[k] || b[k] < a[k]) a[k] = b[k];
  for (var s in SEED) if (!a[s]) a[s] = SEED[s];
  return a;
}
// ntfy keeps a topic's messages for 12 h: reading them back tells which picks already went out, with no storage at all
async function ntfySeen(env) {
  try {
    var r = await fetch("https://ntfy.sh/" + encodeURIComponent(String(env.NTFY_TOPIC).trim()) + "/json?poll=1&since=12h");
    if (!r.ok) return "";
    return (await r.text()).toLowerCase();
  } catch (e) { return ""; }
}
function pickId(key) { return encodeURIComponent(String(key)).toLowerCase(); }
async function saveSent(env, sent) {
  try { await caches.default.put(CACHE_KEY, new Response(JSON.stringify(sent), { headers: { "Cache-Control": "max-age=259200" } })); } catch (e) { /* no cache */ }
  try { await env.STATUS.put("alerts-sent", JSON.stringify(sent)); return true; } catch (e) { return false; }
}
// eSoccer 🔥 by day (11 am - midnight, the user's time) lost -11% over Nov 18 - Dec 2 (night: +0 to +5%). No rule wins by day,
// so day alerts carry a mark (paper only, the rules do not change): ⚠️ for the groups that lost the most, 👀 for the few that won.
var DAY_BAD_PICK = ["bony", "eder", "rooney"], DAY_BAD_OPP = ["endrick", "fede"], DAY_GOOD = ["mavi", "nyvex", "millie"];
function dayNote(p, g, ask, iso) {
  var h = new Date(ms(iso) - 5 * 3600 * 1000).getUTCHours();
  if (h < 11) return "";
  var me = p.label.replace(/ wins$/, "").toLowerCase();
  var players = (g.a && g.b ? [g.a, g.b] : String(p.game || "").split(" vs ")).map(function (x) { return String(x).trim().toLowerCase(); });
  var opp = players.filter(function (x) { return x && x !== me; })[0] || "";
  var why = [];
  if (ask >= 0.60 && ask < 0.70) why.push("a 60-70¢ es lo que más pierde de día, -16%");
  if (DAY_BAD_PICK.indexOf(me) >= 0) why.push(p.label.replace(/ wins$/, "") + " pierde de día (-23 a -29%)");
  if (DAY_BAD_OPP.indexOf(opp) >= 0) why.push("contra " + opp.charAt(0).toUpperCase() + opp.slice(1) + " se pierde (-28 a -63%)");
  if (why.length) return "\n⚠️ De día: mejor no entres (" + why.join(" · ") + ")";
  var good = DAY_GOOD.indexOf(me) >= 0 || /valkyrie/i.test(g.tour || "");
  return good ? "\n👀 De día: este tipo ganó en 2 semanas (+3 a +9%), monto pequeño" : "\n🌙 De día el 🔥 pierde (-11%); de noche rinde mejor. Monto pequeño o pasa";
}
function userDay(t) { return new Date(t - 5 * 3600 * 1000).toISOString().slice(0, 10); }

// Dec 2: the user asked for no notifications at all until KV can save again (its daily write limit resets at 00:00 UTC)
var START_AFTER = Date.parse("2026-12-03T00:05:00Z");

export async function checkAlerts(env, minute) {
  if (!env.NTFY_TOPIC || !env.STATUS) return "not configured";
  var now = Date.now();
  if (now < START_AFTER) return "paused until " + new Date(START_AFTER).toISOString();
  // one-shot test: set the KV key "ntfy-test" (any value) and the next run sends one urgent test alert, then deletes the key
  try {
    if (await env.STATUS.get("ntfy-test")) {
      await env.STATUS.delete("ntfy-test");
      await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        topic: String(env.NTFY_TOPIC).trim(), priority: 5, tags: ["test_tube"], title: "🧪 Prueba de aviso urgente",
        message: "Si ves esto con sonido aunque el teléfono esté en silencio, los avisos de madrugada te van a llegar. No es un pick: no apuestes nada." }) });
    }
  } catch (e) { /* the test never blocks the alerts */ }
  if (minute == null) minute = new Date(now).getUTCMinutes();
  var sent = await readSent(env);
  var seen = await ntfySeen(env);
  var isSent = function (k) { return !!sent[k] || (seen && seen.indexOf(pickId(k)) >= 0); };
  var out = [], changed = false, calls = 0, checked = 0;
  for (var ri = 0; ri < RULES.length; ri++) {
    var R = RULES[ri];
    if (minute % R.every >= 2) continue;   // long windows: every 6-10 minutes is enough
    var r = await fetch(BASE + R.data + "?t=" + now, { cf: { cacheTtl: 60 } });
    if (!r.ok) { out.push(R.sport + " site " + r.status); continue; }
    var d = await r.json();
    var inWin = function (start) { var m = (ms(start) - now) / 60000; return m >= R.win[0] && m <= R.win[1]; };
    var picks = (((d.picks || {}).recent) || []).filter(function (p) {
      return p.status === "open" && p.key && p.start && p.ask && p.p && inWin(p.start) && (!R.fire || p.fire) && (!R.market || p.market === R.market) && (!R.rating || p.rating === R.rating) &&
             p.ask >= R.lo && p.ask <= R.hi && !isSent(p.key);
    });
    var games = {};
    (d.upcoming || []).forEach(function (u) { games[u.id] = u; });
    if (R.extra) {   // 🔥 matches the Analyst did not pick (Nov 26 - Dec 2: 24 bets, 71% won, +15%)
      var have = {};
      picks.forEach(function (p) { have[p.key] = 1; });
      (d.upcoming || []).forEach(function (u) {
        var side = (u.fire || [])[0];
        if (!side || have[u.id] || isSent(u.id) || !u.start || !inWin(u.start) || (u.na || 0) < 10 || (u.nb || 0) < 10) return;
        picks.push({ key: u.id, start: u.start, label: (side === "A" ? u.a : u.b) + " wins", p: side === "A" ? u.ma : u.mb,
                     game: u.a + " vs " + u.b, extra: true });
      });
    }
    if (R.cap) {
      var today = userDay(now), keys = {};
      (((d.picks || {}).recent) || []).forEach(function (p) { keys[p.key] = 1; });
      var n = Object.keys(keys).filter(function (k) { return (sent[k] && userDay(Date.parse(sent[k])) === today) || (!sent[k] && seen.indexOf(pickId(k)) >= 0); }).length;
      if (n >= R.cap) { out.push(R.sport + " cap"); continue; }
      picks.sort(function (a, b) { return (b.edge || 0) - (a.edge || 0); });
      picks = picks.slice(0, R.cap - n);
    }
    for (var i = 0; i < picks.length; i++) {
      var p = picks[i];
      if (calls >= MAX_KALSHI) break;
      checked++;
      calls++;
      var url = p.t ? KAPI + "/" + encodeURIComponent(p.t) : KAPI + "?event_ticker=" + encodeURIComponent(p.key);
      var mr = await fetch(url, { headers: { "Accept": "application/json", "User-Agent": "radar-alerts/1.0" } });
      if (!mr.ok) continue;
      var mj = await mr.json();
      var mk = mj.markets || [mj.market || {}];
      if (!p.t) {
        var name = p.label.replace(/ wins$/, "").toLowerCase();
        mk = mk.filter(function (m) { return (m.yes_sub_title || "").toLowerCase().indexOf(name) >= 0; });
      }
      if (mk.length !== 1) continue;
      var ask = parseFloat(mk[0].yes_ask_dollars), size = parseFloat(mk[0].yes_ask_size_fp || "0");
      var top = maxPrice(p.p, R.hi);
      if (!(ask > 0) || ask < R.lo || Math.round(ask * 100) > top || size * ask < 5) { out.push(R.sport + " " + p.label + " " + ask + " x" + size + " max " + top); continue; }
      var g = games[p.key] || {};
      var who = g.ta && g.a && g.ta !== g.a ? g.ta + " (" + g.a + ") vs " + g.tb + " (" + g.b + ")" : (p.game || "");
      if (g.tour && g.tour !== "?") who += " · " + g.tour;
      var mins = Math.round((ms(p.start) - now) / 60000);
      var when = mins >= 90 ? "en " + Math.floor(mins / 60) + " h " + (mins % 60) + " min" : "en " + mins + " min";
      var msg = {
        topic: String(env.NTFY_TOPIC).trim(), priority: 5,   // urgent: long vibration, iOS "time sensitive" (passes Focus / silent if allowed)
        tags: ["moneybag"],
        title: R.icon + " " + R.name + ": " + p.label,
        message: "Precio ahora: " + Math.round(ask * 100) + "¢ · entra hasta " + top + "¢. Si ya está más cara, no entres\n" +
          who + " · empieza " + localTime(p.start) + " (tu hora), " + when + "\n" +
          "Nuestro modelo: " + Math.round(p.p * 100) + "% · apuesta fija $5" + (R.sport === "esoccer" ? " · cancela tu orden al empezar" : "") +
          (p.extra ? "\n(🔥 del modelo, no estaba en los picks del Analista)" : "") +
          (R.sport === "esoccer" ? dayNote(p, g, ask, p.start) : ""),
        // the pick's id is in the link, so the next run can see in ntfy that it was sent
        click: R.link && String(p.key).indexOf("KX") === 0 ? R.link + p.key.toLowerCase() + "?pick=" + pickId(p.key)
                                                           : BASE + "?pick=" + pickId(p.key) + (R.app ? R.app.slice(BASE.length) : "")
      };
      var pr = await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) });
      if (pr.ok) {
        sent[p.key] = new Date().toISOString(); changed = true; out.push("SENT " + R.sport + " " + p.label + (p.extra ? " (extra)" : ""));
        await saveSent(env, sent);   // right away: a later error must not make this alert go out twice
      }
    }
  }
  if (changed) {
    var cut = new Date(now - 3 * 86400000).toISOString();
    Object.keys(sent).forEach(function (k) { if (sent[k] < cut) delete sent[k]; });
    await saveSent(env, sent);
  }
  if (changed || minute % 30 < 2) {   // a status line for troubleshooting, at most ~50 writes a day
    try { await env.STATUS.put("alerts-last", JSON.stringify({ at: new Date().toISOString(), checked: checked, notes: out.slice(0, 12) })); } catch (e) { /* KV limit */ }
  }
  return out.join("; ");
}
