// eSoccer 🔥 phone alerts (ntfy), checked every 2 minutes.
// Kalshi's eSoccer books only get real size ~5-30 min before kick-off (median first trade: 9 min before), which the
// 20-minute site rebuild kept missing. This reads the Analyst's open 🔥 picks from the site data and alerts once per
// pick, as soon as Kalshi sells at least $5 at or under our max price (our probability - fee - 3 pts, 40-80c).
// When the book opens above the max (up to 12c over), a "limit order" alert goes out first (Dec 1: one pick traded at 64c
// minutes after the book showed 80c); if the price later drops to the max, the normal "enter now" alert follows.
// Secret NTFY_TOPIC (the phone's ntfy topic); KV STATUS keeps which picks were already sent.
var SITE = "https://kennethtp-maker.github.io/Condor_bet3.0/esoccer/data/esoccer.json";
var KAPI = "https://api.elections.kalshi.com/trade-api/v2/markets?event_ticker=";
var LO = 0.40, HI = 0.80, MIN_EDGE = 0.03, WIN = [3, 35], OVER = 0.12;   // minutes before the start

function fee(p) { return Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100; }
function maxPrice(p) {
  var c = Math.round(HI * 100);
  while (c > 1 && p - c / 100 - fee(c / 100) < MIN_EDGE) c--;
  return c;
}
function localTime(iso) {   // the user's phone: UTC-5
  var d = new Date(new Date(iso.replace("Z", "") + "Z").getTime() - 5 * 3600 * 1000);
  var h = d.getUTCHours(), m = d.getUTCMinutes();
  return ((h % 12) || 12) + ":" + (m < 10 ? "0" : "") + m + (h < 12 ? " am" : " pm");
}

export async function checkAlerts(env) {
  if (!env.NTFY_TOPIC || !env.STATUS) return "not configured";
  var r = await fetch(SITE + "?t=" + Date.now(), { cf: { cacheTtl: 60 } });
  if (!r.ok) return "site " + r.status;
  var d = await r.json();
  var now = Date.now();
  var picks = ((d.picks || {}).recent || []).filter(function (p) {
    if (p.status !== "open" || !p.fire || !p.key || !p.start) return false;
    var mins = (new Date(p.start.replace("Z", "") + "Z").getTime() - now) / 60000;
    return mins >= WIN[0] && mins <= WIN[1];
  });
  if (!picks.length) return "none";
  var sent = JSON.parse((await env.STATUS.get("alerts-sent")) || "{}");
  var games = {};
  (d.upcoming || []).forEach(function (u) { games[u.id] = u; });
  var out = [], changed = false;
  for (var i = 0; i < picks.length; i++) {
    var p = picks[i];
    if (sent[p.key]) continue;   // "enter now" already sent
    var name = p.label.replace(/ wins$/, "").toLowerCase();
    var mr = await fetch(KAPI + encodeURIComponent(p.key), { headers: { "Accept": "application/json", "User-Agent": "radar-alerts/1.0" } });
    if (!mr.ok) continue;
    var ms = ((await mr.json()).markets || []).filter(function (m) { return (m.yes_sub_title || "").toLowerCase().indexOf(name) >= 0; });
    if (ms.length !== 1) continue;
    var ask = parseFloat(ms[0].yes_ask_dollars), size = parseFloat(ms[0].yes_ask_size_fp || "0");
    var top = maxPrice(p.p);
    var real = ask >= LO && size * ask >= 5;
    var limit = real && Math.round(ask * 100) > top && ask <= top / 100 + OVER;
    if (!real || (Math.round(ask * 100) > top && !limit) || (limit && sent[p.key + "#L"])) { out.push(p.label + " " + ask + " x" + size + " max " + top); continue; }
    var g = games[p.key] || {};
    var who = g.ta && g.a && g.ta !== g.a ? g.ta + " (" + g.a + ") vs " + g.tb + " (" + g.b + ")" : (p.game || "");
    if (g.tour && g.tour !== "?") who += " · " + g.tour;
    var mins = Math.round((new Date(p.start.replace("Z", "") + "Z").getTime() - now) / 60000);
    var msg = limit ? {
      topic: String(env.NTFY_TOPIC).trim(), priority: 3, tags: ["hourglass"],
      title: "⏳ eSoccer: " + p.label + " · pon orden límite",
      message: "Está cara: " + Math.round(ask * 100) + "¢. Pon una orden LÍMITE de compra a " + top + "¢ (no más) y espera\n" +
        who + " · empieza " + localTime(p.start) + " (tu hora), en " + mins + " min\n" +
        "Nuestro modelo: " + Math.round(p.p * 100) + "% · apuesta fija $5 · si no se llena, CANCELA la orden al empezar",
      click: "https://kalshi.com/markets/kxesoccergame/esoccer-game/" + p.key.toLowerCase()
    } : {
      topic: String(env.NTFY_TOPIC).trim(), priority: 4, tags: ["moneybag"],
      title: "⚽ eSoccer: " + p.label,
      message: "Precio ahora: " + Math.round(ask * 100) + "¢ · entra hasta " + top + "¢. Si ya está más cara, no entres\n" +
        who + " · empieza " + localTime(p.start) + " (tu hora), en " + mins + " min\n" +
        "Nuestro modelo: " + Math.round(p.p * 100) + "% · apuesta fija $5 · cancela tu orden al empezar" +
        (sent[p.key + "#L"] ? "\n(Si tu orden límite ya se llenó, no compres otra vez)" : ""),
      click: "https://kalshi.com/markets/kxesoccergame/esoccer-game/" + p.key.toLowerCase()
    };
    var pr = await fetch("https://ntfy.sh/", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(msg) });
    if (pr.ok) { sent[p.key + (limit ? "#L" : "")] = new Date().toISOString(); changed = true; out.push((limit ? "LIMIT " : "SENT ") + p.label); }
  }
  if (changed) {
    var cut = new Date(now - 3 * 86400000).toISOString();
    Object.keys(sent).forEach(function (k) { if (sent[k] < cut) delete sent[k]; });
    await env.STATUS.put("alerts-sent", JSON.stringify(sent));
  }
  await env.STATUS.put("alerts-last", JSON.stringify({ at: new Date().toISOString(), checked: picks.length, notes: out.slice(0, 10) }));
  return out.join("; ");
}
